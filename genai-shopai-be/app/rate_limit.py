"""Giới hạn số request theo khóa (IP, số điện thoại...) trong cửa sổ trượt, lưu trong bộ nhớ tiến trình.

Mỗi tiến trình có bộ đếm riêng: chạy nhiều worker/replica thì giới hạn thực tế nhân lên theo số tiến trình.
Môi trường thật nên giới hạn thêm ở reverse proxy.
"""

from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException, Request


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float = 60.0, max_keys: int = 10_000) -> None:
        self.limit = limit
        self.window = window_seconds
        self.max_keys = max_keys
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        if self.limit <= 0:
            return True
        now = time.monotonic()
        with self._lock:
            hits = self._hits.get(key)
            if hits is None:
                if len(self._hits) >= self.max_keys:
                    self._prune(now)
                hits = self._hits[key] = deque()
            while hits and now - hits[0] >= self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True

    def is_limited(self, key: str) -> bool:
        """Đã chạm giới hạn chưa, không tính thêm lượt (dùng khi chỉ đếm lần thất bại)."""
        if self.limit <= 0:
            return False
        now = time.monotonic()
        with self._lock:
            hits = self._hits.get(key)
            if not hits:
                return False
            while hits and now - hits[0] >= self.window:
                hits.popleft()
            return len(hits) >= self.limit

    def record(self, key: str) -> None:
        """Tính một lượt mà không kiểm tra giới hạn."""
        if self.limit <= 0:
            return
        now = time.monotonic()
        with self._lock:
            hits = self._hits.get(key)
            if hits is None:
                if len(self._hits) >= self.max_keys:
                    self._prune(now)
                hits = self._hits[key] = deque()
            hits.append(now)

    def ensure_not_limited(self, key: str, message: str) -> None:
        """Ném 429 kèm Retry-After nếu đã chạm giới hạn; không tính thêm lượt."""
        if self.is_limited(key):
            raise HTTPException(status_code=429, detail=message, headers={"Retry-After": str(self.retry_after(key))})

    def retry_after(self, key: str) -> int:
        with self._lock:
            hits = self._hits.get(key)
            if not hits:
                return 1
            return max(1, int(self.window - (time.monotonic() - hits[0])) + 1)

    def check(self, key: str, message: str) -> None:
        """Ném 429 kèm Retry-After nếu vượt giới hạn."""
        if not self.allow(key):
            raise HTTPException(status_code=429, detail=message, headers={"Retry-After": str(self.retry_after(key))})

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _prune(self, now: float) -> None:
        for key in [k for k, v in self._hits.items() if not v or now - v[-1] >= self.window]:
            del self._hits[key]
        if len(self._hits) >= self.max_keys:
            # Vẫn đầy: bỏ các khóa cũ nhất để không phình bộ nhớ.
            for key in list(self._hits)[: len(self._hits) // 2]:
                del self._hits[key]


def client_ip(request: Request) -> str:
    """IP khách theo uvicorn (đã xét X-Forwarded-For nếu proxy nằm trong FORWARDED_ALLOW_IPS)."""
    return request.client.host if request.client else "unknown"
