"""模擬秤（方案 v1 §5 第 3 步「真秤なしで本地で測る」）。

pty を 1 本作り、相手側（スレーブ）の路径を出す。そこへ耀華と同じ形の帧（``wn000.000kg``・10 帧/秒）を流す。
エージェントは SCALE_<秤>_PORT にその路径を指せば、本物のシリアルと同じ道で読む。

帧の形（--format）:
  yaohua   耀華と同じ ``wn000.000kg``（安定の印なし・既定）
  flagged  安定の印つきの仮の形 ``ST,+000128.4kg``（FORMAT=pattern の道を試すため）
  nu01a    大秤 NU-01A の実機の形 ``STX 01SN+01560 ETX BCC CR LF``

場面（--scenario）:
  cycle  0kg → 揺れながら載る → 数秒止まる → 下ろす、を繰り返す（既定）
  fixed  --value の値で止まったまま
受け取った字が --tare-cmd なら今の値を風袋に、--zero-cmd なら零点にする（命令の往復を試すため）。
"""
from __future__ import annotations

import argparse
import os
import pty
import random
import select
import sys
import time
import tty
from decimal import Decimal

from .frames import nu01a_bcc


def frame(value: Decimal) -> bytes:
    """耀華の形（安定の印なし）"""
    sign = "-" if value < 0 else ""
    return f"wn{sign}{abs(value):07.3f}kg\r\n".encode("ascii")


# 安定の印を持つ秤の「仮の」形。エージェントの FORMAT=pattern の道を試すためだけのもの。
# エージェント側の設定は
#   SCALE_TRUCK_FORMAT=pattern
#   SCALE_TRUCK_FRAME_REGEX=(?P<stable>ST|US),(?P<sign>[+-])(?P<value>\d+\.\d)kg
#   SCALE_TRUCK_STABLE_TOKEN=ST
FLAGGED_REGEX = r"(?P<stable>ST|US),(?P<sign>[+-])(?P<value>\d+\.\d)kg"


def frame_flagged(value: Decimal, stable: bool) -> bytes:
    sign = "-" if value < 0 else "+"
    return f"{'ST' if stable else 'US'},{sign}{abs(value):08.1f}kg\r\n".encode("ascii")


def frame_nu01a(value: Decimal, stable: bool) -> bytes:
    """NU-01A の実機の形。零付近の境目は録りで 70〜350 の間（未確定）なので 100 を仮に置く"""
    weight = int(value)
    code = ("S" if stable else "M") + ("Z" if abs(weight) < 100 else "N")
    body = f"01{code}{'-' if weight < 0 else '+'}{abs(weight):05d}".encode("ascii")
    return b"\x02" + body + b"\x03" + bytes([nu01a_bcc(body)]) + b"\r\n"


class Scale:
    def __init__(self, scenario: str, fixed: Decimal, seed: int | None, t0: float | None = None) -> None:
        """``t0`` は場面の起点（``now`` と同じ時計の値）。省けば今 —— 試験は必ず渡す（壁の時計に頼らない）"""
        self.scenario = scenario
        self.fixed = fixed
        self.rng = random.Random(seed)
        self.tare = Decimal(0)
        self.zero = Decimal(0)
        self._t0 = time.monotonic() if t0 is None else t0
        self._target = Decimal(0)
        self._phase_end = 0.0
        self._phase = "empty"

    def gross(self, now: float) -> Decimal:
        if self.scenario == "fixed":
            return self.fixed
        t = now - self._t0
        # 場面は起点からの時計どおりに進める（呼ばれた時刻から数え直さない —— 呼ぶ間隔で長さが変わらないように）
        while t >= self._phase_end:
            self._advance()
        if self._phase == "empty":
            return Decimal(0)
        if self._phase == "loading":
            wobble = Decimal(self.rng.randint(-30, 30)) / 10
            return max(Decimal(0), self._target + wobble)
        return self._target  # settled

    def stable(self, now: float) -> bool:
        """秤が自分で出す安定の印（flagged の形だけが使う）"""
        if self.scenario == "fixed":
            return True
        self.gross(now)  # 場面を進める
        return self._phase != "loading"

    def _advance(self) -> None:
        order = {"empty": ("loading", 1.5), "loading": ("settled", 4.0), "settled": ("empty", 3.0)}
        self._phase, dur = order[self._phase]
        if self._phase == "loading":
            self._target = Decimal(self.rng.randint(300, 2500)) / 10
        self._phase_end += dur

    def reading(self, now: float) -> Decimal:
        return (self.gross(now) - self.tare - self.zero).quantize(Decimal("0.001"))

    def command(self, data: bytes, now: float, tare_cmd: bytes, zero_cmd: bytes) -> str | None:
        if tare_cmd and tare_cmd in data:
            self.tare = self.gross(now) - self.zero
            return "tare"
        if zero_cmd and zero_cmd in data:
            self.zero = self.gross(now)
            self.tare = Decimal(0)
            return "zero"
        return None


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="模擬秤（pty）")
    p.add_argument("--scenario", choices=["cycle", "fixed"], default="cycle")
    p.add_argument("--format", choices=["yaohua", "flagged", "nu01a"], default="yaohua")
    p.add_argument("--value", default="128.400")
    p.add_argument("--rate", type=float, default=10.0, help="帧/秒")
    p.add_argument("--seed", type=int)
    p.add_argument("--tare-cmd", default="T\\r\\n")
    p.add_argument("--zero-cmd", default="Z\\r\\n")
    args = p.parse_args(argv)
    unesc = lambda s: s.encode("latin-1").decode("unicode_escape").encode("latin-1")
    master, slave = pty.openpty()
    tty.setraw(slave)
    print(f"SCALE_PORT={os.ttyname(slave)}", flush=True)
    scale = Scale(args.scenario, Decimal(args.value), args.seed)
    interval = 1.0 / args.rate
    try:
        while True:
            now = time.monotonic()
            value = scale.reading(now)
            if args.format == "yaohua":
                out = frame(value)
            elif args.format == "flagged":
                out = frame_flagged(value, scale.stable(now))
            else:
                out = frame_nu01a(value, scale.stable(now))
            os.write(master, out)
            r, _, _ = select.select([master], [], [], interval)
            if r:
                got = scale.command(os.read(master, 64), now, unesc(args.tare_cmd), unesc(args.zero_cmd))
                if got:
                    print(f"命令を受けました: {got}", file=sys.stderr, flush=True)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main(sys.argv[1:])
