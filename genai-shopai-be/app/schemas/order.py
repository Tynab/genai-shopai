import re
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from app.config import get_settings

PHONE_PATTERN = re.compile(r"^0[1-9]\d{8,9}$")

CleanStr = Annotated[str, StringConstraints(strip_whitespace=True)]


def normalize_phone(value: str) -> str:
    """Bỏ khoảng trắng, dấu chấm, gạch; đổi +84/84 thành 0. Ví dụ "+84 901.234.567" -> "0901234567"."""
    compact = re.sub(r"[\s.\-()]", "", value)
    if compact.startswith("+84"):
        compact = "0" + compact[3:]
    elif compact.startswith("84") and len(compact) in (11, 12):
        compact = "0" + compact[2:]
    return compact


def _validate_phone(value: str) -> str:
    phone = normalize_phone(value)
    if not PHONE_PATTERN.fullmatch(phone):
        raise ValueError("Số điện thoại không hợp lệ (ví dụ 0901234567)")
    return phone


class CartItemInput(BaseModel):
    product_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    quantity: int = Field(ge=1, le=99)


class CreateOrderRequest(BaseModel):
    customer_name: Annotated[CleanStr, StringConstraints(min_length=2, max_length=100)]
    phone: Annotated[CleanStr, StringConstraints(max_length=20)]
    address: Annotated[CleanStr, StringConstraints(min_length=8, max_length=300)]
    items: list[CartItemInput] = Field(min_length=1, max_length=50)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        return _validate_phone(value)

    @model_validator(mode="after")
    def validate_quantities(self) -> "CreateOrderRequest":
        settings = get_settings()
        merged: dict[str, int] = {}
        for item in self.items:
            merged[item.product_id] = merged.get(item.product_id, 0) + item.quantity
        per_product = settings.order_max_quantity_per_product
        for product_id, quantity in merged.items():
            if quantity > per_product:
                raise ValueError(f"Mỗi đơn chỉ mua tối đa {per_product} sản phẩm {product_id}")
        if sum(merged.values()) > settings.order_max_total_quantity:
            raise ValueError(f"Mỗi đơn tối đa {settings.order_max_total_quantity} sản phẩm")
        return self

    def merged_quantities(self) -> dict[str, int]:
        merged: dict[str, int] = {}
        for item in self.items:
            merged[item.product_id] = merged.get(item.product_id, 0) + item.quantity
        return merged


class OrderItem(BaseModel):
    product_id: str
    product_name: str
    quantity: int
    price: int


class OrderSummary(BaseModel):
    """Trạng thái và sản phẩm của đơn, không có tên, số điện thoại hay địa chỉ (dùng cho đơn mẫu)."""

    id: str
    status: str
    total_amount: int
    items: list[OrderItem]
    created_at: str


class Order(OrderSummary):
    """Đơn đầy đủ, chỉ trả cho chính tài khoản đã đặt."""

    customer_name: str
    phone: str
    address: str


class OrderListResponse(BaseModel):
    orders: list[Order]
