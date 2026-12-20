from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status

from app.config import get_settings
from app.rate_limit import RateLimiter, client_ip
from app.schemas.order import CreateOrderRequest, Order, OrderListResponse, OrderSummary
from app.services import auth_service, data_service

router = APIRouter(prefix="/api/orders", tags=["orders"])

create_limiter = RateLimiter(get_settings().order_rate_limit_per_hour, window_seconds=3600)

NOT_FOUND = "Không tìm thấy đơn hàng"
IdempotencyKey = Annotated[
    str | None,
    Header(
        alias="Idempotency-Key",
        min_length=8,
        max_length=100,
        description="Mã ngẫu nhiên cho mỗi lần đặt; gửi lại cùng mã sẽ nhận lại đơn cũ thay vì tạo đơn mới",
    ),
]
CurrentUser = Annotated[dict, Depends(auth_service.require_user)]


@router.get("", response_model=OrderListResponse)
def list_my_orders(user: CurrentUser):
    """Các đơn gần nhất của tài khoản đang đăng nhập."""
    return {"orders": data_service.list_orders_for_user(user["id"])}


@router.get("/{order_id}", response_model=Order | OrderSummary)
def retrieve_order(order_id: str, user: CurrentUser):
    """Đơn của chính tài khoản: đầy đủ. Đơn mẫu: chỉ trạng thái và sản phẩm. Đơn của người khác: 404."""
    order = data_service.get_order_for_user(order_id, user["id"])
    if not order:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return order


@router.post("", response_model=Order, status_code=status.HTTP_201_CREATED)
def create_order(
    payload: CreateOrderRequest,
    request: Request,
    response: Response,
    user: CurrentUser,
    idempotency_key: IdempotencyKey = None,
):
    try:
        # Gửi lại cùng Idempotency-Key (sau lỗi mạng) nhận lại đơn cũ, không tính vào giới hạn số đơn.
        if idempotency_key:
            existing = data_service.find_idempotent_order(user["id"], idempotency_key, payload)
            if existing:
                response.status_code = status.HTTP_200_OK
                return existing

        message = "Bạn đặt hàng hơi nhiều trong thời gian ngắn, thử lại sau nhé."
        keys = (f"user:{user['id']}", f"ip:{client_ip(request)}")
        for key in keys:
            create_limiter.ensure_not_limited(key, message)
        order, created = data_service.create_order(payload, user["id"], idempotency_key)
    except data_service.ProductNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except data_service.OrderError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if created:
        # Chỉ đơn tạo thành công mới tính vào giới hạn; đơn lỗi (hết hàng...) không làm mất lượt.
        for key in keys:
            create_limiter.record(key)
    else:
        response.status_code = status.HTTP_200_OK
    return order
