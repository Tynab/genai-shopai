import logging
import os
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg_pool import PoolTimeout

from app import db
from app.config import get_settings
from app.rate_limit import client_ip
from app.routers import auth, chat, conversations, orders, products
from app.services import auth_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("genai_shopai")

__version__ = "2.1.0"


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    # Kiểm tra khóa ký token ngay khi khởi động: cấu hình không an toàn thì không chạy.
    auth_service.resolve_secret()
    if settings.postgres_enabled and settings.db_auto_migrate:
        db.apply_schema()
    workers = os.getenv("WEB_CONCURRENCY", "1")
    if not settings.postgres_enabled:
        if settings.is_production:
            logger.warning(
                "APP_ENV=production nhưng chưa cấu hình PostgreSQL: tài khoản và đơn hàng mất khi tắt server."
            )
        if workers.isdigit() and int(workers) > 1:
            logger.warning(
                "Dữ liệu mẫu nằm trong bộ nhớ từng tiến trình: chạy %s worker sẽ cho mỗi worker một kho riêng "
                "(tài khoản, đơn, tồn kho lệch nhau). Dùng 1 worker hoặc cấu hình PostgreSQL.",
                workers,
            )
    logger.info(
        "Starting GenAI ShopAI API: env=%s, data=%s, ai=%s, trusted proxies=%s",
        settings.app_env,
        "postgres" if settings.postgres_enabled else "mock",
        f"{settings.llm_provider}:{settings.llm_model}" if settings.llm_enabled else "fallback",
        os.getenv("FORWARDED_ALLOW_IPS", "127.0.0.1"),
    )
    yield
    db.close_pool()


app = FastAPI(
    title="GenAI ShopAI API",
    description=(
        "Backend FastAPI cho demo sàn thương mại điện tử: tài khoản, sản phẩm, đơn hàng "
        "và bot chăm sóc khách hàng dùng LangChain, lưu lịch sử chat theo tài khoản."
    ),
    version=__version__,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().frontend_origins,
    # Đăng nhập bằng Bearer token trong header, không dùng cookie.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)

app.include_router(auth.router)
app.include_router(products.router)
app.include_router(orders.router)
app.include_router(conversations.router)
app.include_router(chat.router)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


FIELD_NAMES = {
    "email": "Email",
    "password": "Mật khẩu",
    "display_name": "Tên hiển thị",
    "customer_name": "Họ tên",
    "phone": "Số điện thoại",
    "address": "Địa chỉ",
    "items": "Sản phẩm",
    "quantity": "Số lượng",
    "product_id": "Mã sản phẩm",
    "message": "Tin nhắn",
    "title": "Tiêu đề",
    "mode": "Chế độ",
    "Idempotency-Key": "Idempotency-Key",
}


def _vietnamese_message(error: dict) -> str:
    """Thông báo lỗi dữ liệu bằng tiếng Việt cho các loại lỗi thường gặp; loại khác giữ nguyên của Pydantic."""
    kind = error.get("type", "")
    ctx = error.get("ctx") or {}
    if kind == "value_error":
        message = error["msg"].removeprefix("Value error, ")
        if "email address" in message:
            return "Email không hợp lệ"
        return message
    if kind == "missing":
        return "Thiếu thông tin"
    if kind == "string_too_short":
        return "Không được để trống" if ctx.get("min_length") == 1 else f"Cần ít nhất {ctx.get('min_length')} ký tự"
    if kind == "string_too_long":
        return f"Tối đa {ctx.get('max_length')} ký tự"
    if kind == "too_short":
        return f"Cần ít nhất {ctx.get('min_length')} mục"
    if kind == "too_long":
        return f"Tối đa {ctx.get('max_length')} mục"
    if kind == "greater_than_equal":
        return f"Phải từ {ctx.get('ge')} trở lên"
    if kind == "less_than_equal":
        return f"Tối đa {ctx.get('le')}"
    if kind in {"int_parsing", "int_type", "int_from_float"}:
        return "Phải là số nguyên"
    if kind in {"string_type", "dict_type", "list_type", "model_type", "json_invalid"}:
        return "Sai định dạng dữ liệu"
    if kind in {"enum", "literal_error"}:
        return f"Chỉ nhận {ctx.get('expected')}"
    if kind == "string_pattern_mismatch":
        return "Sai định dạng"
    return error["msg"]


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError):
    errors = []
    for error in exc.errors():
        parts = [str(part) for part in error["loc"] if part not in ("body", "query", "path", "header")]
        field = ".".join(parts)
        label = next((FIELD_NAMES[part] for part in reversed(parts) if part in FIELD_NAMES), field)
        errors.append({"field": field, "label": label, "message": _vietnamese_message(error)})
    detail = "; ".join(f"{e['label']}: {e['message']}" if e["field"] else e["message"] for e in errors)
    return JSONResponse(status_code=422, content={"detail": detail or "Dữ liệu không hợp lệ", "errors": errors})


@app.exception_handler(psycopg.DataError)
async def bad_data_handler(_: Request, exc: Exception):
    # Dữ liệu khách gửi mà PostgreSQL không nhận (ví dụ ký tự NUL): lỗi của request, không phải database hỏng.
    logger.info("Rejected input: %s: %s", type(exc).__name__, exc)
    return JSONResponse(status_code=400, content={"detail": "Dữ liệu gửi lên có ký tự không hợp lệ."})


@app.exception_handler(psycopg.OperationalError)
@app.exception_handler(psycopg.InterfaceError)
@app.exception_handler(PoolTimeout)
async def database_unavailable_handler(_: Request, exc: Exception):
    # Lỗi kết nối, pooler, timeout... là lỗi tạm thời phía máy chủ; ghi log đủ để điều tra.
    logger.error("Database unavailable: %s: %s", type(exc).__name__, exc)
    return JSONResponse(status_code=503, content={"detail": "Cơ sở dữ liệu tạm thời không phản hồi, thử lại sau nhé."})


@app.exception_handler(psycopg.Error)
async def database_error_handler(_: Request, exc: Exception):
    logger.exception("Database error: %s", type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "Máy chủ gặp lỗi, thử lại sau nhé."})


@app.get("/api/meta", tags=["health"])
def public_settings():
    """Giới hạn đặt hàng để giao diện hiển thị đúng theo cấu hình backend."""
    settings = get_settings()
    return {
        "order_max_quantity_per_product": settings.order_max_quantity_per_product,
        "order_max_total_quantity": settings.order_max_total_quantity,
    }


@app.get("/api/live", tags=["health"])
def liveness():
    """Tiến trình còn sống (không kiểm tra database), dùng cho liveness probe."""
    return {"status": "ok"}


@app.get("/api/health", tags=["health"])
def health_check(request: Request):
    settings = get_settings()
    database_ok = db.check_database()
    body = {
        "status": "ok" if database_ok else "degraded",
        "version": __version__,
        "data_source": "postgres" if settings.postgres_enabled else "mock",
        "database": "ok" if database_ok else "unavailable",
        "ai": settings.llm_provider if settings.llm_enabled else "fallback",
        # IP mà backend thấy cho chính request này: dùng để kiểm tra cấu hình FORWARDED_ALLOW_IPS sau proxy.
        "client_ip": client_ip(request),
    }
    return JSONResponse(status_code=200 if database_ok else 503, content=body)
