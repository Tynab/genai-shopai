"""Tài khoản và lịch sử chat theo tài khoản: PostgreSQL nếu đã cấu hình, ngược lại lưu trong bộ nhớ tiến trình."""

from __future__ import annotations

import threading
import uuid
from datetime import UTC, datetime

import psycopg

from app.config import get_settings
from app.db import connect, postgres_enabled
from app.schemas.chat import ChatMessage, ChatMode

DEFAULT_TITLE = "Cuộc trò chuyện mới"


class EmailTakenError(Exception):
    pass


class ConversationNotFoundError(Exception):
    pass


_lock = threading.RLock()
mock_users_by_id: dict[str, dict] = {}
mock_users_by_email: dict[str, dict] = {}
mock_conversations: dict[str, dict] = {}
mock_messages: dict[str, list[dict]] = {}


def reset_memory_store() -> None:
    with _lock:
        mock_users_by_id.clear()
        mock_users_by_email.clear()
        mock_conversations.clear()
        mock_messages.clear()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _iso(value) -> str:
    return value.isoformat() if isinstance(value, datetime) else str(value)


def _valid_uuid(value: str) -> bool:
    # Mã không phải UUID thì coi như không tồn tại (PostgreSQL sẽ báo lỗi kiểu dữ liệu nếu truyền vào).
    try:
        uuid.UUID(value)
    except (ValueError, TypeError, AttributeError):
        return False
    return True


def _public_user(row: dict) -> dict:
    # token_version chỉ dùng nội bộ để thu hồi token, không trả ra API (UserPublic bỏ qua trường thừa).
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "display_name": row["display_name"],
        "token_version": int(row.get("token_version") or 0),
    }


def _conversation_summary(row: dict) -> dict:
    return {
        "id": str(row["id"]),
        "title": row.get("title") or DEFAULT_TITLE,
        "mode": row["mode"],
        "created_at": _iso(row["created_at"]),
        "updated_at": _iso(row.get("updated_at") or row["created_at"]),
        "message_count": int(row.get("message_count") or 0),
        "last_message": row.get("last_message"),
    }


# ---------------------------------------------------------------------------
# Tài khoản
# ---------------------------------------------------------------------------


def get_user_by_email(email: str) -> dict | None:
    """Tài khoản kèm password_hash (chỉ dùng để đăng nhập)."""
    normalized = normalize_email(email)
    if not postgres_enabled():
        with _lock:
            user = mock_users_by_email.get(normalized)
            return _public_user(user) | {"password_hash": user["password_hash"]} if user else None

    with connect() as conn:
        row = conn.execute(
            "select id, email, display_name, password_hash, token_version from public.users where lower(email) = %s limit 1",
            (normalized,),
        ).fetchone()
    return _public_user(row) | {"password_hash": row["password_hash"]} if row else None


def get_user_by_id(user_id: str) -> dict | None:
    if not _valid_uuid(user_id):
        return None
    if not postgres_enabled():
        with _lock:
            user = mock_users_by_id.get(user_id)
            return _public_user(user) if user else None

    with connect() as conn:
        row = conn.execute(
            "select id, email, display_name, token_version from public.users where id = %s", (user_id,)
        ).fetchone()
    return _public_user(row) if row else None


def create_user(email: str, display_name: str, password_hash: str) -> dict:
    normalized = normalize_email(email)
    if not postgres_enabled():
        with _lock:
            if normalized in mock_users_by_email:
                raise EmailTakenError("Email này đã được đăng ký.")
            user = {
                "id": str(uuid.uuid4()),
                "email": normalized,
                "display_name": display_name,
                "password_hash": password_hash,
                "token_version": 0,
                "created_at": _now_iso(),
            }
            mock_users_by_id[user["id"]] = user
            mock_users_by_email[normalized] = user
            return _public_user(user)

    try:
        with connect() as conn:
            row = conn.execute(
                """
                insert into public.users (email, display_name, password_hash)
                values (%s, %s, %s)
                returning id, email, display_name, token_version
                """,
                (normalized, display_name, password_hash),
            ).fetchone()
    except psycopg.errors.UniqueViolation as exc:
        # Hai lần đăng ký cùng email chạy song song, hoặc email đã có với chữ hoa/thường khác.
        raise EmailTakenError("Email này đã được đăng ký.") from exc
    return _public_user(row)


def bump_token_version(user_id: str) -> None:
    """Tăng phiên bản token: mọi token đã cấp trước đó hết hiệu lực."""
    if not postgres_enabled():
        with _lock:
            user = mock_users_by_id.get(user_id)
            if user:
                user["token_version"] = int(user.get("token_version") or 0) + 1
        return
    with connect() as conn:
        conn.execute("update public.users set token_version = token_version + 1 where id = %s", (user_id,))


# ---------------------------------------------------------------------------
# Cuộc trò chuyện
# ---------------------------------------------------------------------------


def _mock_summary(conversation: dict) -> dict:
    messages = mock_messages.get(conversation["id"], [])
    row = dict(conversation)
    row["message_count"] = len(messages)
    row["last_message"] = messages[-1]["content"] if messages else None
    return _conversation_summary(row)


_SUMMARY_SQL = """
select
  c.id, c.mode, c.title, c.created_at, c.updated_at,
  (select count(*) from public.messages m where m.conversation_id = c.id) as message_count,
  (
    select m.content from public.messages m
    where m.conversation_id = c.id
    order by m.created_at desc, m.seq desc
    limit 1
  ) as last_message
from public.conversations c
"""


def create_conversation(user_id: str, mode: ChatMode, title: str) -> dict:
    limit = get_settings().max_conversations_per_user
    if not postgres_enabled():
        now = _now_iso()
        with _lock:
            conversation = {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "mode": mode.value,
                "title": title,
                "created_at": now,
                "updated_at": now,
            }
            mock_conversations[conversation["id"]] = conversation
            mock_messages[conversation["id"]] = []
            _prune_mock_conversations(user_id, limit)
            return _mock_summary(conversation)

    with connect() as conn, conn.transaction():
        row = conn.execute(
            """
            insert into public.conversations (user_id, mode, title)
            values (%s, %s, %s)
            returning id, mode, title, created_at, updated_at
            """,
            (user_id, mode.value, title),
        ).fetchone()
        if limit > 0:
            # Giữ tối đa `limit` cuộc trò chuyện gần nhất cho mỗi tài khoản.
            conn.execute(
                """
                delete from public.conversations
                where user_id = %(user_id)s and id in (
                  select id from public.conversations
                  where user_id = %(user_id)s
                  order by updated_at desc, created_at desc
                  offset %(limit)s
                )
                """,
                {"user_id": user_id, "limit": limit},
            )
    return _conversation_summary(dict(row) | {"message_count": 0, "last_message": None})


def _prune_mock_conversations(user_id: str, limit: int) -> None:
    if limit <= 0:
        return
    own = sorted(
        (c for c in mock_conversations.values() if c["user_id"] == user_id),
        key=lambda c: (c["updated_at"], c["created_at"]),
        reverse=True,
    )
    for conversation in own[limit:]:
        mock_conversations.pop(conversation["id"], None)
        mock_messages.pop(conversation["id"], None)


def get_conversation(user_id: str, conversation_id: str) -> dict | None:
    if not _valid_uuid(conversation_id):
        return None
    if not postgres_enabled():
        with _lock:
            conversation = mock_conversations.get(conversation_id)
            if not conversation or conversation["user_id"] != user_id:
                return None
            return _mock_summary(conversation)

    with connect() as conn:
        row = conn.execute(f"{_SUMMARY_SQL} where c.id = %s and c.user_id = %s", (conversation_id, user_id)).fetchone()
    return _conversation_summary(row) if row else None


def list_conversations(user_id: str) -> list[dict]:
    limit = get_settings().max_conversations_per_user or 1000
    if not postgres_enabled():
        with _lock:
            rows = [_mock_summary(c) for c in mock_conversations.values() if c["user_id"] == user_id]
        return sorted(rows, key=lambda item: item["updated_at"], reverse=True)[:limit]

    with connect() as conn:
        rows = conn.execute(
            f"{_SUMMARY_SQL} where c.user_id = %s order by c.updated_at desc, c.created_at desc limit %s",
            (user_id, limit),
        ).fetchall()
    return [_conversation_summary(row) for row in rows]


def update_conversation(
    user_id: str, conversation_id: str, title: str | None = None, mode: ChatMode | None = None
) -> dict | None:
    if not _valid_uuid(conversation_id):
        return None
    if not postgres_enabled():
        with _lock:
            row = mock_conversations.get(conversation_id)
            if not row or row["user_id"] != user_id:
                return None
            if title is not None:
                row["title"] = title
            if mode is not None:
                row["mode"] = mode.value
            row["updated_at"] = _now_iso()
            return _mock_summary(row)

    with connect() as conn:
        updated = conn.execute(
            """
            update public.conversations
            set title = coalesce(%s, title), mode = coalesce(%s, mode), updated_at = now()
            where id = %s and user_id = %s
            returning id
            """,
            (title, mode.value if mode is not None else None, conversation_id, user_id),
        ).fetchone()
    return get_conversation(user_id, conversation_id) if updated else None


def delete_conversation(user_id: str, conversation_id: str) -> bool:
    if not _valid_uuid(conversation_id):
        return False
    if not postgres_enabled():
        with _lock:
            conversation = mock_conversations.get(conversation_id)
            if not conversation or conversation["user_id"] != user_id:
                return False
            mock_conversations.pop(conversation_id, None)
            mock_messages.pop(conversation_id, None)
            return True

    with connect() as conn:
        cursor = conn.execute(
            "delete from public.conversations where id = %s and user_id = %s", (conversation_id, user_id)
        )
        return cursor.rowcount > 0


# ---------------------------------------------------------------------------
# Tin nhắn
# ---------------------------------------------------------------------------


def list_messages(conversation_id: str, limit: int | None = None) -> list[ChatMessage]:
    """Tin nhắn theo thứ tự thời gian; `limit` lấy N tin gần nhất. Người gọi phải kiểm tra quyền trước."""
    if not _valid_uuid(conversation_id):
        return []
    if not postgres_enabled():
        with _lock:
            items = list(mock_messages.get(conversation_id, []))
        if limit is not None:
            items = items[-limit:] if limit > 0 else []
        return [ChatMessage(role=item["role"], content=item["content"]) for item in items]

    with connect() as conn:
        rows = conn.execute(
            """
            select role, content from (
              select role, content, created_at, seq
              from public.messages
              where conversation_id = %(id)s and role in ('user', 'assistant')
              order by created_at desc, seq desc
              limit %(limit)s
            ) recent
            order by created_at asc, seq asc
            """,
            {"id": conversation_id, "limit": limit},
        ).fetchall()
    return [ChatMessage(role=row["role"], content=row["content"]) for row in rows]


def append_messages(conversation_id: str, messages: list[tuple[str, str]]) -> None:
    """Lưu một lượt hỏi đáp (nhiều tin) trong cùng một transaction, giữ đúng thứ tự."""
    messages = [(role, content.strip()) for role, content in messages if content.strip()]
    if not messages:
        return
    gone = "Cuộc trò chuyện này vừa bị xóa, bạn mở cuộc trò chuyện mới nhé."
    if not postgres_enabled():
        with _lock:
            if conversation_id not in mock_conversations:
                raise ConversationNotFoundError(gone)
            target = mock_messages.setdefault(conversation_id, [])
            for role, content in messages:
                target.append({"role": role, "content": content, "created_at": _now_iso()})
            mock_conversations[conversation_id]["updated_at"] = _now_iso()
        return

    try:
        with connect() as conn, conn.transaction():
            with conn.cursor() as cur:
                cur.executemany(
                    "insert into public.messages (conversation_id, role, content) values (%s, %s, %s)",
                    [(conversation_id, role, content) for role, content in messages],
                )
            conn.execute("update public.conversations set updated_at = now() where id = %s", (conversation_id,))
    except psycopg.errors.ForeignKeyViolation as exc:
        # Cuộc trò chuyện bị xóa (ở tab khác, hoặc bị đẩy ra khi vượt giới hạn) trong lúc chờ mô hình trả lời.
        raise ConversationNotFoundError(gone) from exc


def clear_messages(conversation_id: str) -> None:
    if not postgres_enabled():
        with _lock:
            mock_messages[conversation_id] = []
        return

    with connect() as conn:
        conn.execute("delete from public.messages where conversation_id = %s", (conversation_id,))
