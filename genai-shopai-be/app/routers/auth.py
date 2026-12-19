from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.config import get_settings
from app.rate_limit import RateLimiter, client_ip
from app.schemas.auth import AuthResponse, LoginRequest, RegisterRequest, UserPublic
from app.services import account_service, auth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])

_settings = get_settings()
login_limiter = RateLimiter(_settings.auth_login_rate_limit_per_minute)
register_limiter = RateLimiter(_settings.auth_register_rate_limit_per_hour, window_seconds=3600)

TOO_MANY_LOGINS = "Bạn thử đăng nhập quá nhiều lần, đợi một chút rồi thử lại nhé."


def _auth_response(user: dict) -> AuthResponse:
    return AuthResponse(
        access_token=auth_service.create_access_token(user["id"]),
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
    # Giới hạn theo cả IP và email: chặn dò mật khẩu một tài khoản từ nhiều IP lẫn dò nhiều tài khoản từ một IP.
    login_limiter.check(f"ip:{client_ip(request)}", TOO_MANY_LOGINS)
    login_limiter.check(f"email:{account_service.normalize_email(payload.email)}", TOO_MANY_LOGINS)
    user = auth_service.authenticate_user(payload.email, payload.password)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email hoặc mật khẩu không đúng.")
    return _auth_response(user)


@router.get("/me", response_model=UserPublic)
def me(user: dict = Depends(auth_service.require_user)):
    return UserPublic(**user)
