"""来車の写真を後端の /yard-agent/events へ送る（裁定 262〔仮番〕・車牌窓 11-11「照片传服务器，在服务器上读」）。

    NVR 副码流 ──ffmpeg（ROI だけ・64×48 の灰色・4 枚/秒）──> 動きの判定（この機械）
    　　　　　　　　　　　　　　　　　　　　　　　　　　　　　　　│ 来た／停まった
    NVR 主码流（4K）──ffmpeg（ROI を原寸で切る・2 枚）──> JPEG ≤1MB ＋ 小図 ≤24KB ──> 後端 /yard-agent/events

- 入口（GATE）: ROI の中に車が入ってきたら撮る。
- 停まる所（WORK）: ROI の中の動きが止まって、前の静止画と景色が変わっていたら撮る（停まった車＝ぶれない）。
  停まったままなら {@code DWELL_AFTER} 秒後にもう 1 回撮る（後端の多数決に票を足す・2026-11-23）。
- 連写（CAMERA_YARD_BURST に書いた通道・2026-11-25 大王 問答卡「先写连拍」）: 車が乗ってきてから空に戻るまで、
  止まるのを待たずに時刻で撮る（1 回 1 枚）。「3 秒止まったら 1 回」では、人が動き回る大秤で F8 に間に合わなかった。
- 1 つの区に通道を `;` で何台でも書ける（例 WORK=6:…;7:… —— 荷下ろし場を 2 台で後ろから）。
  2026-11-23 実測の通道: 1=入口（内から）2=大秤（前）6・7=荷下ろし場（後ろ・いちばん読める）。
- ナンバーを読むのは後端（app.yard.read.enabled・既定は切）。この機械は読まない・外の AI へも送らない。
- 開発用の Mac を経由しない（大王 11-11「不要跟mac产生联系」）。

ROI は画面に対する割合（`x,y,w,h`・0〜1）で書く —— 副码流（640×352）でも主码流（4K）でも同じ所を指せるので、
店外から中継の SNAPSHOT（低解像度）を見て決められる。

🔴 RTSP の URL には閲覧専用アカウントの暗証番号が入る。ffmpeg の出力は {@link scrub} を通してからログへ書く。
"""
from __future__ import annotations

import base64
import json
import logging
import math
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable

log = logging.getLogger("camera_agent.yard")

JST = timezone(timedelta(hours=9))
JPEG_SOI = b"\xff\xd8\xff"
JPEG_EOI = b"\xff\xd9"
MAX_IMAGE_BYTES = 1_048_576      # 後端 YardImagePayload.MAX_IMAGE_BYTES と同じ
MAX_THUMB_BYTES = 24_576         # 同 MAX_THUMB_BYTES
FRAMES_PER_EVENT = 2             # 後端は 3 枚まで。車牌窓「建议 1〜2 帧」
ZONES = ("GATE", "WORK")
QUALITIES = (3, 6, 10, 16, 24)   # mjpeg の -q:v（小さいほど高画質）。1MB に収まるまで上げる
THUMB_WIDTHS = (320, 240, 160)

# 動きの判定（副码流を ROI だけ 64×48 の灰色にしたもの）
SAMPLE_W, SAMPLE_H = 64, 48
SAMPLE_FPS = 4
PIXEL_DIFF = 25          # 0〜255。これより変わった画素を「動いた」と数える
MOVING = 0.04            # 動いた画素がこの割合以上 → 動いている
STILL = 0.01             # この割合未満 → 止まっている
DWELL_AFTER = (60.0,)    # 停まって撮った後、まだ居ればこの秒数でもう 1 回撮る（荷下ろし中の票）
DWELL_GIVE_UP = 120.0    # 予定から これだけ過ぎても止まらなければ（ずっと荷下ろしで動いている）諦める
BURST_OFFSETS = (2.0, 4.5, 7.0, 10.0, 13.0, 17.0, 22.0, 28.0, 36.0, 46.0, 60.0, 80.0)  # 乗ってきてから撮る時刻（秒）
BURST_LATE = 8.0         # 予定からこれだけ遅れた分（副码流が切れていた等）は撮らない
BURST_VEHICLES_PER_HOUR = 20   # 連写の通道の 1 時間の上限（台）。枚数の上限は 台×枚
EMPTY_MAX_AGE = 3600.0   # 「来る前の空の景色」をこれ以上は信じない（照明が変わる・出て行くのを見逃した）

_RTSP_USERINFO = re.compile(r"(rtsp://)[^\s/@]*@", re.IGNORECASE)


def scrub(text: str, *secrets: str) -> str:
    """ffmpeg の出力から暗証番号を消す（URL の userinfo と、念のため生の値も）"""
    out = _RTSP_USERINFO.sub(r"\1***@", text)
    for s in secrets:
        if s:
            out = out.replace(s, "***").replace(urllib.parse.quote(s, safe=""), "***")
    return out


@dataclass(frozen=True)
class Roi:
    x: float
    y: float
    w: float
    h: float

    @staticmethod
    def parse(text: str) -> "Roi":
        parts = [p.strip() for p in text.split(",")]
        if len(parts) != 4:
            raise ValueError("ROI は x,y,w,h の 4 つ（画面に対する割合 0〜1）")
        try:
            x, y, w, h = (float(p) for p in parts)
        except ValueError:
            raise ValueError("ROI に数でない値があります") from None
        if not all(math.isfinite(v) for v in (x, y, w, h)):
            raise ValueError("ROI に数でない値があります")
        if min(x, y) < 0 or w < 0.02 or h < 0.02 or x + w > 1.0001 or y + h > 1.0001:
            raise ValueError("ROI が画面からはみ出しているか、小さすぎます（幅・高さは 0.02 以上）")
        return Roi(x, y, w, h)

    def crop_filter(self) -> str:
        return f"crop=iw*{self.w:.4f}:ih*{self.h:.4f}:iw*{self.x:.4f}:ih*{self.y:.4f}"

    def rect(self) -> str:
        """後端の roi_rect（VARCHAR 40）へ書く形"""
        return f"{self.x:.3f},{self.y:.3f},{self.w:.3f},{self.h:.3f}"


@dataclass(frozen=True)
class YardCamera:
    zone: str          # GATE / WORK
    channel: int
    roi: Roi

    @property
    def camera_id(self) -> str:
        return f"nvr-ch{self.channel}"

    @staticmethod
    def parse(zone: str, text: str) -> "YardCamera":
        """`4:0.30,0.40,0.40,0.35` の形（通道:ROI）"""
        if zone not in ZONES:
            raise ValueError(f"zone={zone}")
        ch, sep, roi = text.partition(":")
        if not sep or not ch.strip().isdigit() or not 1 <= int(ch) <= 8:
            raise ValueError("「通道:x,y,w,h」の形で書いてください（例 4:0.30,0.40,0.40,0.35）")
        return YardCamera(zone, int(ch), Roi.parse(roi))


def rtsp_url(nvr_base: str, user: str, password: str, channel: int, subtype: int, port: int = 554) -> str:
    host = urllib.parse.urlsplit(nvr_base).hostname or ""
    cred = f"{urllib.parse.quote(user, safe='')}:{urllib.parse.quote(password, safe='')}@"
    return f"rtsp://{cred}{host}:{port}/cam/realmonitor?channel={channel}&subtype={subtype}"


class FfmpegError(Exception):
    pass


Runner = Callable[[list, bytes | None, float], bytes]


def run_ffmpeg(args: list, stdin: bytes | None, timeout: float) -> bytes:
    try:
        p = subprocess.run(args, input=stdin, capture_output=True, timeout=timeout,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except FileNotFoundError:
        raise FfmpegError("ffmpeg が見つかりません（CAMERA_FFMPEG）") from None
    except subprocess.TimeoutExpired:
        raise FfmpegError(f"ffmpeg が {timeout:.0f} 秒で終わりませんでした") from None
    if p.returncode != 0:
        tail = p.stderr.decode("utf-8", "replace").strip().splitlines()[-1:] or [""]
        raise FfmpegError(f"ffmpeg 終了コード {p.returncode}: {tail[0][:300]}")
    return p.stdout


def split_jpegs(blob: bytes) -> list[bytes]:
    """image2pipe の mjpeg を 1 枚ずつに分ける（ffmpeg の mjpeg は中に縮小図を持たないので EOI は末尾だけ）"""
    out, start = [], 0
    while True:
        s = blob.find(JPEG_SOI, start)
        if s < 0:
            return out
        e = blob.find(JPEG_EOI, s + 3)
        if e < 0:
            return out
        out.append(blob[s:e + 2])
        start = e + 2


class Grabber:
    """主码流から ROI を原寸で切った JPEG を撮る・縮める"""

    def __init__(self, ffmpeg: str, source: Callable[[int], str], secrets: tuple[str, ...] = (),
                 runner: Runner = run_ffmpeg, timeout: float = 20.0):
        self.ffmpeg, self.source, self.secrets, self.runner, self.timeout = ffmpeg, source, secrets, runner, timeout

    def _run(self, args: list, stdin: bytes | None = None) -> bytes:
        try:
            return self.runner([self.ffmpeg, "-hide_banner", "-loglevel", "error", *args], stdin, self.timeout)
        except FfmpegError as e:
            raise FfmpegError(scrub(str(e), *self.secrets)) from None

    def grab(self, cam: YardCamera, frames: int = FRAMES_PER_EVENT) -> list[bytes]:
        src = self.source(cam.channel)
        rtsp = ["-rtsp_transport", "tcp"] if src.startswith("rtsp://") else []
        blob = self._run([*rtsp, "-i", src, "-an", "-vf", f"{cam.roi.crop_filter()},fps=2",
                          "-frames:v", str(frames), "-q:v", str(QUALITIES[0]), "-f", "image2pipe", "-c:v", "mjpeg",
                          "pipe:1"])
        shots = split_jpegs(blob)
        if not shots:
            raise FfmpegError("ffmpeg から画像が出ませんでした")
        return [self.fit(j) for j in shots]

    def reencode(self, jpeg: bytes, q: int, width: int | None = None) -> bytes:
        vf = ["-vf", f"scale={width}:-2"] if width else []
        out = self._run(["-f", "image2pipe", "-c:v", "mjpeg", "-i", "pipe:0", *vf, "-frames:v", "1", "-q:v", str(q),
                         "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"], jpeg)
        if not out.startswith(JPEG_SOI):
            raise FfmpegError("縮めた結果が JPEG ではありません")
        return out

    def fit(self, jpeg: bytes) -> bytes:
        """1MB に収まるまで画質だけ落とす（ROI を原寸のまま —— 縮小すると車牌の画素が減る）"""
        for q in QUALITIES[1:]:
            if len(jpeg) <= MAX_IMAGE_BYTES:
                return jpeg
            jpeg = self.reencode(jpeg, q)
        if len(jpeg) > MAX_IMAGE_BYTES:
            raise FfmpegError("ROI が大きすぎて 1MB に収まりません（ROI を狭める）")
        return jpeg

    def thumb(self, jpeg: bytes) -> bytes:
        for w in THUMB_WIDTHS:
            t = self.reencode(jpeg, 10, w)
            if len(t) <= MAX_THUMB_BYTES:
                return t
        raise FfmpegError("小図が 24KB に収まりません")


# ───────────────────────── 動きの判定（純関数・試験で固定） ─────────────────────────

def changed_ratio(a: bytes, b: bytes, thr: int = PIXEL_DIFF) -> float:
    if not a or len(a) != len(b):
        return 1.0
    n = sum(1 for p, q in zip(a, b) if abs(p - q) > thr)
    return n / len(a)


class ArriveTrigger:
    """入口: 動きが 0.5 秒続いたら 1 回。動きが 3 秒止むか、前回から gap 秒経つまで次は出さない"""

    def __init__(self, gap: float = 20.0, need: int = 2, quiet: float = 3.0):
        self.gap, self.need, self.quiet = gap, need, quiet
        self.prev: bytes | None = None
        self.run = 0
        self.armed = True
        self.last_fire = -1e9
        self.last_motion = -1e9

    def feed(self, frame: bytes, t: float) -> dict | None:
        r = 0.0 if self.prev is None else changed_ratio(self.prev, frame)
        self.prev = frame
        if r >= MOVING:
            self.run += 1
            self.last_motion = t
        else:
            self.run = 0
            if t - self.last_motion >= self.quiet:
                self.armed = True
        if self.armed and self.run >= self.need and t - self.last_fire >= self.gap:
            self.armed = False
            self.last_fire = t
            return {"trigger": "ARRIVE", "changed": round(r, 3)}
        return None


class SettleTrigger:
    """大秤: 動き（min_move 秒以上）→ settle 秒止まる → 動く前の静止画と景色が変わっていたら 1 回"""

    def __init__(self, settle: float = 3.0, min_move: float = 1.5, scene: float = 0.08,
                 dwell: tuple[float, ...] = DWELL_AFTER):
        self.settle, self.min_move, self.scene, self.dwell_after = settle, min_move, scene, dwell
        self.prev: bytes | None = None
        self.ref: bytes | None = None       # 動き出す前の静止画
        self.moving_since: float | None = None
        self.still_since: float | None = None
        self.dwell_due: list[float] = []    # 停まった車をもう一度撮る予定（単調時計）
        self.dwell_base: bytes | None = None  # 車が来る前の空の景色。車が居る間は上書きしない
        self.dwell_base_at: float | None = None

    def feed(self, frame: bytes, t: float) -> dict | None:
        r = 0.0 if self.prev is None else changed_ratio(self.prev, frame)
        self.prev = frame
        if self.ref is None:
            self.ref = frame
        if r >= MOVING:
            if self.moving_since is None:
                self.moving_since = t
            self.still_since = None
            return None
        if r < STILL:
            if self.still_since is None:
                self.still_since = t
        if self.moving_since is None:
            if self.still_since is not None and t - self.still_since >= self.settle:
                self.ref = frame          # 何も起きていない間は基準を今へ寄せる（日の傾き・照明）
                if self.dwell_base is not None and changed_ratio(self.dwell_base, frame) < self.scene:
                    self.dwell_base, self.dwell_due = None, []   # 静かに出て行っていた
                    return None
                return self._dwell(frame, t)
            return None
        if self.still_since is None or t - self.still_since < self.settle:
            return None
        moved = self.still_since - self.moving_since
        before, self.ref, self.moving_since = self.ref, frame, None
        scene = changed_ratio(before, frame)
        if moved >= self.min_move and scene >= self.scene:
            if self.dwell_base is not None and t - self.dwell_base_at > EMPTY_MAX_AGE:
                self.dwell_base, self.dwell_due = None, []
            if self.dwell_base is not None and changed_ratio(self.dwell_base, frame) < self.scene:
                # 景色が「来る前」に戻った＝車が出て行った。空の場所は撮らない（読んでも何も無い・費用だけ）
                self.dwell_base, self.dwell_due = None, []
                return None
            if self.dwell_base is None:
                # 新しく来た車。空の景色は「来る前」の 1 枚だけを持ち、居る間の荷下ろし・挪位では上書きしない
                self.dwell_base, self.dwell_base_at = before, t
                self.dwell_due = [t + d for d in self.dwell_after]
            return {"trigger": "SETTLE", "movedMs": int(moved * 1000), "scene": round(scene, 3)}
        return None

    def _dwell(self, frame: bytes, t: float) -> dict | None:
        """止まっている間だけ呼ばれる。予定の時刻を過ぎて、来る前の景色とまだ違えば（車が居る）もう 1 回"""
        while self.dwell_due and t - self.dwell_due[0] > DWELL_GIVE_UP:
            self.dwell_due.pop(0)
        if not self.dwell_due or t < self.dwell_due[0] or self.dwell_base is None:
            return None
        n = len(self.dwell_after) - len(self.dwell_due) + 1
        self.dwell_due.pop(0)
        scene = changed_ratio(self.dwell_base, frame)
        if scene < self.scene:
            self.dwell_due = []           # もう居ない
            return None
        return {"trigger": "DWELL", "n": n, "scene": round(scene, 3)}


def burst_offsets(shots: int) -> tuple[float, ...]:
    """連写の予定。枚数が少なければ、最初と最後を残して間を均等に抜く"""
    full = BURST_OFFSETS
    if shots >= len(full):
        return full
    if shots == 1:
        return (full[len(full) // 2],)
    return tuple(full[round(i * (len(full) - 1) / (shots - 1))] for i in range(shots))


class BurstTrigger:
    """大秤の連写: 動き（min_move 秒以上）で景色が変わった＝車が乗ってきた → 決めた時刻に撮る → 空に戻ったら止める。

    止まるのを待たない。前の連写が残っている間は始め直さない（荷下ろしで動くたびに枚数が増えるのを止める）。
    人が歩き回る・荷を降ろす間も撮る（1 枚のぶれ・隠れは、後端が他の枚と突き合わせる）。
    """

    def __init__(self, offsets: tuple[float, ...] = BURST_OFFSETS, settle: float = 3.0, min_move: float = 1.5,
                 scene: float = 0.08):
        self.offsets, self.settle, self.min_move, self.scene = offsets, settle, min_move, scene
        self.prev: bytes | None = None
        self.ref: bytes | None = None         # 動き出す前の静止画
        self.empty: bytes | None = None       # 車が来る前の空の景色。車が居る間は上書きしない
        self.empty_at = 0.0
        self.moving_since: float | None = None
        self.still_since: float | None = None
        self.started = False                  # 今の動きの間に、もう連写を始めた
        self.due: list[tuple[int, float]] = []
        self.burst = 0

    def feed(self, frame: bytes, t: float) -> dict | None:
        r = 0.0 if self.prev is None else changed_ratio(self.prev, frame)
        self.prev = frame
        if self.ref is None:
            self.ref = frame
        if r >= MOVING:
            if self.moving_since is None:
                self.moving_since, self.started = t, False
            self.still_since = None
        elif r < STILL and self.still_since is None:
            self.still_since = t
        if self.empty is not None and t - self.empty_at > EMPTY_MAX_AGE:
            self.empty, self.due = None, []
        if self.still_since is not None and t - self.still_since >= self.settle:
            self.ref, self.moving_since = frame, None
            if self.empty is not None and changed_ratio(self.empty, frame) < self.scene:
                self.empty, self.due = None, []      # 来る前の景色に戻った＝車が出て行った
        elif self.moving_since is not None and not self.started and not self.due \
                and t - self.moving_since >= self.min_move and changed_ratio(self.ref, frame) >= self.scene:
            self.started = True
            if self.empty is None:
                self.empty, self.empty_at = self.ref, t
            self.burst += 1
            self.due = [(i, t + d) for i, d in enumerate(self.offsets, 1)]   # 出て行く動きなら、空に戻った所で消える
        return self._shoot(frame, t)

    def _shoot(self, frame: bytes, t: float) -> dict | None:
        while self.due and t - self.due[0][1] > BURST_LATE:
            self.due.pop(0)
        if not self.due or t < self.due[0][1] or self.empty is None:
            return None
        n, _ = self.due.pop(0)
        scene = changed_ratio(self.empty, frame)
        if scene < self.scene:
            return None                   # いまは空（人が通っただけ・出て行った）。この 1 枚だけ捨てる
        return {"trigger": "BURST", "burst": self.burst, "n": n, "scene": round(scene, 3)}


class HourlyCap:
    def __init__(self, per_hour: int):
        self.per_hour = per_hour
        self.times: deque[float] = deque()

    def allow(self, t: float) -> bool:
        while self.times and t - self.times[0] >= 3600:
            self.times.popleft()
        if len(self.times) >= self.per_hour:
            return False
        self.times.append(t)
        return True


# ───────────────────────── 後端へ送る ─────────────────────────

class YardApi:
    def __init__(self, base: str, key: str, timeout: float = 30.0):
        self.base, self._key, self.timeout = base.rstrip("/"), key, timeout

    def post(self, path: str, body: dict, timeout: float | None = None) -> dict:
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode("utf-8"), method="POST",
                                     headers={"Content-Type": "application/json", "X-Yard-Key": self._key})
        with urllib.request.urlopen(req, timeout=self.timeout if timeout is None else timeout) as res:
            raw = res.read()
        return json.loads(raw) if raw else {}


def build_event(cam: YardCamera, agent_id: str, captured_at: datetime, shots: list[bytes], thumbs: list[bytes],
                motion: dict, event_key: str | None = None) -> dict:
    frames = [{"position": i + 1, "mime": "image/jpeg", "imageBase64": base64.b64encode(j).decode("ascii"),
               "thumbMime": "image/jpeg", "thumbBase64": base64.b64encode(t).decode("ascii")}
              for i, (j, t) in enumerate(zip(shots, thumbs))]
    return {"eventKey": event_key or str(uuid.uuid4()), "agentId": agent_id, "cameraId": cam.camera_id,
            "zone": cam.zone, "capturedAt": captured_at.astimezone(JST).replace(tzinfo=None).isoformat(timespec="seconds"),
            "source": "AGENT", "lowLight": False, "motionJson": json.dumps(motion, separators=(",", ":"))[:2000],
            "roiRect": cam.roi.rect(), "frames": frames}


class Uploader:
    """送り出しの列。通信・5xx は 1 時間まで繰り返す（eventKey が同じなので重複にならない）。4xx は形の誤りなので捨てる"""

    MAX_QUEUE = 80                   # 連写 1 台で 3 通道 20 件ほど溜まる
    GIVE_UP = 3600.0

    def __init__(self, api: YardApi, clock: Callable[[], float] = time.monotonic):
        self.api, self.clock = api, clock
        self.q: deque[tuple[float, dict]] = deque()
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.sent = 0
        self.dropped = 0

    def put(self, event: dict) -> None:
        with self.lock:
            if len(self.q) >= self.MAX_QUEUE:
                self.q.popleft()
                self.dropped += 1
                log.warning("送れない来車写真が溜まったので古いものを 1 件捨てました")
            self.q.append((self.clock(), event))
        self.wake.set()

    def pending(self) -> int:
        with self.lock:
            return len(self.q)

    def once(self) -> bool:
        """先頭を 1 件送る。送れた・捨てた → True、あとで繰り返す → False"""
        with self.lock:
            if not self.q:
                return True
            born, ev = self.q[0]
        try:
            self.api.post("/yard-agent/events", ev)
            ok = True
        except urllib.error.HTTPError as e:
            if getattr(e, "fp", None) is not None:
                e.close()
            ok = 400 <= e.code < 500 and e.code not in (401, 403, 408, 429)
            (log.error if ok else log.warning)("来車写真の送信 HTTP %s（%s）", e.code,
                                               "形の誤りなので捨てます" if ok else "後で送り直します")
            if ok:
                self.dropped += 1
        except (urllib.error.URLError, OSError, ValueError) as e:
            log.warning("来車写真を送れません: %s（後で送り直します）", type(e).__name__)
            ok = False
        else:
            self.sent += 1
        with self.lock:
            if ok or self.clock() - born > self.GIVE_UP:
                if not ok:
                    self.dropped += 1
                    log.error("来車写真を 1 時間送れなかったので捨てます（この PC には残っています）")
                if self.q and self.q[0][1] is ev:
                    self.q.popleft()
                return True
        return False

    def run(self) -> None:
        backoff = 5.0
        while not self.stop.is_set():
            if self.pending() == 0:
                self.wake.wait(30)
                self.wake.clear()
                continue
            if self.once():
                backoff = 5.0
            else:
                self.stop.wait(backoff)
                backoff = min(backoff * 2, 300.0)


# ───────────────────────── この PC に残す（30 日） ─────────────────────────

class LocalKeep:
    """送った写真の控えを置き場の yard/日付/ へ。盤の空きが足りなければ残さない（送るのは止めない）"""

    def __init__(self, root: str, retention_days: int, min_free_bytes: int,
                 free_bytes: Callable[[str], int] = lambda p: shutil.disk_usage(p).free):
        self.root, self.retention_days, self.min_free, self.free_bytes = root, retention_days, min_free_bytes, free_bytes

    def save(self, ev: dict, shots: list[bytes], at: datetime) -> int:
        day = at.astimezone(JST)
        folder = os.path.join(self.root, day.strftime("%Y-%m-%d"))
        os.makedirs(folder, exist_ok=True)
        if self.free_bytes(folder) < self.min_free:
            log.warning("盤の空きが足りないので来車写真の控えを残しません")
            return 0
        stem = f"{day.strftime('%H%M%S')}-{ev['cameraId']}-{ev['eventKey'][:8]}"
        for i, j in enumerate(shots, 1):
            with open(os.path.join(folder, f"{stem}-p{i}.jpg"), "wb") as f:
                f.write(j)
        return len(shots)

    def purge(self, now: datetime) -> int:
        if not os.path.isdir(self.root):
            return 0
        limit = (now.astimezone(JST) - timedelta(days=self.retention_days)).strftime("%Y-%m-%d")
        n = 0
        for name in os.listdir(self.root):
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", name) and name < limit:
                shutil.rmtree(os.path.join(self.root, name), ignore_errors=True)
                n += 1
        return n


# ───────────────────────── 1 台を見張る ─────────────────────────

class Watcher:
    """副码流を読み続け、引き金が引かれたら主码流から撮って列へ載せる"""

    RESTART_WAIT = 10.0
    # RTSP が黙って止まると read() は返ってこない（ffmpeg の版で効き方が違う -timeout に頼らない）。
    # 画がこれだけ来なければ、見張りの糸が ffmpeg を殺して read() を返させ、繋ぎ直す
    STALL = 20.0
    DOG_TICK = 1.0

    def __init__(self, cam: YardCamera, ffmpeg: str, sample_source: str, grabber: Grabber, uploader: Uploader,
                 keep: LocalKeep | None, agent_id: str, per_hour: int, secrets: tuple[str, ...] = (),
                 popen: Callable[..., subprocess.Popen] = subprocess.Popen, burst_shots: int = 0):
        self.cam, self.ffmpeg, self.sample_source = cam, ffmpeg, sample_source
        self._popen = popen
        self.grabber, self.uploader, self.keep, self.agent_id = grabber, uploader, keep, agent_id
        self.burst_shots = burst_shots
        if burst_shots:
            self.cap = HourlyCap(max(per_hour, burst_shots * BURST_VEHICLES_PER_HOUR))
            self.trigger = BurstTrigger(burst_offsets(burst_shots))
        else:
            self.cap = HourlyCap(per_hour)
            self.trigger = ArriveTrigger() if cam.zone == "GATE" else SettleTrigger()
        # 連写は 4K の ffmpeg を重ねない（事務所 PC は仕事にも使う）。撮り終わる前に次の時刻が来たら、その 1 枚は撮らない
        self.shooting = threading.Lock()
        self.skipped_busy = 0
        # 後端が心跳の答えで止めた（motionCapture=false・大王 11-30「不用无条件定时拍摄」「必须后台静默操作」）。
        # 止めても副码流は見続ける（没车で預置点へ戻す CAMERA_HOME は動きを見るので）。撮って送るのだけ止める
        self.capture_on = True
        self.paused = 0
        self.secrets = secrets
        self.stop = threading.Event()
        self.last_frame_at: float | None = None
        self.last_error: str | None = None
        self.fired = 0
        self.capped = 0
        self._proc: subprocess.Popen | None = None
        # 1 枚読むたびに知らせる先（home.HomeKeeper.sample(通道, 時刻, 動いたか)・大王 11-28「没车 5 分で戻す」）。
        # 動かない枚も知らせる＝「見えている」ことの証拠（途切れたら戻さない）。None＝知らせない
        self.on_sample: Callable[[int, float, bool], None] | None = None
        self._prev: bytes | None = None

    def sample_args(self) -> list:
        rtsp = ["-rtsp_transport", "tcp"] if self.sample_source.startswith("rtsp://") else []
        return [self.ffmpeg, "-hide_banner", "-loglevel", "error", *rtsp, "-i", self.sample_source, "-an",
                "-vf", f"{self.cam.roi.crop_filter()},scale={SAMPLE_W}:{SAMPLE_H},fps={SAMPLE_FPS},format=gray",
                "-f", "rawvideo", "pipe:1"]

    def on_frame(self, frame: bytes, t: float) -> None:
        self.last_frame_at = t
        if self.on_sample is not None:
            prev, self._prev = self._prev, frame
            moved = prev is not None and len(prev) == len(frame) and changed_ratio(prev, frame) >= MOVING
            self.on_sample(self.cam.channel, t, moved)
        hit = self.trigger.feed(frame, t)
        if not hit:
            return
        if not self.capture_on:
            self.paused += 1
            return
        if self.burst_shots and self.shooting.locked():
            self.skipped_busy += 1
            return
        if not self.cap.allow(t):
            self.capped += 1
            if self.capped in (1, 10, 100):
                log.warning("%s: 1 時間の上限に達したので撮りません（累計 %d 回）", self.cam.camera_id, self.capped)
            return
        threading.Thread(target=self.shoot, args=(hit,), daemon=True, name=f"yard-shoot-{self.cam.channel}").start()

    def shoot(self, motion: dict) -> dict | None:
        if not self.burst_shots:
            return self._shoot(motion, FRAMES_PER_EVENT)
        if not self.shooting.acquire(blocking=False):
            self.skipped_busy += 1
            return None
        try:
            return self._shoot(motion, 1)
        finally:
            self.shooting.release()

    def _shoot(self, motion: dict, frames: int) -> dict | None:
        at = datetime.now(JST)
        try:
            shots = self.grabber.grab(self.cam, frames)
            thumbs = [self.grabber.thumb(j) for j in shots]
        except FfmpegError as e:
            self.last_error = str(e)
            log.warning("%s: 撮れませんでした: %s", self.cam.camera_id, e)
            return None
        ev = build_event(self.cam, self.agent_id, at, shots, thumbs, motion)
        self.fired += 1
        if self.keep:
            try:
                self.keep.save(ev, shots, at)
            except OSError as e:
                log.warning("来車写真の控えを残せません: %s", type(e).__name__)
        self.uploader.put(ev)
        log.info("%s: 来車 %s を撮りました（%d 枚・%s）", self.cam.camera_id, ev["eventKey"][:8], len(shots),
                 motion.get("trigger"))
        return ev

    def run(self) -> None:
        while not self.stop.is_set():
            wait = self.run_once()
            if wait and not self.stop.is_set():
                log.warning("%s: %s（%d 秒後に繋ぎ直します）", self.cam.camera_id, self.last_error, wait)
                self.stop.wait(wait)

    def run_once(self) -> float:
        """副码流の ffmpeg を 1 本起こして、切れるまで読む。戻り値は次に起こすまで待つ秒（止めたときは 0）。

        心跳の detail（＝後端の DB）へ行く {@link last_error} は、どの枝でも {@link scrub} を通してから書く。
        """
        size = SAMPLE_W * SAMPLE_H
        try:
            proc = self._popen(self.sample_args(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except FileNotFoundError:
            self.last_error = "ffmpeg が見つかりません（CAMERA_FFMPEG）"
            return self.RESTART_WAIT * 6
        except OSError as e:
            # 権限・資源不足など。糸を終わらせると以後ずっと撮れないので、待って起こし直す
            self.last_error = scrub(f"ffmpeg を起こせません（{type(e).__name__}: {e}）"[:300], *self.secrets)
            return self.RESTART_WAIT
        self._proc = proc
        # stderr を誰も読まないと、出力が溜まって管道が詰まり ffmpeg ごと止まる。別の糸で読み捨て、最後の数行だけ持つ
        tail: deque[str] = deque(maxlen=5)
        drain = threading.Thread(target=self._drain, args=(proc.stderr, tail), daemon=True,
                                 name=f"yard-stderr-{self.cam.channel}")
        drain.start()
        state = {"fed": time.monotonic(), "stalled": False}
        dog = threading.Thread(target=self._watchdog, args=(proc, state), daemon=True,
                               name=f"yard-dog-{self.cam.channel}")
        dog.start()
        try:
            while not self.stop.is_set():
                buf = proc.stdout.read(size)
                if len(buf) < size:
                    break
                state["fed"] = time.monotonic()
                self.last_error = None
                self.on_frame(buf, state["fed"])
        finally:
            try:
                proc.kill()
            except OSError:
                pass
            proc.wait()
            drain.join(timeout=2)
        if self.stop.is_set():
            return 0
        if state["stalled"]:
            why = f"副码流から {int(self.STALL)} 秒画が来ないので切りました"
        else:
            why = "副码流が切れました: " + (tail[-1] if tail else "（出力なし）")
        self.last_error = scrub(why[:300], *self.secrets)
        return self.RESTART_WAIT

    @staticmethod
    def _drain(stream, tail: deque) -> None:
        try:
            for line in iter(stream.readline, b""):
                text = line.decode("utf-8", "replace").strip()
                if text:
                    tail.append(text)
        except (OSError, ValueError):
            pass

    def _watchdog(self, proc, state: dict) -> None:
        while proc.poll() is None and not self.stop.wait(self.DOG_TICK):
            if time.monotonic() - state["fed"] > self.STALL:
                state["stalled"] = True
                try:
                    proc.kill()
                except OSError:
                    pass
                return

    def status(self, now: float) -> tuple[str, str]:
        if self.last_frame_at is not None and now - self.last_frame_at < 30:
            paused = "" if self.capture_on else f"・後端の指定で撮影停止中（見送り {self.paused} 回）"
            return "READY", f"撮影 {self.fired} 回・上限で見送り {self.capped} 回・未送信 {self.uploader.pending()}{paused}"
        return "ERROR", (self.last_error or "副码流から画が来ていません")[:500]

    def close(self) -> None:
        self.stop.set()
        if self._proc and self._proc.poll() is None:
            self._proc.kill()


def agent_id(channel: int) -> str:
    """後端の心跳は agent_id 1 つにカメラ 1 台（ON CONFLICT (agent_id)）なので、通道ごとに分ける"""
    return f"camera-agent@{socket.gethostname()}"[:56] + f"/ch{channel}"


class YardService:
    """GATE / WORK の見張りと、送り出し・心跳をまとめて起こす"""

    # 後端は 60 秒（app.yard.agent.offline-after-seconds）来なければ離線と見る。60 秒ごとでは要求の往復ぶん必ず遅れて
    # 正常でも離線と出るので、閾値の 1/3 にする（1 回取りこぼしてもまだ在線）
    HEARTBEAT = 20.0
    # 心跳は 1 台ずつ順に送る。写真（最大 2MB 強）用の 30 秒を使うと、後端が遅い日に 1 周が離線閾値を超える
    BEAT_TIMEOUT = 10.0

    def __init__(self, watchers: list[Watcher], uploader: Uploader, api: YardApi, version: str):
        self.watchers, self.uploader, self.api, self.version = watchers, uploader, api, version
        self.stop = threading.Event()
        self.keep: LocalKeep | None = None

    def heartbeat_once(self) -> None:
        now = time.monotonic()
        for w in self.watchers:
            status, detail = w.status(now)
            try:
                res = self.api.post("/yard-agent/heartbeat", {
                    "agentId": w.agent_id, "agentVersion": self.version, "cameraId": w.cam.camera_id,
                    "zone": w.cam.zone, "cameraStatus": status, "cameraModel": "Dahua NVR (RTSP)", "detail": detail},
                    timeout=self.BEAT_TIMEOUT)
                apply_capture_policy(w, res)
            except urllib.error.HTTPError as e:
                if getattr(e, "fp", None) is not None:
                    e.close()
                log.warning("心跳 HTTP %s（403 なら CAMERA_YARD_KEY が後端の YARD_AGENT_KEY と違う）", e.code)
            except (urllib.error.URLError, OSError, ValueError) as e:
                log.warning("心跳を送れません: %s", type(e).__name__)

    def _beat_loop(self) -> None:
        # 起きてすぐ 1 回（待ってからだと、起動直後の 1 周ぶん離線に見える）
        while not self.stop.is_set():
            self.heartbeat_once()
            self.stop.wait(self.HEARTBEAT)

    def start(self) -> None:
        threading.Thread(target=self.uploader.run, daemon=True, name="yard-upload").start()
        for w in self.watchers:
            threading.Thread(target=w.run, daemon=True, name=f"yard-watch-{w.cam.channel}").start()
        threading.Thread(target=self._beat_loop, daemon=True, name="yard-heartbeat").start()

    def close(self) -> None:
        self.stop.set()
        self.uploader.stop.set()
        self.uploader.wake.set()
        for w in self.watchers:
            w.close()


def apply_capture_policy(w: Watcher, res) -> None:
    """心跳の答えの motionCapture（true／false）で、動きで撮るかを替える。席が無い（旧い後端）・形が違う → 今のまま"""
    want = res.get("motionCapture") if isinstance(res, dict) else None
    if not isinstance(want, bool) or want == w.capture_on:
        return
    w.capture_on = want
    log.info("%s: 後端の指定で動きの撮影を%s", w.cam.camera_id, "再開します" if want else "止めます（看车牌・F8 だけで撮る）")


def check_key(base: str, key: str, timeout: float = 10.0) -> tuple[bool, str]:
    """鍵が後端に通るか。frames が空のイベントを送る —— 鍵が合えば 400 FRAMES_REQUIRED（何も保存されない）、違えば 403"""
    req = urllib.request.Request(base.rstrip("/") + "/yard-agent/events", method="POST",
                                 data=json.dumps({"eventKey": "self-check", "frames": []}).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "X-Yard-Key": key})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            code, body = res.status, res.read()
    except urllib.error.HTTPError as e:
        code, body = e.code, (e.read() if getattr(e, "fp", None) is not None else b"")
        if getattr(e, "fp", None) is not None:
            e.close()
    except (urllib.error.URLError, OSError) as e:
        return False, f"後端へ繋がりません（{type(e).__name__}）—— 回線か {base} を確かめる"
    if code == 400 and b"FRAMES_REQUIRED" in body:
        return True, "後端が鍵を受け付けました（試しの空イベントは保存されていません）"
    if code in (401, 403):
        return False, f"後端が鍵を断りました（HTTP {code}）—— CAMERA_YARD_KEY が後端の YARD_AGENT_KEY と違う"
    if code == 404:
        return False, "後端に来車の口がありません（HTTP 404）"
    return False, f"想定外の答え HTTP {code}"


def make_grabber(cfg) -> Grabber:
    return Grabber(cfg.ffmpeg, lambda ch: rtsp_url(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, ch, 0, cfg.rtsp_port),
                   secrets=(cfg.nvr_password,))


def make_service(cfg, version: str) -> YardService:
    api = YardApi(cfg.yard_url, cfg.yard_key)
    uploader = Uploader(api)
    keep = LocalKeep(os.path.join(cfg.store_dir, "yard"), cfg.retention_days, cfg.min_free_mb * 1024 * 1024)
    grabber = make_grabber(cfg)
    watchers = [Watcher(c, cfg.ffmpeg, rtsp_url(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, c.channel, 1, cfg.rtsp_port),
                        grabber, uploader, keep, agent_id(c.channel), cfg.yard_max_per_hour, secrets=(cfg.nvr_password,),
                        burst_shots=cfg.yard_burst.get(c.channel, 0))
                for c in cfg.yard_cameras]
    svc = YardService(watchers, uploader, api, version)
    svc.keep = keep
    return svc
