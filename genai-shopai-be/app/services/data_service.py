"""Sản phẩm, FAQ và đơn hàng: PostgreSQL (Supabase hoặc server bất kỳ) nếu đã cấu hình, ngược lại dùng dữ liệu mẫu."""

from __future__ import annotations

import logging
import time
from datetime import UTC, datetime, timedelta

import psycopg

from app.config import get_settings
from app.db import connect, postgres_enabled
from app.schemas.order import CreateOrderRequest
from app.schemas.product import ProductSort
from app.services import mock_data
from app.text import matches_search

logger = logging.getLogger(__name__)

ALL_CATEGORIES = "Tất cả"
NEW_ORDER_STATUS = "Chờ xác nhận"
CANCELLED_STATUS = "Đã hủy"
PII_FIELDS = ("customer_name", "phone", "address")
MAX_ORDERS_PER_LIST = 50
# Dọn đơn quá hạn giữ hàng tối đa mỗi phút một lần trên mỗi tiến trình.
_EXPIRE_INTERVAL_SECONDS = 60
_last_expire_check = 0.0

PRODUCT_COLUMNS = """
  id, name, slug, description, price, original_price, category, rating,
  sold_count, stock, image_url, variants, tags
"""
ORDER_COLUMNS = "id, user_id, is_sample, customer_name, phone, address, status, total_amount, created_at, expires_at"

_SORT_SQL = {
    ProductSort.POPULAR: "sold_count desc, id asc",
    ProductSort.PRICE_ASC: "price asc, id asc",
    ProductSort.PRICE_DESC: "price desc, id asc",
    ProductSort.RATING: "rating desc, sold_count desc, id asc",
}

_SORT_KEY = {
    ProductSort.POPULAR: lambda p: (-p["sold_count"], p["id"]),
    ProductSort.PRICE_ASC: lambda p: (p["price"], p["id"]),
    ProductSort.PRICE_DESC: lambda p: (-p["price"], p["id"]),
    ProductSort.RATING: lambda p: (-p["rating"], -p["sold_count"], p["id"]),
}


class OrderError(Exception):
    """Lỗi nghiệp vụ khi tạo đơn; message hiển thị được cho khách."""


class ProductNotFoundError(OrderError):
    pass


class OutOfStockError(OrderError):
    pass


class IdempotencyConflictError(OrderError):
    pass


class TooManyPendingOrdersError(OrderError):
    pass


# ---------------------------------------------------------------------------
# Sản phẩm, FAQ
# ---------------------------------------------------------------------------


def _normalize_product(row: dict) -> dict:
    product = dict(row)
    product["rating"] = float(product.get("rating") or 0)
    product["variants"] = list(product.get("variants") or [])
    product["tags"] = list(product.get("tags") or [])
    return product


def _apply_filters(
    products: list[dict],
    search: str | None,
    category: str | None,
    max_price: int | None,
    sort: ProductSort,
) -> list[dict]:
    filtered = [
        product
        for product in products
        if (not category or category == ALL_CATEGORIES or product["category"] == category)
        and (max_price is None or product["price"] <= max_price)
        and matches_search(product, search or "")
    ]
    return sorted(filtered, key=_SORT_KEY[sort])


def list_products(
    search: str | None = None,
    category: str | None = None,
    max_price: int | None = None,
    sort: ProductSort = ProductSort.POPULAR,
) -> list[dict]:
    _maybe_expire_orders()
    if not postgres_enabled():
        with mock_data.LOCK:
            products = [dict(product) for product in mock_data.PRODUCTS]
        return _apply_filters(products, search, category, max_price, sort)

    category_filter = None if not category or category == ALL_CATEGORIES else category
    with connect() as conn:
        rows = conn.execute(
            f"""
            select {PRODUCT_COLUMNS}
            from public.products
            where (%(category)s::text is null or category = %(category)s::text)
              and (%(max_price)s::integer is null or price <= %(max_price)s::integer)
            order by {_SORT_SQL[sort]}
            """,
            {"category": category_filter, "max_price": max_price},
        ).fetchall()
    # Tìm kiếm không dấu làm ở tầng ứng dụng để giống hệt chế độ dữ liệu mẫu
    # (catalog demo nhỏ; catalog lớn nên dùng unaccent + full text search của PostgreSQL).
    return _apply_filters([_normalize_product(row) for row in rows], search, None, None, sort)


def get_categories() -> list[str]:
    if not postgres_enabled():
        with mock_data.LOCK:
            return sorted({product["category"] for product in mock_data.PRODUCTS})

    with connect() as conn:
        rows = conn.execute("select distinct category from public.products order by category asc").fetchall()
    return [row["category"] for row in rows]


def get_product(product_id_or_slug: str) -> dict | None:
    if not postgres_enabled():
        with mock_data.LOCK:
            product = mock_data.get_product(product_id_or_slug)
            return dict(product) if product else None

    with connect() as conn:
        row = conn.execute(
            f"""
            select {PRODUCT_COLUMNS}
            from public.products
            where id = %s or slug = %s
            order by (id = %s) desc
            limit 1
            """,
            (product_id_or_slug, product_id_or_slug, product_id_or_slug),
        ).fetchone()
    return _normalize_product(row) if row else None


def list_faqs() -> list[dict]:
    if not postgres_enabled():
        return [dict(faq) for faq in mock_data.FAQS]

    with connect() as conn:
        return conn.execute(
            "select id, category, question, answer from public.faqs order by category asc, id asc"
        ).fetchall()


# ---------------------------------------------------------------------------
# Đơn hàng
# ---------------------------------------------------------------------------


def _normalize_order(row: dict, items: list[dict]) -> dict:
    created_at = row.get("created_at")
    if isinstance(created_at, datetime):
        created_at = created_at.isoformat()
    user_id = row.get("user_id")
    return {
        "id": row["id"],
        "user_id": str(user_id) if user_id else None,
        "is_sample": bool(row.get("is_sample")),
        "expires_at": row.get("expires_at"),
        "customer_name": row["customer_name"],
        "phone": row["phone"],
        "address": row["address"],
        "status": row["status"],
        "total_amount": row["total_amount"],
        "items": [dict(item) for item in items],
        "created_at": created_at or datetime.now(UTC).isoformat(),
    }


def _visible_to(order: dict, user_id: str) -> dict | None:
    """Đơn của chính tài khoản: đầy đủ. Đơn mẫu: bỏ tên, số điện thoại, địa chỉ.
    Đơn khác (của tài khoản khác, hoặc đơn cũ không gắn tài khoản): None, như thể không có."""
    if order.get("user_id") == user_id:
        return order
    if order.get("is_sample"):
        return {key: value for key, value in order.items() if key not in PII_FIELDS}
    return None


def _is_overdue(order: dict) -> bool:
    expires_at = order.get("expires_at")
    return order["status"] == NEW_ORDER_STATUS and expires_at is not None and expires_at < datetime.now(UTC)


def _get_order_items(conn: psycopg.Connection, order_id: str) -> list[dict]:
    return conn.execute(
        """
        select
          oi.product_id,
          coalesce(p.name, oi.product_id) as product_name,
          oi.quantity,
          oi.price
        from public.order_items oi
        left join public.products p on p.id = oi.product_id
        where oi.order_id = %s
        order by oi.id asc
        """,
        (order_id,),
    ).fetchall()


def _get_order(order_id: str) -> dict | None:
    order_id = order_id.strip()
    if not postgres_enabled():
        with mock_data.LOCK:
            order = mock_data.get_order(order_id)
            return _normalize_order(order, order["items"]) if order else None

    with connect() as conn:
        order = conn.execute(
            f"select {ORDER_COLUMNS} from public.orders where id = upper(%s)",
            (order_id,),
        ).fetchone()
        if not order:
            return None
        return _normalize_order(order, _get_order_items(conn, order["id"]))


def get_order_for_user(order_id: str, user_id: str) -> dict | None:
    order = _get_order(order_id)
    if order and _is_overdue(order):
        # Đơn đã quá hạn giữ hàng nhưng chưa được dọn: hủy và trả kho ngay để không hiện "Chờ xác nhận".
        expire_orders()
        order = _get_order(order_id)
    return _visible_to(order, user_id) if order else None


def list_orders_for_user(user_id: str, limit: int = MAX_ORDERS_PER_LIST) -> list[dict]:
    orders = _list_orders_for_user(user_id, limit)
    if any(_is_overdue(order) for order in orders):
        expire_orders()
        orders = _list_orders_for_user(user_id, limit)
    return orders


def _list_orders_for_user(user_id: str, limit: int) -> list[dict]:
    if not postgres_enabled():
        with mock_data.LOCK:
            own = [order for order in mock_data.ORDERS if order.get("user_id") == user_id]
            own = sorted(own, key=lambda order: order["created_at"], reverse=True)[:limit]
            return [_normalize_order(order, order["items"]) for order in own]

    with connect() as conn:
        rows = conn.execute(
            f"""
            select {ORDER_COLUMNS} from public.orders
            where user_id = %s
            order by created_at desc, id desc
            limit %s
            """,
            (user_id, limit),
        ).fetchall()
        return [_normalize_order(row, _get_order_items(conn, row["id"])) for row in rows]


def _hold_until() -> datetime | None:
    hours = get_settings().order_hold_hours
    return datetime.now(UTC) + timedelta(hours=hours) if hours > 0 else None


def _maybe_expire_orders() -> None:
    global _last_expire_check
    now = time.monotonic()
    if now - _last_expire_check < _EXPIRE_INTERVAL_SECONDS:
        return
    _last_expire_check = now
    try:
        expire_orders()
    except Exception:  # noqa: BLE001 - không để việc dọn đơn làm hỏng request đọc
        logger.exception("Expiring stale orders failed")


def expire_orders() -> int:
    """Hủy đơn 'Chờ xác nhận' quá hạn giữ hàng và trả tồn kho. Trả về số đơn đã hủy."""
    if not postgres_enabled():
        now = datetime.now(UTC)
        expired = 0
        with mock_data.LOCK:
            for order in mock_data.ORDERS:
                expires_at = order.get("expires_at")
                if order["status"] == NEW_ORDER_STATUS and expires_at and expires_at < now:
                    order["status"] = CANCELLED_STATUS
                    for item in order["items"]:
                        product = mock_data.get_product(item["product_id"])
                        if product:
                            product["stock"] += item["quantity"]
                            product["sold_count"] = max(0, product["sold_count"] - item["quantity"])
                    expired += 1
        return expired

    with connect() as conn, conn.transaction():
        row = conn.execute(
            """
            with expired as (
              update public.orders
              set status = %(cancelled)s
              where status = %(pending)s and expires_at is not null and expires_at < now()
              returning id
            ),
            released as (
              select oi.product_id, sum(oi.quantity)::integer as quantity
              from public.order_items oi
              join expired e on e.id = oi.order_id
              group by oi.product_id
            ),
            restocked as (
              update public.products p
              set stock = p.stock + r.quantity,
                  sold_count = greatest(p.sold_count - r.quantity, 0),
                  updated_at = now()
              from released r
              where p.id = r.product_id
              returning p.id
            )
            select (select count(*) from expired) as expired, (select count(*) from restocked) as restocked
            """,
            {"cancelled": CANCELLED_STATUS, "pending": NEW_ORDER_STATUS},
        ).fetchone()
    if row["expired"]:
        logger.info("Expired %s pending orders", row["expired"])
    return row["expired"]


def _existing_idempotent_order(conn: psycopg.Connection, user_id: str, key: str) -> dict | None:
    row = conn.execute(
        f"select {ORDER_COLUMNS} from public.orders where user_id = %s and idempotency_key = %s",
        (user_id, key),
    ).fetchone()
    return _normalize_order(row, _get_order_items(conn, row["id"])) if row else None


def _check_same_request(order: dict, payload: CreateOrderRequest) -> dict:
    same = (
        order["phone"] == payload.phone
        and order["customer_name"] == payload.customer_name
        and order["address"] == payload.address
        and {item["product_id"]: item["quantity"] for item in order["items"]} == payload.merged_quantities()
    )
    if not same:
        raise IdempotencyConflictError(
            f"Đơn {order['id']} đã được tạo từ lần gửi trước. Bạn kiểm tra lại đơn đó trước khi đặt thêm nhé."
        )
    return order


def find_idempotent_order(user_id: str, idempotency_key: str, payload: CreateOrderRequest) -> dict | None:
    """Đơn đã tạo trước đó với cùng Idempotency-Key (gửi lại sau lỗi mạng), hoặc None."""
    if not postgres_enabled():
        with mock_data.LOCK:
            existing = next(
                (
                    order
                    for order in mock_data.ORDERS
                    if order.get("user_id") == user_id and order.get("idempotency_key") == idempotency_key
                ),
                None,
            )
            existing = _normalize_order(existing, existing["items"]) if existing else None
    else:
        with connect() as conn:
            existing = _existing_idempotent_order(conn, user_id, idempotency_key)
    return _check_same_request(existing, payload) if existing else None


def _pending_limit_message(limit: int) -> str:
    return f"Bạn đang có {limit} đơn chờ xác nhận. Đợi shop xác nhận hoặc đơn hết hạn giữ hàng rồi đặt tiếp nhé."


def create_order(payload: CreateOrderRequest, user_id: str, idempotency_key: str | None = None) -> tuple[dict, bool]:
    """Tạo đơn cho tài khoản. Trả về (đơn, True nếu vừa tạo / False nếu là đơn đã tạo trước đó
    với cùng Idempotency-Key)."""
    _maybe_expire_orders()
    if not postgres_enabled():
        return _create_mock_order(payload, user_id, idempotency_key)
    return _create_postgres_order(payload, user_id, idempotency_key)


def _create_postgres_order(payload: CreateOrderRequest, user_id: str, idempotency_key: str | None) -> tuple[dict, bool]:
    settings = get_settings()
    with connect() as conn, conn.transaction():
        # Khóa theo tài khoản: các lần đặt cùng lúc của một tài khoản chạy lần lượt, nên bấm đặt hai lần
        # với cùng Idempotency-Key luôn nhận lại đơn đầu tiên (kể cả khi đơn đó vừa lấy hết hàng),
        # và giới hạn số đơn chờ xác nhận không bị vượt khi gửi song song.
        conn.execute("select pg_advisory_xact_lock(hashtextextended('order:' || %s, 0))", (user_id,))
        if idempotency_key:
            existing = _existing_idempotent_order(conn, user_id, idempotency_key)
            if existing:
                return _check_same_request(existing, payload), False

        limit = settings.order_max_pending_per_user
        if limit > 0:
            pending = conn.execute(
                """
                select count(*) as n from public.orders
                where user_id = %s and status = %s and (expires_at is null or expires_at > now())
                """,
                (user_id, NEW_ORDER_STATUS),
            ).fetchone()["n"]
            if pending >= limit:
                raise TooManyPendingOrdersError(_pending_limit_message(limit))

        order_items = []
        # Sắp theo mã để hai đơn cùng lúc luôn khóa các dòng sản phẩm theo cùng thứ tự (tránh deadlock).
        for product_id, quantity in sorted(payload.merged_quantities().items()):
            # Trừ tồn kho nguyên tử: chỉ thành công khi còn đủ hàng.
            row = conn.execute(
                """
                update public.products
                set stock = stock - %(quantity)s,
                    sold_count = sold_count + %(quantity)s,
                    updated_at = now()
                where id = %(id)s and stock >= %(quantity)s
                returning id, name, price
                """,
                {"id": product_id, "quantity": quantity},
            ).fetchone()
            if row is None:
                existing = conn.execute(
                    "select name, stock from public.products where id = %s", (product_id,)
                ).fetchone()
                if existing is None:
                    raise ProductNotFoundError(f"Không tìm thấy sản phẩm {product_id}")
                raise OutOfStockError(f"Sản phẩm {existing['name']} chỉ còn {existing['stock']} sản phẩm")
            order_items.append(
                {"product_id": row["id"], "product_name": row["name"], "quantity": quantity, "price": row["price"]}
            )

        total_amount = sum(item["price"] * item["quantity"] for item in order_items)
        order = conn.execute(
            f"""
            insert into public.orders
              (id, user_id, customer_name, phone, address, status, total_amount, idempotency_key, expires_at)
            values ('OD' || nextval('public.order_number_seq'), %s, %s, %s, %s, %s, %s, %s, %s)
            returning {ORDER_COLUMNS}
            """,
            (
                user_id,
                payload.customer_name,
                payload.phone,
                payload.address,
                NEW_ORDER_STATUS,
                total_amount,
                idempotency_key,
                _hold_until(),
            ),
        ).fetchone()
        with conn.cursor() as cur:
            cur.executemany(
                "insert into public.order_items (order_id, product_id, quantity, price) values (%s, %s, %s, %s)",
                [(order["id"], item["product_id"], item["quantity"], item["price"]) for item in order_items],
            )
        return _normalize_order(order, order_items), True


def _create_mock_order(payload: CreateOrderRequest, user_id: str, idempotency_key: str | None) -> tuple[dict, bool]:
    quantities = payload.merged_quantities()
    with mock_data.LOCK:
        if idempotency_key:
            existing = next(
                (
                    order
                    for order in mock_data.ORDERS
                    if order.get("user_id") == user_id and order.get("idempotency_key") == idempotency_key
                ),
                None,
            )
            if existing:
                return _check_same_request(_normalize_order(existing, existing["items"]), payload), False

        limit = get_settings().order_max_pending_per_user
        if limit > 0:
            pending = [
                order
                for order in mock_data.ORDERS
                if order.get("user_id") == user_id and order["status"] == NEW_ORDER_STATUS and not _is_overdue(order)
            ]
            if len(pending) >= limit:
                raise TooManyPendingOrdersError(_pending_limit_message(limit))

        products = []
        for product_id, quantity in sorted(quantities.items()):
            product = mock_data.get_product(product_id)
            if product is None or product["id"] != product_id:
                raise ProductNotFoundError(f"Không tìm thấy sản phẩm {product_id}")
            if quantity > product["stock"]:
                raise OutOfStockError(f"Sản phẩm {product['name']} chỉ còn {product['stock']} sản phẩm")
            products.append((product, quantity))

        order_items = []
        for product, quantity in products:
            product["stock"] -= quantity
            product["sold_count"] += quantity
            order_items.append(
                {
                    "product_id": product["id"],
                    "product_name": product["name"],
                    "quantity": quantity,
                    "price": product["price"],
                }
            )

        numbers = [int(order["id"][2:]) for order in mock_data.ORDERS if order["id"][2:].isdigit()]
        order = {
            "id": f"OD{max(numbers, default=1000) + 1}",
            "user_id": user_id,
            "is_sample": False,
            "customer_name": payload.customer_name,
            "phone": payload.phone,
            "address": payload.address,
            "status": NEW_ORDER_STATUS,
            "total_amount": sum(item["price"] * item["quantity"] for item in order_items),
            "items": order_items,
            "created_at": datetime.now(UTC).isoformat(),
            "idempotency_key": idempotency_key,
            "expires_at": _hold_until(),
        }
        mock_data.ORDERS.append(order)
        return _normalize_order(order, order_items), True
