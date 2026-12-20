"""Fixture dùng chung.

Mặc định test chạy với dữ liệu mẫu. Đặt TEST_DATABASE_HOST (và TEST_DATABASE_PORT/USER/PASSWORD/NAME
nếu cần) để chạy thêm cùng bộ test trên PostgreSQL thật: schema.sql + seed.sql được nạp lại trước mỗi test.
"""

from __future__ import annotations

import itertools
import os
import secrets
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from app import db
from app.config import get_settings
from app.routers import auth as auth_router
from app.routers import chat as chat_router
from app.routers import orders as orders_router
from app.services import account_service, auth_service, chat_service, data_service, mock_data

SUPABASE_DIR = Path(__file__).resolve().parents[1] / "supabase"
# Sinh ngẫu nhiên mỗi lần chạy, không viết cứng trong mã.
TEST_SECRET = secrets.token_urlsafe(48)
PASSWORD = f"pw-{secrets.token_hex(8)}"
WRONG_PASSWORD = f"wrong-{secrets.token_hex(8)}"
ENV_KEYS = (
    "APP_ENV",
    "AUTH_SECRET_KEY",
    "AUTH_TOKEN_TTL_SECONDS",
    "AUTH_LOGIN_RATE_LIMIT_PER_MINUTE",
    "AUTH_REGISTER_RATE_LIMIT_PER_HOUR",
    "AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE",
    "LLM_PROVIDER",
    "LLM_REASONING_EFFORT",
    "LLM_MAX_CALLS_PER_USER_PER_MINUTE",
    "DB_AUTO_MIGRATE",
    "ORDER_MAX_PENDING_PER_USER",
    "MAX_MESSAGES_PER_CONVERSATION",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "GROQ_API_KEY",
    "GROQ_MODEL",
    "LLM_MAX_CONCURRENT",
    "LLM_MAX_CALLS_PER_MINUTE",
    "DB_HOST",
    "DB_PORT",
    "DB_USER",
    "DB_PASSWORD",
    "DB_DATABASE",
    "DB_SSLMODE",
    "MAX_HISTORY_MESSAGES",
    "MAX_CONVERSATIONS_PER_USER",
    "CHAT_RATE_LIMIT_PER_MINUTE",
    "ORDER_MAX_QUANTITY_PER_PRODUCT",
    "ORDER_MAX_TOTAL_QUANTITY",
    "ORDER_HOLD_HOURS",
    "ORDER_RATE_LIMIT_PER_HOUR",
)
RATE_LIMIT_KEYS = (
    "AUTH_LOGIN_RATE_LIMIT_PER_MINUTE",
    "AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE",
    "ORDER_MAX_PENDING_PER_USER",
    "AUTH_REGISTER_RATE_LIMIT_PER_HOUR",
    "CHAT_RATE_LIMIT_PER_MINUTE",
    "ORDER_RATE_LIMIT_PER_HOUR",
)
_emails = itertools.count(1)


def _pg_params() -> dict | None:
    host = os.getenv("TEST_DATABASE_HOST")
    if not host:
        return None
    return {
        "host": host,
        "port": os.getenv("TEST_DATABASE_PORT", "5432"),
        "user": os.getenv("TEST_DATABASE_USER", "postgres"),
        "password": os.getenv("TEST_DATABASE_PASSWORD", ""),
        "dbname": os.getenv("TEST_DATABASE_NAME", "genai_shopai_test"),
    }


def _conninfo(params: dict) -> str:
    return psycopg.conninfo.make_conninfo(**{k: v for k, v in params.items() if v}, sslmode="disable")


def _reset_postgres(params: dict) -> None:
    with psycopg.connect(_conninfo(params), autocommit=True) as conn:
        conn.execute(
            "drop table if exists public.messages, public.conversations, public.order_items,"
            " public.orders, public.users, public.faqs, public.products cascade"
        )
        conn.execute("drop sequence if exists public.order_number_seq")
        conn.execute((SUPABASE_DIR / "schema.sql").read_text(encoding="utf-8"))
        conn.execute((SUPABASE_DIR / "seed.sql").read_text(encoding="utf-8"))


def reset_state() -> None:
    get_settings.cache_clear()
    db.close_pool()
    mock_data.reset()
    account_service.reset_memory_store()
    auth_service.reset()
    chat_service.reset_llm()
    data_service._last_expire_check = 0.0
    settings = get_settings()
    for limiter, limit in (
        (chat_router.limiter, settings.chat_rate_limit_per_minute),
        (orders_router.create_limiter, settings.order_rate_limit_per_hour),
        (auth_router.login_limiter, settings.auth_login_rate_limit_per_minute),
        (auth_router.login_email_limiter, settings.auth_login_failures_per_email_per_minute),
        (auth_router.register_limiter, settings.auth_register_rate_limit_per_hour),
    ):
        limiter.reset()
        limiter.limit = limit


@pytest.fixture(autouse=True)
def fast_password_hashing(monkeypatch):
    # 600.000 vòng PBKDF2 cho mỗi lần đăng ký làm test chậm; logic không phụ thuộc số vòng.
    monkeypatch.setattr(auth_service, "HASH_ITERATIONS", 1_000)
    monkeypatch.setattr(auth_service, "_DUMMY_HASH", None)


def _clear_env(monkeypatch) -> None:
    for key in ENV_KEYS:
        monkeypatch.setenv(key, "")
    monkeypatch.setenv("AUTH_SECRET_KEY", TEST_SECRET)
    # Test chức năng không vướng giới hạn tốc độ; test riêng bật lại khi cần.
    for key in RATE_LIMIT_KEYS:
        monkeypatch.setenv(key, "0")


@pytest.fixture(params=["mock", "postgres"])
def backend(request, monkeypatch) -> str:
    _clear_env(monkeypatch)
    if request.param == "postgres":
        params = _pg_params()
        if params is None:
            pytest.skip("Đặt TEST_DATABASE_HOST để chạy test trên PostgreSQL")
        _reset_postgres(params)
        monkeypatch.setenv("DB_HOST", params["host"])
        monkeypatch.setenv("DB_PORT", str(params["port"]))
        monkeypatch.setenv("DB_USER", params["user"])
        monkeypatch.setenv("DB_PASSWORD", params["password"])
        monkeypatch.setenv("DB_DATABASE", params["dbname"])
        monkeypatch.setenv("DB_SSLMODE", "disable")
    reset_state()
    yield request.param
    reset_state()


@pytest.fixture
def client(backend) -> TestClient:
    from app.main import app

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def mock_only(monkeypatch):
    _clear_env(monkeypatch)
    reset_state()
    yield
    reset_state()


def register(client: TestClient, email: str | None = None, password: str = PASSWORD, name: str = "Khách Test"):
    email = email or f"khach{next(_emails)}@example.com"
    response = client.post("/api/auth/register", json={"email": email, "password": password, "display_name": name})
    assert response.status_code == 201, response.text
    return response.json()


def auth_headers(client: TestClient, **kwargs) -> dict:
    return {"Authorization": f"Bearer {register(client, **kwargs)['access_token']}"}


@pytest.fixture
def headers(client) -> dict:
    return auth_headers(client)


def order_payload(**overrides) -> dict:
    payload = {
        "customer_name": "Nguyen Van A",
        "phone": "0909009009",
        "address": "123 Nguyen Hue, Quan 1, TP.HCM",
        "items": [{"product_id": "p001", "quantity": 1}],
    }
    payload.update(overrides)
    return payload


def run_sql(sql: str, params: tuple | None = None) -> list[tuple]:
    """Chạy SQL trực tiếp trên database test (chỉ dùng trong test chế độ postgres)."""
    with psycopg.connect(_conninfo(_pg_params()), autocommit=True) as conn:
        cursor = conn.execute(sql, params)
        return cursor.fetchall() if cursor.description else []


def set_stock(backend: str, product_id: str, stock: int) -> None:
    if backend == "postgres":
        run_sql("update public.products set stock = %s where id = %s", (stock, product_id))
    else:
        mock_data.get_product(product_id)["stock"] = stock


def expire_order_now(backend: str, order_id: str) -> None:
    from datetime import UTC, datetime, timedelta

    if backend == "postgres":
        run_sql("update public.orders set expires_at = now() - interval '1 minute' where id = %s", (order_id,))
    else:
        mock_data.get_order(order_id)["expires_at"] = datetime.now(UTC) - timedelta(minutes=1)


def set_env(monkeypatch, name: str, value: str | int) -> None:
    monkeypatch.setenv(name, str(value))
    reset_state()
