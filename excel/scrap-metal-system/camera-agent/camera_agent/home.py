"""没车の間は 2・6 号を決めた向き（預置点）へ戻す（大王 2026-11-28 問答卡「没车时 5 分钟自动回（推荐）」）。

社員が手で向きを変えても、来車写真の区（ROI）が 5 分動かなければ預置点へ戻す。
- 「動いた」は来車写真の見張り（yard.Watcher）が副码流の ROI で見たもの。車が来ても・人が通っても・誰かが向きを変えても動く。
- 戻すのは「前に戻してから動きがあった」ときだけ（静かな間に 5 分ごと送り続けない）。起動直後は向きが分からないので 1 回戻す。
- 戻した直後の動き（自分が回したぶん）は数えない。
- 「静か」は**画面が来続けている間だけ**数える（副码流が切れた・ffmpeg が起きない＝見えていないのに静かとみなして回すと、車が居ても回る）。
  10 秒以上画面が途切れたら数え直し、来ていない間は戻さない（Codex 査読 #1901）。
- 戻す直前に 1 台ずつ見直す（2 号を回している間に 6 号に車が来たら 6 号は戻さない）。回している間に来た動きは消さない。
- 乐橙の機は今の向きを回報しない（11-10 実測）ので、「ずれたか」は動きで代わりに判断する。
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Callable

from .nvr import NvrError

log = logging.getLogger("camera_agent.home")

IDLE = 300.0          # 5 分動かなければ戻す
SETTLE = 20.0         # 戻した後これだけの動きは自分が回したぶん
TICK = 15.0
GAP = 10.0            # 画面がこれ以上途切れたら「見えていない」＝静かさを数え直す


class HomeKeeper:
    def __init__(self, ptz, homes: dict[int, int], idle: float = IDLE, settle: float = SETTLE,
                 clock: Callable[[], float] = time.monotonic):
        self.ptz, self.homes, self.idle, self.settle, self.clock = ptz, dict(homes), idle, settle, clock
        self.last_motion = {ch: -1e18 for ch in self.homes}
        self.last_frame: dict[int, float | None] = {ch: None for ch in self.homes}
        self.watch_since: dict[int, float | None] = {ch: None for ch in self.homes}  # 途切れずに見えている起点（起動後は画面が来てから 5 分で 1 回戻す）
        self.dirty = {ch: True for ch in self.homes}           # 前に戻してから動きがあったか
        self.settle_until = {ch: -1e18 for ch in self.homes}
        self.returned = {ch: 0 for ch in self.homes}
        self.failed = {ch: 0 for ch in self.homes}
        self.lock = threading.Lock()
        self.stop = threading.Event()

    def sample(self, channel: int, t: float | None = None, moved: bool = False) -> None:
        """見張りが副码流の 1 枚を読むたびに呼ぶ（糸をまたぐので錠をかける）。moved＝ROI が動いた"""
        if channel not in self.homes:
            return
        t = self.clock() if t is None else t
        with self.lock:
            last = self.last_frame[channel]
            if last is None or t - last > GAP:
                self.watch_since[channel] = t
            self.last_frame[channel] = t
            if moved and t >= self.settle_until[channel]:
                self.last_motion[channel] = t
                self.dirty[channel] = True

    def motion(self, channel: int, t: float | None = None) -> None:
        self.sample(channel, t, moved=True)

    def _due(self, ch: int, now: float) -> bool:
        last, since = self.last_frame[ch], self.watch_since[ch]
        if not self.dirty[ch] or last is None or since is None or now - last > GAP:
            return False
        return now - max(self.last_motion[ch], since) >= self.idle

    def due(self, now: float) -> list[int]:
        with self.lock:
            return [ch for ch in self.homes if self._due(ch, now)]

    def tick(self, now: float | None = None) -> list[int]:
        now = self.clock() if now is None else now
        done = []
        for ch in self.due(now):
            with self.lock:
                # 前の台を回している間に動きが来ていたら、この台は戻さない
                if not self._due(ch, max(now, self.clock())):
                    continue
                stamp = self.last_motion[ch]
            try:
                self.ptz.goto_preset(ch, self.homes[ch])
            except (NvrError, ValueError, OSError) as e:
                self.failed[ch] += 1
                if self.failed[ch] in (1, 10, 100):
                    log.warning("%d 号機を預置点 %d へ戻せません: %s（累計 %d 回）", ch, self.homes[ch],
                                getattr(e, "detail", type(e).__name__), self.failed[ch])
                continue
            with self.lock:
                if self.last_motion[ch] == stamp:     # 回している間に来た動きは消さない
                    self.dirty[ch] = False
                self.settle_until[ch] = max(now, self.clock()) + self.settle
            self.returned[ch] += 1
            done.append(ch)
            log.info("%d 号機: %d 分動きが無いので預置点 %d へ戻しました", ch, int(self.idle // 60), self.homes[ch])
        return done

    def run(self) -> None:
        while not self.stop.wait(TICK):
            try:
                self.tick()
            except Exception:  # noqa: BLE001  糸を終わらせない
                log.exception("預置点へ戻す処理で想定外の失敗（続けます）")

    def start(self) -> threading.Thread:
        t = threading.Thread(target=self.run, daemon=True, name="camera-home")
        t.start()
        return t


def parse_homes(text: str) -> dict[int, int]:
    """`2:1;6:1`（通道:預置点）。空なら {}"""
    out: dict[int, int] = {}
    for part in (p.strip() for p in text.split(";")):
        if not part:
            continue
        ch_s, _, pre_s = part.partition(":")
        if not (ch_s.strip().isdigit() and pre_s.strip().isdigit()):
            raise ValueError(f"{part!r}: 「通道:預置点」の形（例 2:1;6:1）")
        ch, pre = int(ch_s), int(pre_s)
        if not 1 <= ch <= 8 or not 1 <= pre <= 16:
            raise ValueError(f"{part!r}: 通道は 1〜8・預置点は 1〜16")
        if ch in out:
            raise ValueError(f"通道 {ch} を 2 回は書けません")
        out[ch] = pre
    return out
