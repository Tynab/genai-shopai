"""Mật khẩu (PBKDF2-SHA256) và access token dạng JWT HS256."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import threading
import time
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import PLACEHOLDER_SECRETS, get_settings
from app.services import account_service

logger = logging.getLogger(__name__)

# Theo khuyến nghị OWASP cho PBKDF2-HMAC-SHA256. Mật khẩu băm với số vòng cũ vẫn kiểm tra được
# vì số vòng nằm trong chuỗi băm.
HASH_ITERATIONS = 600_000
_TOKEN_HEADER = {"alg": "HS256", "typ": "JWT"}

bearer_scheme = HTTPBearer(auto_error=False)

_secret: bytes | None = None
_secret_lock = threading.Lock()
# Băm sẵn một mật khẩu giả để đăng nhập bằng email chưa có tốn thời gian như email đã có
# (không để lộ email nào đã đăng ký qua thời gian phản hồi).
_DUMMY_HASH: str | None = None


class InsecureSecretError(RuntimeError):
    pass


def resolve_secret() -> bytes:
    """Khóa ký token. Production bắt buộc AUTH_SECRET_KEY mạnh; development để trống thì tạo khóa ngẫu nhiên."""
    global _secret
    with _secret_lock:
        if _secret is not None:
            return _secret
        settings = get_settings()
        key = settings.auth_secret_key
        if key and key in PLACEHOLDER_SECRETS:
            raise InsecureSecretError(
                "AUTH_SECRET_KEY đang là giá trị mẫu ai cũng biết. Tạo khóa mới: "
                'python -c "import secrets; print(secrets.token_urlsafe(48))"'
            )
        if settings.is_production and settings.secret_is_weak:
            raise InsecureSecretError("APP_ENV=production cần AUTH_SECRET_KEY ngẫu nhiên dài ít nhất 32 ký tự.")
        if not key:
            logger.warning(
                "AUTH_SECRET_KEY trống: dùng khóa ngẫu nhiên cho tiến trình này, "
                "mọi người phải đăng nhập lại mỗi khi backend khởi động lại."
            )
            _secret = secrets.token_bytes(32)
        else:
            if settings.secret_is_weak:
                logger.warning("AUTH_SECRET_KEY ngắn hơn 32 ký tự, chỉ nên dùng khi phát triển.")
            _secret = key.encode("utf-8")
        return _secret


def reset() -> None:
    global _secret
    with _secret_lock:
        _secret = None


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def hash_password(password: str, iterations: int | None = None) -> str:
    iterations = iterations or HASH_ITERATIONS
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64encode(salt)}${_b64encode(digest)}"


def verify_password(password: str, password_hash: str) -> bool:
    try:
        algorithm, iterations, salt, expected = password_hash.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), _b64decode(salt), int(iterations))
        return hmac.compare_digest(_b64encode(digest), expected)
    except (ValueError, TypeError):
        return False


def _dummy_hash() -> str:
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password(secrets.token_urlsafe(16))
    return _DUMMY_HASH


def _sign(value: str) -> str:
    return _b64encode(hmac.new(resolve_secret(), value.encode("ascii"), hashlib.sha256).digest())


def _encode_json(data: dict) -> str:
    return _b64encode(json.dumps(data, separators=(",", ":")).encode("utf-8"))


def create_access_token(user_id: str, token_version: int = 0) -> str:
    now = int(time.time())
    payload = {"sub": user_id, "ver": token_version, "iat": now, "exp": now + get_settings().auth_token_ttl_seconds}
    unsigned = f"{_encode_json(_TOKEN_HEADER)}.{_encode_json(payload)}"
    return f"{unsigned}.{_sign(unsigned)}"


def decode_access_token(token: str) -> dict[str, Any] | None:
    try:
        header, payload, signature = token.split(".")
        unsigned = f"{header}.{payload}"
        if not hmac.compare_digest(_sign(unsigned), signature):
            return None
        if json.loads(_b64decode(header)) != _TOKEN_HEADER:
            return None
        data = json.loads(_b64decode(payload))
        if not isinstance(data, dict) or not isinstance(data.get("sub"), str):
            return None
        if int(data.get("exp", 0)) <= int(time.time()):
            return None
        return data
    except (ValueError, TypeError, UnicodeError):
        return None


def register_user(email: str, password: str, display_name: str) -> dict:
    return account_service.create_user(email=email, display_name=display_name, password_hash=hash_password(password))


def authenticate_user(email: str, password: str) -> dict | None:
    user = account_service.get_user_by_email(email)
    if not user:
        verify_password(password, _dummy_hash())
        return None
    if not verify_password(password, user["password_hash"]):
        return None
    return {key: user[key] for key in ("id", "email", "display_name", "token_version")}


def require_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)) -> dict:
    unauthorized = {"WWW-Authenticate": "Bearer"}
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Bạn cần đăng nhập để dùng tính năng này.",
            headers=unauthorized,
        )

    payload = decode_access_token(credentials.credentials)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
            headers=unauthorized,
        )

    user = account_service.get_user_by_id(payload["sub"])
    if user and payload.get("ver", 0) != user["token_version"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập đã bị đăng xuất, bạn đăng nhập lại nhé.",
            headers=unauthorized,
        )
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Tài khoản không tồn tại.", headers=unauthorized
        )
    return user
