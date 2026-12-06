"""秤には「安定」の印が無い。同じ値が STABLE_SECONDS 続いたら安定とみなす（方案 v1 §4.3）。"""
from __future__ import annotations

from decimal import Decimal

STABLE_SECONDS = 1.0


class StabilityTracker:
    def __init__(self, stable_seconds: float = STABLE_SECONDS) -> None:
        self.stable_seconds = stable_seconds
        self.value: Decimal | None = None
        self._since: float | None = None

    def update(self, value: Decimal, now: float) -> bool:
        """帧を 1 つ受け取るたびに呼ぶ。いま安定かを返す"""
        if self.value is None or value != self.value:
            self.value = value
            self._since = now
        return self.stable(now)

    def reset(self) -> None:
        self.value = None
        self._since = None

    def stable(self, now: float) -> bool:
        return self._since is not None and now - self._since >= self.stable_seconds
