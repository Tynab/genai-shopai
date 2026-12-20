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
        "Starting GenAI ShopAI API: env=%s, data=%s, ai=%s",
        settings.app_env,
        "postgres" if settings.postgres_enabled else "mock",
        f"{settings.llm_provider}:{settings.llm_model}" if settings.llm_enabled else "fallback",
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


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError):
    errors = []
    for error in exc.errors():
        field = ".".join(str(part) for part in error["loc"] if part not in ("body", "query", "path", "header"))
        message = error["msg"].removeprefix("Value error, ")
        errors.append({"field": field, "message": message})
    detail = "; ".join(f"{e['field']}: {e['message']}" if e["field"] else e["message"] for e in errors)
    return JSONResponse(status_code=422, content={"detail": detail or "Dữ liệu không hợp lệ", "errors": errors})


@app.exception_handler(psycopg.Error)
@app.exception_handler(PoolTimeout)
async def database_error_handler(_: Request, exc: Exception):
    # Lỗi kết nối, pooler, timeout... đều là lỗi tạm thời phía máy chủ; ghi log đủ để điều tra.
    logger.error("Database error: %s: %s", type(exc).__name__, exc)
    return JSONResponse(status_code=503, content={"detail": "Cơ sở dữ liệu tạm thời không phản hồi, thử lại sau nhé."})


@app.get("/api/live", tags=["health"])
def liveness():
    """Tiến trình còn sống (không kiểm tra database), dùng cho liveness probe."""
    return {"status": "ok"}


@app.get("/api/health", tags=["health"])
def health_check():
    settings = get_settings()
    database_ok = db.check_database()
    body = {
        "status": "ok" if database_ok else "degraded",
        "version": __version__,
        "data_source": "postgres" if settings.postgres_enabled else "mock",
        "database": "ok" if database_ok else "unavailable",
        "ai": settings.llm_provider if settings.llm_enabled else "fallback",
    }
    return JSONResponse(status_code=200 if database_ok else 503, content=body)
