from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.schemas.product import Product, ProductListResponse, ProductSort
from app.services import data_service

router = APIRouter(prefix="/api/products", tags=["products"])


@router.get("", response_model=ProductListResponse)
def list_products(
    search: Annotated[str | None, Query(max_length=100)] = None,
    category: Annotated[str | None, Query(max_length=100)] = None,
    max_price: Annotated[int | None, Query(ge=0, le=1_000_000_000)] = None,
    sort: ProductSort = ProductSort.POPULAR,
):
    products = data_service.list_products(search, category, max_price, sort)
    return {"products": products, "categories": [data_service.ALL_CATEGORIES, *data_service.get_categories()]}


@router.get("/{product_id_or_slug}", response_model=Product)
def retrieve_product(product_id_or_slug: str):
    product = data_service.get_product(product_id_or_slug)
    if not product:
        raise HTTPException(status_code=404, detail="Không tìm thấy sản phẩm")
    return product
