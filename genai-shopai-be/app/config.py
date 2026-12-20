"""Cấu hình đọc từ biến môi trường (và file .env nếu có)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache

from dotenv import load_dotenv

load_dotenv()

# Giá trị mẫu từng nằm trong .env.example/README: ai đọc repo cũng biết, không được dùng để ký token.
PLACEHOLDER_SECRETS = frozenset(
    {
        "",
        "change-this-dev-secret",
        "change-me-in-production",
        "changeme",
        "secret",
    }
)
MIN_SECRET_LENGTH = 32


def _int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} phải là số nguyên, đang là {raw!r}") from exc


def _float(name: str, default: float) -> float:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise ValueError(f"{name} phải là số, đang là {raw!r}") from exc


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if not raw:
        return default
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"{name} phải là true hoặc false, đang là {raw!r}")


def _list(name: str, default: str) -> list[str]:
    raw = os.getenv(name, "").strip() or default
    return [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    app_env: str = "development"

    auth_secret_key: str = ""
    auth_token_ttl_seconds: int = 60 * 60 * 24 * 7
    # Số lần đăng nhập SAI mỗi phút: theo IP, và theo cặp (email, IP) để không ai khóa được tài khoản người khác.
    auth_login_rate_limit_per_minute: int = 10
    auth_login_failures_per_email_per_minute: int = 5
    auth_register_rate_limit_per_hour: int = 10

    llm_provider: str = "openai"
    openai_api_key: str = ""
    openai_model: str = "gpt-5-mini"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    llm_timeout: float = 20.0
    llm_max_output_tokens: int = 2000
    llm_max_concurrent: int = 8
    llm_max_calls_per_minute: int = 60
    llm_max_calls_per_user_per_minute: int = 10
    llm_reasoning_effort: str = ""

    frontend_origins: list[str] = field(default_factory=list)

    db_host: str = ""
    db_port: int = 5432
    db_user: str = ""
    db_password: str = ""
    db_database: str = ""
    db_sslmode: str = "require"
    db_sslrootcert: str = ""
    db_pool_max_size: int = 5
    db_auto_migrate: bool = False

    order_max_quantity_per_product: int = 10
    order_max_total_quantity: int = 30
    order_hold_hours: float = 2.0
    order_rate_limit_per_hour: int = 10
    order_max_pending_per_user: int = 3

    max_history_messages: int = 16
    chat_rate_limit_per_minute: int = 20
    max_conversations_per_user: int = 200
    max_messages_per_conversation: int = 200

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def postgres_enabled(self) -> bool:
        # Mật khẩu có thể để trống khi PostgreSQL dùng trust/peer hoặc .pgpass.
        return bool(self.db_host and self.db_user and self.db_database)

    @property
    def llm_api_key(self) -> str:
        return self.groq_api_key if self.llm_provider == "groq" else self.openai_api_key

    @property
    def llm_model(self) -> str:
        return self.groq_model if self.llm_provider == "groq" else self.openai_model

    @property
    def llm_enabled(self) -> bool:
        return bool(self.llm_api_key)

    @property
    def secret_is_weak(self) -> bool:
        return self.auth_secret_key in PLACEHOLDER_SECRETS or len(self.auth_secret_key) < MIN_SECRET_LENGTH


@lru_cache
def get_settings() -> Settings:
    provider = os.getenv("LLM_PROVIDER", "").strip().lower() or "openai"
    if provider not in {"openai", "groq"}:
        raise ValueError(f"LLM_PROVIDER chỉ nhận openai hoặc groq, đang là {provider!r}")
    app_env = os.getenv("APP_ENV", "").strip().lower() or "development"
    if app_env not in {"development", "production"}:
        raise ValueError(f"APP_ENV chỉ nhận development hoặc production, đang là {app_env!r}")
    return Settings(
        app_env=app_env,
        auth_secret_key=os.getenv("AUTH_SECRET_KEY", "").strip(),
        auth_token_ttl_seconds=_int("AUTH_TOKEN_TTL_SECONDS", 60 * 60 * 24 * 7),
        auth_login_rate_limit_per_minute=_int("AUTH_LOGIN_RATE_LIMIT_PER_MINUTE", 10),
        auth_login_failures_per_email_per_minute=_int("AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE", 5),
        auth_register_rate_limit_per_hour=_int("AUTH_REGISTER_RATE_LIMIT_PER_HOUR", 10),
        llm_provider=provider,
        openai_api_key=os.getenv("OPENAI_API_KEY", "").strip(),
        openai_model=os.getenv("OPENAI_MODEL", "").strip() or "gpt-5-mini",
        groq_api_key=os.getenv("GROQ_API_KEY", "").strip(),
        groq_model=os.getenv("GROQ_MODEL", "").strip() or "openai/gpt-oss-20b",
        llm_timeout=_float("LLM_TIMEOUT_SECONDS", 20.0),
        llm_max_output_tokens=_int("LLM_MAX_OUTPUT_TOKENS", 2000),
        llm_max_concurrent=_int("LLM_MAX_CONCURRENT", 8),
        llm_max_calls_per_minute=_int("LLM_MAX_CALLS_PER_MINUTE", 60),
        llm_max_calls_per_user_per_minute=_int("LLM_MAX_CALLS_PER_USER_PER_MINUTE", 10),
        llm_reasoning_effort=os.getenv("LLM_REASONING_EFFORT", "").strip().lower(),
        frontend_origins=_list("FRONTEND_ORIGIN", "http://localhost:3000,http://127.0.0.1:3000"),
        db_host=os.getenv("DB_HOST", "").strip(),
        db_port=_int("DB_PORT", 5432),
        db_user=os.getenv("DB_USER", "").strip(),
        db_password=os.getenv("DB_PASSWORD", ""),
        db_database=os.getenv("DB_DATABASE", "").strip(),
        db_sslmode=os.getenv("DB_SSLMODE", "").strip() or "require",
        db_sslrootcert=os.getenv("DB_SSLROOTCERT", "").strip(),
        db_pool_max_size=_int("DB_POOL_MAX_SIZE", 5),
        db_auto_migrate=_bool("DB_AUTO_MIGRATE", False),
        order_max_quantity_per_product=_int("ORDER_MAX_QUANTITY_PER_PRODUCT", 10),
        order_max_total_quantity=_int("ORDER_MAX_TOTAL_QUANTITY", 30),
        order_hold_hours=_float("ORDER_HOLD_HOURS", 2.0),
        order_rate_limit_per_hour=_int("ORDER_RATE_LIMIT_PER_HOUR", 10),
        order_max_pending_per_user=_int("ORDER_MAX_PENDING_PER_USER", 3),
        max_history_messages=_int("MAX_HISTORY_MESSAGES", 16),
        chat_rate_limit_per_minute=_int("CHAT_RATE_LIMIT_PER_MINUTE", 20),
        max_conversations_per_user=_int("MAX_CONVERSATIONS_PER_USER", 200),
        max_messages_per_conversation=_int("MAX_MESSAGES_PER_CONVERSATION", 200),
    )
