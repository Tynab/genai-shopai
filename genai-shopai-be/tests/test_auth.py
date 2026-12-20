import base64
import json
import time

import pytest

from app.services import auth_service
from tests.conftest import PASSWORD, TEST_SECRET, WRONG_PASSWORD, register, set_env


def test_register_login_and_me(client):
    created = register(client, email="An.Nguyen@Example.com", name="  An  ")
    assert created["user"]["email"] == "an.nguyen@example.com"
    assert created["user"]["display_name"] == "An"
    assert created["token_type"] == "bearer"
    assert created["expires_in"] == 7 * 24 * 3600

    login = client.post("/api/auth/login", json={"email": "an.nguyen@EXAMPLE.com", "password": PASSWORD})
    assert login.status_code == 200
    token = login.json()["access_token"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json() == created["user"]


def test_duplicate_email_is_409_regardless_of_case(client):
    register(client, email="trung@example.com")
    response = client.post(
        "/api/auth/register",
        json={"email": "TRUNG@example.com", "password": PASSWORD, "display_name": "Khác"},
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "Email này đã được đăng ký."


def test_wrong_password_and_unknown_email_get_same_answer(client):
    register(client, email="thu@example.com")
    wrong = client.post("/api/auth/login", json={"email": "thu@example.com", "password": WRONG_PASSWORD})
    unknown = client.post("/api/auth/login", json={"email": "khongco@example.com", "password": PASSWORD})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


@pytest.mark.parametrize(
    "payload",
    [
        {"email": "a@example.com", "password": PASSWORD[:7], "display_name": "An"},
        {"email": "a@example.com", "password": "x" * 129, "display_name": "An"},
        {"email": "khong-phai-email", "password": PASSWORD, "display_name": "An"},
        {"email": "a@example.com", "password": PASSWORD, "display_name": " "},
    ],
)
def test_register_validation(client, payload):
    response = client.post("/api/auth/register", json=payload)
    assert response.status_code == 422
    assert response.json()["errors"]


@pytest.mark.parametrize(
    "authorization",
    [None, "Bearer", "Bearer abc", "Bearer a.b.c", "Basic dXNlcjpwYXNz"],
)
def test_protected_routes_need_valid_token(client, authorization):
    headers = {"Authorization": authorization} if authorization else {}
    for method, path in (
        ("get", "/api/auth/me"),
        ("get", "/api/conversations"),
        ("post", "/api/chat"),
        ("get", "/api/orders"),
        ("post", "/api/orders"),
        ("get", "/api/orders/OD1001"),
    ):
        response = getattr(client, method)(path, headers=headers, **({"json": {}} if method == "post" else {}))
        assert response.status_code == 401, (method, path)
        assert response.headers["www-authenticate"] == "Bearer"


def _forge(payload: dict, secret: bytes) -> str:
    def b64(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    import hashlib
    import hmac

    unsigned = f"{b64(json.dumps({'alg': 'HS256', 'typ': 'JWT'}).encode())}.{b64(json.dumps(payload).encode())}"
    return f"{unsigned}.{b64(hmac.new(secret, unsigned.encode(), hashlib.sha256).digest())}"


def test_token_signed_with_the_old_sample_secret_is_rejected(client):
    user = register(client)["user"]
    # Trước đây backend mặc định ký bằng khóa mẫu có sẵn trong repo, nên ai cũng tự tạo được token.
    forged = _forge({"sub": user["id"], "exp": int(time.time()) + 3600}, b"change-me-in-production")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    genuine = _forge({"sub": user["id"], "exp": int(time.time()) + 3600}, TEST_SECRET.encode())
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {genuine}"}).status_code == 200


def test_expired_token_and_deleted_user_are_rejected(client):
    user = register(client)["user"]
    expired = _forge({"sub": user["id"], "exp": int(time.time()) - 1}, TEST_SECRET.encode())
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    ghost = _forge({"sub": "00000000-0000-0000-0000-000000000000", "exp": int(time.time()) + 60}, TEST_SECRET.encode())
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {ghost}"})
    assert response.status_code == 401
    not_uuid = _forge({"sub": "abc", "exp": int(time.time()) + 60}, TEST_SECRET.encode())
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {not_uuid}"}).status_code == 401


def _login(client, email: str, password: str) -> int:
    return client.post("/api/auth/login", json={"email": email, "password": password}).status_code


def test_wrong_passwords_are_limited_per_email_and_ip(client, monkeypatch):
    set_env(monkeypatch, "AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE", 3)
    register(client, email="limit@example.com")
    assert [_login(client, "limit@example.com", WRONG_PASSWORD) for _ in range(4)] == [401, 401, 401, 429]
    blocked = client.post("/api/auth/login", json={"email": "limit@example.com", "password": PASSWORD})
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) >= 1


def test_successful_logins_do_not_count(client, monkeypatch):
    set_env(monkeypatch, "AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE", 2)
    monkeypatch.setenv("AUTH_LOGIN_RATE_LIMIT_PER_MINUTE", "2")
    from tests.conftest import reset_state

    reset_state()
    register(client, email="ok@example.com")
    assert [_login(client, "ok@example.com", PASSWORD) for _ in range(5)] == [200] * 5


def test_others_cannot_lock_an_account_out(client, monkeypatch):
    """Trước đây 10 lần đăng nhập sai từ bất kỳ đâu khóa luôn chủ tài khoản."""
    from fastapi.testclient import TestClient

    from app.main import app

    set_env(monkeypatch, "AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE", 3)
    register(client, email="victim@example.com")
    with TestClient(app, client=("203.0.113.9", 4000)) as attacker:
        codes = [_login(attacker, "victim@example.com", WRONG_PASSWORD) for _ in range(6)]
    assert codes[-1] == 429
    assert _login(client, "victim@example.com", PASSWORD) == 200


def test_wrong_passwords_are_limited_per_ip_across_emails(client, monkeypatch):
    set_env(monkeypatch, "AUTH_LOGIN_RATE_LIMIT_PER_MINUTE", 3)
    codes = [_login(client, f"guess{i}@example.com", WRONG_PASSWORD) for i in range(4)]
    assert codes == [401, 401, 401, 429]


def test_logout_all_revokes_existing_tokens(client):
    created = register(client, email="many@example.com")
    first = {"Authorization": f"Bearer {created['access_token']}"}
    login = client.post("/api/auth/login", json={"email": "many@example.com", "password": PASSWORD}).json()
    second = {"Authorization": f"Bearer {login['access_token']}"}
    assert client.post("/api/auth/logout-all", headers=first).status_code == 204
    for headers in (first, second):
        response = client.get("/api/auth/me", headers=headers)
        assert response.status_code == 401
        assert "đăng xuất" in response.json()["detail"]
    fresh = client.post("/api/auth/login", json={"email": "many@example.com", "password": PASSWORD}).json()
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {fresh['access_token']}"}).status_code == 200


def test_token_without_version_from_older_release_still_works(client):
    user = register(client)["user"]
    old = _forge({"sub": user["id"], "exp": int(time.time()) + 60}, TEST_SECRET.encode())
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old}"}).status_code == 200


def test_validation_errors_are_in_vietnamese(client):
    body = client.post(
        "/api/auth/register", json={"email": "khong-phai-email", "password": "x", "display_name": "A"}
    ).json()
    assert body["detail"] == (
        "Email: Email không hợp lệ; Mật khẩu: Cần ít nhất 8 ký tự; Tên hiển thị: Cần ít nhất 2 ký tự"
    )
    assert [e["field"] for e in body["errors"]] == ["email", "password", "display_name"]


def test_register_is_rate_limited_per_ip(client, monkeypatch):
    set_env(monkeypatch, "AUTH_REGISTER_RATE_LIMIT_PER_HOUR", 2)
    payload = {"password": PASSWORD, "display_name": "An"}
    codes = [
        client.post("/api/auth/register", json={**payload, "email": f"r{i}@example.com"}).status_code for i in range(3)
    ]
    assert codes == [201, 201, 429]


def test_password_hash_roundtrip_and_old_iteration_count():
    hashed = auth_service.hash_password(PASSWORD, iterations=210_000)
    assert hashed.startswith("pbkdf2_sha256$210000$")
    assert auth_service.verify_password(PASSWORD, hashed)
    assert not auth_service.verify_password(WRONG_PASSWORD, hashed)
    assert not auth_service.verify_password(PASSWORD, "md5$1$abc$def")
    assert not auth_service.verify_password(PASSWORD, "khong-dung-dinh-dang")


@pytest.mark.parametrize("secret", ["change-this-dev-secret", "change-me-in-production"])
def test_sample_secret_refuses_to_start(mock_only, monkeypatch, secret):
    set_env(monkeypatch, "AUTH_SECRET_KEY", secret)
    with pytest.raises(auth_service.InsecureSecretError):
        auth_service.resolve_secret()


def test_production_requires_long_secret(mock_only, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    set_env(monkeypatch, "AUTH_SECRET_KEY", "ngan-qua")
    with pytest.raises(auth_service.InsecureSecretError):
        auth_service.resolve_secret()
    set_env(monkeypatch, "AUTH_SECRET_KEY", "")
    with pytest.raises(auth_service.InsecureSecretError):
        auth_service.resolve_secret()
    set_env(monkeypatch, "AUTH_SECRET_KEY", TEST_SECRET)
    assert auth_service.resolve_secret() == TEST_SECRET.encode()


def test_app_does_not_start_with_sample_secret(mock_only, monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    set_env(monkeypatch, "AUTH_SECRET_KEY", "change-this-dev-secret")
    with pytest.raises(auth_service.InsecureSecretError), TestClient(app):
        pass


def test_empty_secret_in_development_uses_random_key(mock_only, monkeypatch):
    set_env(monkeypatch, "AUTH_SECRET_KEY", "")
    first = auth_service.resolve_secret()
    assert len(first) == 32
    auth_service.reset()
    assert auth_service.resolve_secret() != first
