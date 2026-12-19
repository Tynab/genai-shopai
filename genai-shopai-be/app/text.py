"""Chuẩn hóa tiếng Việt để tìm kiếm không phân biệt dấu."""

from __future__ import annotations

import re
import unicodedata

_WORD = re.compile(r"[0-9a-z]+")


def fold(text: str) -> str:
    """Chữ thường, bỏ dấu, đ -> d. Ví dụ "Tai nghe dưới 500K" -> "tai nghe duoi 500k"."""
    lowered = text.lower().replace("đ", "d")
    decomposed = unicodedata.normalize("NFD", lowered)
    return "".join(char for char in decomposed if unicodedata.category(char) != "Mn")


def tokens(text: str) -> list[str]:
    return _WORD.findall(fold(text))


def product_haystack(product: dict, *, include_description: bool = True) -> str:
    parts = [
        product.get("id", ""),
        product.get("name", ""),
        product.get("slug", "").replace("-", " "),
        product.get("category", ""),
        " ".join(product.get("tags", [])),
    ]
    if include_description:
        parts.append(product.get("description", ""))
    return " ".join(tokens(" ".join(parts)))


def matches_search(product: dict, search: str) -> bool:
    """Mọi từ khóa đều phải xuất hiện (đầu từ) trong tên, mô tả, danh mục hoặc tag."""
    words = tokens(search)
    if not words:
        return True
    haystack = f" {product_haystack(product)}"
    return all(f" {word}" in haystack for word in words)
