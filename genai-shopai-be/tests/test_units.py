import pytest

from app import db
from app.schemas.order import normalize_phone
from app.services import chat_service
from app.text import fold, matches_search, tokens


def test_fold_and_tokens():
    assert fold("Đồng hồ THÔNG MINH") == "dong ho thong minh"
    assert tokens("Tai nghe dưới 500K!") == ["tai", "nghe", "duoi", "500k"]


def test_matches_search_uses_word_prefixes():
    product = {"name": "Áo thun CottonFlex basic", "tags": ["ao thun"], "category": "Thời trang"}
    assert matches_search(product, "áo")
    assert matches_search(product, "thoi trang")
    assert not matches_search(product, "hun")  # không khớp giữa từ


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("tai nghe dưới 500k", (None, 500_000)),
        ("tầm 1tr", (None, 1_000_000)),
        ("khoảng 1,5 triệu", (None, 1_500_000)),
        ("1tr5", (None, 1_500_000)),
        ("dưới 300.000đ", (None, 300_000)),
        ("ngân sách 250000 vnd", (None, 250_000)),
        ("giá 250000", (None, 250_000)),
        ("tai nghe trên 500k", (500_000, None)),
        ("từ 200k đến 500k", (200_000, 500_000)),
        ("500k - 200k", (200_000, 500_000)),
        ("kiểm tra đơn OD1001", None),
        ("gọi 0901234567", None),
        ("đơn hàng 12345", None),
        ("pin dự phòng 10000 mAh", None),
        ("ổ cứng 512 GB", None),
        ("xin chào", None),
    ],
)
def test_find_price_range(message, expected):
    assert chat_service.find_price_range(message) == expected


def test_product_keywords_skip_colors_and_stopwords():
    assert chat_service.product_keywords("Cái màu đen còn hàng không?") == []
    assert chat_service.product_keywords("cai mau den con hang khong") == []
    assert chat_service.product_keywords("đèn bàn học") == ["den", "hoc"]
    assert chat_service.product_keywords("bàn phím từ 500k đến 1tr") == ["phim"]


def test_phone_normalization():
    assert normalize_phone("+84 901.234-567") == "0901234567"
    assert normalize_phone("84901234567") == "0901234567"
    assert normalize_phone("0901234567") == "0901234567"


def test_pool_disables_server_side_prepared_statements(mock_only, monkeypatch):
    """Bắt buộc khi đi qua Supabase pooler / PgBouncer chế độ transaction."""
    captured = {}

    class FakePool:
        check_connection = None

        def __init__(self, conninfo, **kwargs):
            captured.update(kwargs)

        def close(self):
            pass

    monkeypatch.setenv("DB_HOST", "db.example")
    monkeypatch.setenv("DB_USER", "u")
    monkeypatch.setenv("DB_DATABASE", "d")
    db.get_settings.cache_clear()
    monkeypatch.setattr(db, "ConnectionPool", FakePool)
    db.close_pool()
    db._get_pool()
    assert captured["kwargs"]["prepare_threshold"] is None
    db.close_pool()


@pytest.mark.parametrize(
    ("env", "value"),
    [("LLM_PROVIDER", "anthropic"), ("APP_ENV", "staging"), ("ORDER_HOLD_HOURS", "mot ngay")],
)
def test_invalid_settings_fail_fast(mock_only, monkeypatch, env, value):
    from app.config import get_settings

    monkeypatch.setenv(env, value)
    get_settings.cache_clear()
    with pytest.raises(ValueError):
        get_settings()
    monkeypatch.setenv(env, "")
    get_settings.cache_clear()
