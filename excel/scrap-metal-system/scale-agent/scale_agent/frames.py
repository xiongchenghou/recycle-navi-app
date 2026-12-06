"""秤の帧から重量（と、秤が持っていれば「安定」の印）を取り出す。

帧の形は秤ごとに違うので差し替えられるようにしてある（SCALE_<秤>_FORMAT）:

- ``yaohua``  耀華 XK3190-A12+(E) の連続送信（ASCII 8N1・例 ``wn000.000kg``）。安定の印は無い
  → 安定は StabilityTracker が「約 1 秒同じ値」で決める（方案 v1 §4.3）
- ``pattern`` 正規表現を設定で渡す（SCALE_<秤>_FRAME_REGEX）。名前付きの組 ``value``（必須）・
  ``sign``（任意）・``stable``（任意）。``stable`` の組が SCALE_<秤>_STABLE_TOKEN と一致したら安定
- ``nu01a``   大秤 日本製衡所 NU-01A の連続送信（9600 7E1・例 ``STX 01SZ+00000 ETX BCC CR LF``）。
  2026-11-06 の実機の録り（378 帧・BCC 全部一致）から決めた。別冊は手元に無く、状態の字の意味と単位は推定

帧の区切り（CR/LF の有無）には頼らない。取れない欠片は捨てる（拾い直さない）
—— 読み違いの数を秤の値として送らない。
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

# 先頭の w＋1 字（wn＝正味・ww＝総重量 等）は必須。符号・数字（小数 3 桁まで）・kg。
# 頭を必須にするのは、壊れた帧の途中の数字（「1x2.0kg」の 2.0）を値として拾わないため。
# 現場の 1 日分の録り（SCALE_SMALL_RECORD）で頭が違うと分かったらここを直す。
YAOHUA = rb"w[a-z]\s*(?P<sign>[+-]?)\s*(?P<value>\d{1,6}(?:\.\d{1,3})?)\s*kg"
# 1 帧はせいぜい数十字。これより長く帧が揃わなければ溜めずに捨てる
MAX_BUFFER = 256

# NU-01A の 1 帧。BCC 自身が制御文字になり得るので 1 字は何でも受ける
NU01A_FRAME = re.compile(rb"\x02([^\x02\x03]*)\x03(.)\r\n", re.DOTALL)
# 頭の 01 は意味が未確認なので、録りで見た 01 だけを受ける（別の値は重量とは限らない）。
# 状態は録りで見た SZ/MZ/SN/MN だけ: 1 字目 S=安定・M=変化、2 字目 Z=零付近・N=それ以外（推定）
NU01A_BODY = re.compile(rb"01(?P<motion>[SM])[ZN](?P<sign>[+-])(?P<value>\d{5})")
# 印が S でも数字はまだ動く（4330〜4370 が数秒）・S が 1 秒未満で消えることもある（6580）。
# 実車が止まった場面は同じ値が 3 秒以上続いたので、印＋同じ値 2 秒で安定とする
NU01A_HOLD_SECONDS = 2.0


@dataclass(frozen=True)
class Frame:
    value: Decimal
    # 秤が安定の印を持たない形式では None（時間で決める）
    stable: bool | None = None
    # True なら stable の印に加えて、同じ値が続くことも要る（judge_stable）
    needs_hold: bool = False


class FrameParser:
    stable_seconds: float | None = None  # None ＝ StabilityTracker の既定

    def __init__(self, pattern: bytes = YAOHUA, stable_token: bytes | None = None) -> None:
        self._re = re.compile(pattern)
        if "value" not in self._re.groupindex:
            raise ValueError("帧の正規表現に (?P<value>…) がありません")
        self._has_stable = "stable" in self._re.groupindex
        if self._has_stable and not stable_token:
            raise ValueError("(?P<stable>…) を使うなら STABLE_TOKEN も要ります")
        self._stable_token = stable_token
        self._buf = b""

    def feed(self, data: bytes) -> list[Frame]:
        """受け取ったバイト列を足して、取れた帧を順に返す"""
        self._buf += data
        out: list[Frame] = []
        last_end = 0
        for m in self._re.finditer(self._buf):
            last_end = m.end()
            try:
                value = Decimal(m.group("value").decode("ascii").strip())
            except ArithmeticError:
                continue
            if not value.is_finite():
                continue
            sign = m.groupdict().get("sign") or b""
            if sign.strip() == b"-":
                value = -value
            stable = None
            if self._has_stable:
                stable = (m.group("stable") or b"").strip() == self._stable_token
            out.append(Frame(value, stable))
        self._buf = self._buf[last_end:]
        if len(self._buf) > MAX_BUFFER:
            self._buf = self._buf[-32:]
        return out


def nu01a_bcc(body: bytes) -> int:
    """STX の次から ETX まで（ETX を含む）の XOR。body は STX と ETX の間"""
    bcc = 0x03
    for b in body:
        bcc ^= b
    return bcc


class Nu01aParser:
    stable_seconds = NU01A_HOLD_SECONDS

    def __init__(self) -> None:
        self._buf = b""
        self.rejected = 0  # BCC か形が合わず捨てた帧の数（現場で知らない状態が出ていないかを見る）
        self.last_rejected = b""

    def feed(self, data: bytes) -> list[Frame]:
        # 7 ビットの秤。口の設定によらず、第 8 ビット（パリティ）は見ない
        self._buf += bytes(b & 0x7F for b in data)
        out: list[Frame] = []
        last_end = 0
        for m in NU01A_FRAME.finditer(self._buf):
            last_end = m.end()
            body = NU01A_BODY.fullmatch(m.group(1))
            if body is None or nu01a_bcc(m.group(1)) != m.group(2)[0]:
                self.rejected += 1
                self.last_rejected = m.group(1)
                continue
            value = Decimal(body.group("value").decode("ascii"))
            out.append(Frame(-value if body.group("sign") == b"-" else value,
                             body.group("motion") == b"S", needs_hold=True))
        self._buf = self._buf[last_end:]
        if len(self._buf) > MAX_BUFFER:
            self._buf = self._buf[-32:]
        return out


def make_parser(fmt: str, regex: str | None = None, stable_token: str | None = None) -> FrameParser | Nu01aParser:
    if fmt == "yaohua":
        return FrameParser()
    if fmt == "nu01a":
        return Nu01aParser()
    if fmt == "pattern":
        if not regex:
            raise ValueError("FORMAT=pattern には FRAME_REGEX が要ります")
        return FrameParser(regex.encode("latin-1"), stable_token.encode("latin-1") if stable_token else None)
    raise ValueError(f"帧の形式 {fmt} は知りません（yaohua / pattern / nu01a）")
