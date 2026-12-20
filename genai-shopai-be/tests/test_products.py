import pytest


def test_list_products_default_sorted_by_popularity(client):
    response = client.get("/api/products")
    assert response.status_code == 200
    body = response.json()
    sold = [product["sold_count"] for product in body["products"]]
    assert sold == sorted(sold, reverse=True)
    assert body["categories"][0] == "Tất cả"
    assert "Điện tử" in body["categories"]


@pytest.mark.parametrize("search", ["tai nghe", "TAI NGHE", "tai nghe dưới 500k", "Tai nghe duoi 500k", "airbeat"])
def test_search_ignores_case_and_accents(client, search):
    names = [product["name"] for product in client.get("/api/products", params={"search": search}).json()["products"]]
    assert "Tai nghe Bluetooth AirBeat S3" in names


def test_search_with_no_match_is_empty(client):
    assert client.get("/api/products", params={"search": "xe hơi điện"}).json()["products"] == []


def test_filter_by_category_and_price(client):
    body = client.get("/api/products", params={"category": "Điện tử", "max_price": 400000}).json()
    assert body["products"]
    assert all(p["category"] == "Điện tử" and p["price"] <= 400000 for p in body["products"])


@pytest.mark.parametrize(
    ("sort", "key", "reverse"),
    [("price_asc", "price", False), ("price_desc", "price", True), ("rating", "rating", True)],
)
def test_sorting(client, sort, key, reverse):
    values = [p[key] for p in client.get("/api/products", params={"sort": sort}).json()["products"]]
    assert values == sorted(values, reverse=reverse)


def test_get_product_by_id_or_slug(client):
    by_id = client.get("/api/products/p001").json()
    by_slug = client.get("/api/products/tai-nghe-bluetooth-airbeat-s3").json()
    assert by_id == by_slug
    missing = client.get("/api/products/p999")
    assert missing.status_code == 404
    assert missing.json()["detail"] == "Không tìm thấy sản phẩm"


def test_invalid_query_is_422(client):
    assert client.get("/api/products", params={"sort": "random"}).status_code == 422
    assert client.get("/api/products", params={"search": "x" * 101}).status_code == 422


def test_health(client, backend):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["data_source"] == ("postgres" if backend == "postgres" else "mock")
    assert body["ai"] == "fallback"
    assert client.get("/api/live").json() == {"status": "ok"}


def test_cors_allows_bearer_header_from_both_local_origins(client):
    for origin in ("http://localhost:3000", "http://127.0.0.1:3000"):
        response = client.options(
            "/api/conversations/abc",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "DELETE",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
    blocked = client.options(
        "/api/products", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"}
    )
    assert "access-control-allow-origin" not in blocked.headers


def test_security_headers(client):
    response = client.get("/api/products")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-store"
