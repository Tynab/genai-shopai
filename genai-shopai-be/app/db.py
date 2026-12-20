"""Kết nối PostgreSQL dùng chung (pool), dùng khi đã cấu hình DB_HOST/DB_USER/DB_DATABASE."""

from __future__ import annotations

import logging
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.config import get_settings

logger = logging.getLogger(__name__)

_pool: ConnectionPool | None = None
_pool_lock = threading.Lock()


def postgres_enabled() -> bool:
    return get_settings().postgres_enabled


def _conninfo() -> str:
    settings = get_settings()
    params: dict[str, object] = {
        "host": settings.db_host,
        "port": settings.db_port,
        "user": settings.db_user,
        "dbname": settings.db_database,
        "connect_timeout": 10,
        "application_name": "genai-shopai-be",
    }
    if settings.db_password:
        params["password"] = settings.db_password
    if settings.db_sslmode:
        params["sslmode"] = settings.db_sslmode
    if settings.db_sslrootcert:
        params["sslrootcert"] = settings.db_sslrootcert
    return psycopg.conninfo.make_conninfo(**params)


def _get_pool() -> ConnectionPool:
    global _pool
    with _pool_lock:
        if _pool is None:
            _pool = ConnectionPool(
                _conninfo(),
                min_size=0,
                max_size=get_settings().db_pool_max_size,
                # prepare_threshold=None: không dùng prepared statement phía server, bắt buộc khi đi qua
                # pooler ở chế độ transaction (Supabase Supavisor cổng 6543, PgBouncer).
                kwargs={"row_factory": dict_row, "prepare_threshold": None},
                timeout=10,
                check=ConnectionPool.check_connection,
                open=True,
            )
        return _pool


def close_pool() -> None:
    global _pool
    with _pool_lock:
        if _pool is not None:
            _pool.close()
            _pool = None


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    with _get_pool().connection() as conn:
        yield conn


def check_database() -> bool:
    if not postgres_enabled():
        return True
    try:
        with connect() as conn:
            conn.execute("select 1")
        return True
    except Exception:  # noqa: BLE001 - health check chỉ cần biết sống hay chết
        logger.exception("Database health check failed")
        return False


SCHEMA_FILE = Path(__file__).resolve().parents[1] / "supabase" / "schema.sql"


def apply_schema() -> None:
    """Chạy schema.sql (idempotent) khi khởi động, để nâng cấp database đang có mỗi lần cập nhật backend.

    Khóa advisory để nhiều tiến trình khởi động cùng lúc không chạy chồng lên nhau.
    """
    sql = SCHEMA_FILE.read_text(encoding="utf-8")
    with connect() as conn, conn.transaction():
        conn.execute("select pg_advisory_xact_lock(hashtextextended('genai-shopai:schema', 0))")
        conn.execute(sql)
    logger.info("Applied %s", SCHEMA_FILE.name)
