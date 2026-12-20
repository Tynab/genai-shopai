from concurrent.futures import ThreadPoolExecutor

import pytest

from app.services import data_service
from tests.conftest import auth_headers, expire_order_now, order_payload, set_env, set_stock

PII_FIELDS = {"customer_name", "phone", "address"}


def product(client, product_id: str) -> dict:
    return client.get(f"/api/products/{product_id}").json()


def test_create_order_needs_login(client):
    response = client.post("/api/orders", json=order_payload())
    assert response.status_code == 401
    assert product(client, "p001")["stock"] == 86


def test_create_order_decrements_stock_and_increments_sold(client, headers):
    before = product(client, "p001")
    response = client.post(
        "/api/orders", json=order_payload(items=[{"product_id": "p001", "quantity": 2}]), headers=headers
    )
    assert response.status_code == 201
    order = response.json()
    assert order["id"] == "OD1004"
    assert order["status"] == "Chờ xác nhận"
    assert order["total_amount"] == before["price"] * 2
    assert order["items"] == [
        {"product_id": "p001", "product_name": before["name"], "quantity": 2, "price": before["price"]}
    ]
    assert "user_id" not in order

    after = product(client, "p001")
    assert after["stock"] == before["stock"] - 2
    assert after["sold_count"] == before["sold_count"] + 2

    assert client.post("/api/orders", json=order_payload(), headers=headers).json()["id"] == "OD1005"


def test_duplicate_items_are_merged(client, headers):
    response = client.post(
        "/api/orders",
        json=order_payload(items=[{"product_id": "p003", "quantity": 1}, {"product_id": "p003", "quantity": 2}]),
        headers=headers,
    )
    assert response.status_code == 201
    assert [(item["product_id"], item["quantity"]) for item in response.json()["items"]] == [("p003", 3)]


def test_quantity_caps_apply_after_merging(client, headers):
    split = order_payload(items=[{"product_id": "p003", "quantity": 6}, {"product_id": "p003", "quantity": 5}])
    response = client.post("/api/orders", json=split, headers=headers)
    assert response.status_code == 422
    assert "tối đa 10 sản phẩm p003" in response.json()["detail"]

    many = order_payload(items=[{"product_id": f"p00{i}", "quantity": 10} for i in range(1, 5)])
    response = client.post("/api/orders", json=many, headers=headers)
    assert response.status_code == 422
    assert "tối đa 30 sản phẩm" in response.json()["detail"]
    assert product(client, "p001")["stock"] == 86


def test_out_of_stock_rolls_back_whole_order(client, backend, headers):
    set_stock(backend, "p004", 2)
    p001_before = product(client, "p001")["stock"]
    response = client.post(
        "/api/orders",
        json=order_payload(items=[{"product_id": "p001", "quantity": 1}, {"product_id": "p004", "quantity": 3}]),
        headers=headers,
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "Sản phẩm Đồng hồ thông minh FitNow Lite chỉ còn 2 sản phẩm"
    assert product(client, "p001")["stock"] == p001_before


def test_unknown_product_is_404(client, headers):
    for product_id in ("p999", "tai-nghe-bluetooth-airbeat-s3"):
        response = client.post(
            "/api/orders", json=order_payload(items=[{"product_id": product_id, "quantity": 1}]), headers=headers
        )
        assert response.status_code == 404
        assert response.json()["detail"] == f"Không tìm thấy sản phẩm {product_id}"


@pytest.mark.parametrize(
    "overrides",
    [
        {"items": []},
        {"phone": "12345"},
        {"phone": "+840901234567"},
        {"customer_name": " "},
        {"address": "ngắn"},
        {"items": [{"product_id": "p001", "quantity": 0}]},
        {"items": [{"product_id": "p001", "quantity": 100}]},
    ],
)
def test_invalid_order_is_422(client, headers, overrides):
    response = client.post("/api/orders", json=order_payload(**overrides), headers=headers)
    assert response.status_code == 422
    assert response.json()["errors"]


def test_phone_is_normalized(client, headers):
    response = client.post("/api/orders", json=order_payload(phone="+84 909.009.009"), headers=headers)
    assert response.status_code == 201
    assert response.json()["phone"] == "0909009009"


def test_owner_sees_full_order_others_get_404(client):
    owner = auth_headers(client)
    stranger = auth_headers(client)
    order_id = client.post("/api/orders", json=order_payload(), headers=owner).json()["id"]

    mine = client.get(f"/api/orders/{order_id.lower()}", headers=owner)
    assert mine.status_code == 200
    assert mine.json()["phone"] == "0909009009"

    theirs = client.get(f"/api/orders/{order_id}", headers=stranger)
    assert theirs.status_code == 404
    assert theirs.json() == client.get("/api/orders/OD9999", headers=stranger).json()

    assert [o["id"] for o in client.get("/api/orders", headers=owner).json()["orders"]] == [order_id]
    assert client.get("/api/orders", headers=stranger).json() == {"orders": []}


def test_sample_orders_show_status_but_no_personal_data(client, headers):
    response = client.get("/api/orders/OD1001", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "Đang giao"
    assert PII_FIELDS.isdisjoint(body)
    assert "0901001001" not in response.text


def test_idempotency_key_returns_same_order(client, headers):
    key = {"Idempotency-Key": "checkout-0001", **headers}
    first = client.post("/api/orders", json=order_payload(), headers=key)
    again = client.post("/api/orders", json=order_payload(), headers=key)
    assert first.status_code == 201
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert product(client, "p001")["stock"] == 85

    different = client.post("/api/orders", json=order_payload(phone="0911111111"), headers=key)
    assert different.status_code == 409

    # Mã chống gửi trùng tính riêng cho từng tài khoản.
    other = {"Idempotency-Key": "checkout-0001", **auth_headers(client)}
    assert client.post("/api/orders", json=order_payload(), headers=other).status_code == 201


def test_concurrent_orders_never_oversell(client, backend, headers):
    set_stock(backend, "p004", 5)

    def buy(_):
        return client.post(
            "/api/orders", json=order_payload(items=[{"product_id": "p004", "quantity": 2}]), headers=headers
        ).status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        codes = sorted(pool.map(buy, range(6)))
    assert codes.count(201) == 2
    assert codes.count(409) == 4
    assert product(client, "p004")["stock"] == 1
    ids = [o["id"] for o in client.get("/api/orders", headers=headers).json()["orders"]]
    assert len(ids) == len(set(ids)) == 2


def test_expired_orders_release_stock(client, backend, headers):
    order = client.post(
        "/api/orders", json=order_payload(items=[{"product_id": "p002", "quantity": 3}]), headers=headers
    ).json()
    assert product(client, "p002")["stock"] == 39
    expire_order_now(backend, order["id"])
    assert data_service.expire_orders() == 1
    assert product(client, "p002")["stock"] == 42
    assert client.get(f"/api/orders/{order['id']}", headers=headers).json()["status"] == "Đã hủy"
    # Đơn mẫu không có hạn giữ hàng nên không bị hủy.
    assert client.get("/api/orders/OD1002", headers=headers).json()["status"] == "Chờ xác nhận"


def test_orders_are_rate_limited_per_account(client, monkeypatch):
    set_env(monkeypatch, "ORDER_RATE_LIMIT_PER_HOUR", 2)
    headers = auth_headers(client)
    codes = [client.post("/api/orders", json=order_payload(), headers=headers).status_code for _ in range(3)]
    assert codes == [201, 201, 429]
