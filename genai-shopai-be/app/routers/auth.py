from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.config import get_settings
from app.rate_limit import RateLimiter, client_ip
from app.schemas.auth import AuthResponse, LoginRequest, RegisterRequest, UserPublic
from app.services import account_service, auth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])

_settings = get_settings()
# Chỉ đếm lần đăng nhập SAI. Theo IP: chặn dò nhiều tài khoản từ một máy. Theo cặp (email, IP): chặn dò mật khẩu
# một tài khoản mà không cho người khác khóa được tài khoản đó (lượt sai từ IP của họ không tính cho IP của chủ).
login_limiter = RateLimiter(_settings.auth_login_rate_limit_per_minute)
login_email_limiter = RateLimiter(_settings.auth_login_failures_per_email_per_minute)
register_limiter = RateLimiter(_settings.auth_register_rate_limit_per_hour, window_seconds=3600)

TOO_MANY_LOGINS = "Bạn thử đăng nhập quá nhiều lần, đợi một chút rồi thử lại nhé."


def _auth_response(user: dict) -> AuthResponse:
    return AuthResponse(
        access_token=auth_service.create_access_token(user["id"], user.get("token_version", 0)),
        expires_in=get_settings().auth_token_ttl_seconds,
        user=UserPublic(**user),
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request):
    register_limiter.check(client_ip(request), "Bạn tạo tài khoản hơi nhiều, thử lại sau nhé.")
    try:
        user = auth_service.register_user(payload.email, payload.password, payload.display_name)
    except account_service.EmailTakenError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return _auth_response(user)


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, request: Request):
    ip = client_ip(request)
    pair = f"{account_service.normalize_email(payload.email)}|{ip}"
    login_limiter.ensure_not_limited(ip, TOO_MANY_LOGINS)
    login_email_limiter.ensure_not_limited(pair, TOO_MANY_LOGINS)
    user = auth_service.authenticate_user(payload.email, payload.password)
    if not user:
        login_limiter.record(ip)
        login_email_limiter.record(pair)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email hoặc mật khẩu không đúng.")
    return _auth_response(user)


@router.post("/logout-all", status_code=status.HTTP_204_NO_CONTENT)
def logout_all(user: dict = Depends(auth_service.require_user)):
    """Thu hồi mọi token đang có của tài khoản (đăng xuất trên mọi thiết bị)."""
    account_service.bump_token_version(user["id"])
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=UserPublic)
def me(user: dict = Depends(auth_service.require_user)):
    return UserPublic(**user)
