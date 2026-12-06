"""「看车牌」（開単の画面の手動の釦・大王 2026-11-25 問答卡「手动先开」）: 後端の命令で、大秤の前後を今すぐ数枚撮って返す。

    後端 /camera-agent/commands ──PLATE_LOOK──> この機械 ──RTSP 主码流──> NVR（CAMERA_LOOK に書いた通道だけ・只読）
    後端 /camera-agent/look-frame <──JPEG（ROI を原寸で切った物・1MB まで）── この機械   （1 枚ごとに「まだ要るか」を返す）
    後端 /camera-agent/look-end   <──撮り終えた・撮れなかった── この機械

- 先に書いた通道が主（大秤の車頭）。後の通道は補助（車尾）で枚数を減らす。
- 画像は<b>この機械にも後端の盤にも残さない</b>（後端はメモリに数分だけ）。読むのは後端。
- 命令の糸（relay.py）は待たせない: 通道ごとの糸を起こしてすぐ「受けた」と答える。
- ffmpeg は通道ごとに 1 本・{@code LIMIT} 秒で必ず殺す。次の「看车牌」が来たら前の撮影は止める（重ねない・事務所 PC は仕事にも使う）。
"""
from __future__ import annotations

import logging
import subprocess
import threading
from typing import Callable, Iterator

from .config import parse_look_cameras
from .relay import NET_ERRORS, RelayApi
from .yard import JPEG_EOI, JPEG_SOI, QUALITIES, FfmpegError, Grabber, YardCamera, rtsp_url, scrub

log = logging.getLogger("camera_agent.look")

# 秒。0.5 秒に 1 枚（大王 2026-12-01 問答卡「先读＋快拍一起做（推荐）」・旧 2 秒では 2 枚揃うまで 5 秒・揃わねば 13〜14 秒）。
# 後端が命令の引数 "gap=秒" で渡せば（YARD_LOOK_GAP）そちらを使う＝この機械に入らずに直せる
GAP = 0.5
GAP_MIN, GAP_MAX = 0.2, 5.0
# 最初の 1 枚をすぐ出す（fps フィルタは次の枠まで待つので 1 秒遅れる）。-threads:v 1 は mjpeg の溜め込みを無くす。
# probesize / analyzeduration は映像 1 本と分かっているので短くてよい。この組で最初の 1 枚が 4.4 秒→0.9 秒（2026-11-25 実 NVR・2/6 号機）


def pick(gap: float) -> str:
    return f"select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,{gap:g}),setpts=N/(FRAME_RATE*TB)"


def parse_look_arg(arg: str | None) -> tuple[list, float | None]:
    """後端の PLATE_LOOK 引数 → (通道, 間隔)。"2:0,0.1,1,0.9;7:0,0.25,1,0.75;gap=0.5" の形。
    gap は無くてよい（無ければ None）。どちらも形が悪ければ ValueError（撮らない）"""
    gap, rest = None, []
    for part in (p.strip() for p in (arg or "").split(";")):
        if part.startswith("gap="):
            try:
                gap = float(part[4:])
            except ValueError:
                raise ValueError("gap は秒の数") from None
            if not GAP_MIN <= gap <= GAP_MAX:
                raise ValueError(f"gap は {GAP_MIN}〜{GAP_MAX} 秒")
        elif part:
            rest.append(part)
    return parse_look_cameras(";".join(rest)), gap
PROBE = ["-probesize", "1000000", "-analyzeduration", "500000"]
SHOTS_MAIN = 5
SHOTS_SUB = 3
LIMIT = 25.0             # 1 通道の ffmpeg をこれ以上生かさない（後端は 30 秒で打ち切る）
MAX_BUFFER = 32 * 1024 * 1024   # 終わりの来ない JPEG（壊れた流れ）を溜め続けない
CHUNK = 64 * 1024


class JpegCutter:
    """image2pipe の流れを、届いた分だけ 1 枚ずつに分ける（{@code split_jpegs} の流し版）"""

    def __init__(self):
        self.buf = b""

    def feed(self, chunk: bytes) -> list[bytes]:
        self.buf += chunk
        out = []
        while True:
            s = self.buf.find(JPEG_SOI)
            if s < 0:
                self.buf = self.buf[-2:]
                return out
            e = self.buf.find(JPEG_EOI, s + 3)
            if e < 0:
                self.buf = self.buf[s:]
                if len(self.buf) > MAX_BUFFER:
                    raise FfmpegError("終わりの無い JPEG を受け取りました")
                return out
            out.append(self.buf[s:e + 2])
            self.buf = self.buf[e + 2:]


class LookStream:
    """主码流から ROI を原寸で切った JPEG を、撮れた順に 1 枚ずつ出す"""

    def __init__(self, ffmpeg: str, source: Callable[[int], str], grabber: Grabber, secrets: tuple[str, ...] = (),
                 popen: Callable[..., subprocess.Popen] = subprocess.Popen, limit: float = LIMIT):
        self.ffmpeg, self.source, self.grabber, self.secrets = ffmpeg, source, grabber, secrets
        self._popen, self.limit = popen, limit

    def args(self, cam: YardCamera, shots: int, gap: float = GAP) -> list:
        src = self.source(cam.channel)
        rtsp = ["-rtsp_transport", "tcp"] if src.startswith("rtsp://") else []
        return [self.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", *rtsp, *PROBE, "-i", src, "-an",
                "-vf", f"{pick(gap)},{cam.roi.crop_filter()}", "-frames:v", str(shots + 1), "-threads:v", "1",
                "-q:v", str(QUALITIES[0]), "-f", "image2pipe", "-c:v", "mjpeg", "-flush_packets", "1", "pipe:1"]

    def frames(self, cam: YardCamera, shots: int, stop: threading.Event, gap: float = GAP) -> Iterator[bytes]:
        try:
            proc = self._popen(self.args(cam, shots, gap), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except OSError:
            raise FfmpegError("ffmpeg が起動できません（CAMERA_FFMPEG）") from None
        tail: list[bytes] = []
        drain = threading.Thread(target=self._drain, args=(proc, tail), daemon=True)
        drain.start()
        over = threading.Event()
        done = threading.Event()

        def dog():
            # 黙って止まった RTSP では read が返ってこない。止めの合図・期限・読み終わりのどれかで ffmpeg を必ず終わらせる
            waited = 0.0
            while waited < self.limit and not done.is_set() and not stop.wait(0.1):
                waited += 0.1
            if waited >= self.limit and not done.is_set():
                over.set()
            if not done.is_set():
                self._kill(proc)

        threading.Thread(target=dog, daemon=True, name=f"look-dog-{cam.channel}").start()
        cut, n, last = JpegCutter(), 0, None
        try:
            while not stop.is_set():
                chunk = proc.stdout.read1(CHUNK)
                if not chunk:
                    break
                for jpeg in cut.feed(chunk):
                    if jpeg == last:        # ffmpeg が最初の 1 枚を 2 度出すことがある（読み取り代を二重に払わない）
                        continue
                    n, last = n + 1, jpeg
                    yield self.grabber.fit(jpeg)
                    if n >= shots or stop.is_set():
                        return
            if n == 0 and not stop.is_set():
                drain.join(1.0)
                if over.is_set():
                    raise FfmpegError(f"{self.limit:.0f} 秒待っても画像が来ませんでした")
                said = b"".join(tail).decode("utf-8", "replace").strip().splitlines()[-1:] or ["画像が出ませんでした"]
                raise FfmpegError(scrub(said[0], *self.secrets)[:300])
        finally:
            done.set()
            self._kill(proc)

    @staticmethod
    def _drain(proc, tail: list[bytes]) -> None:
        # 読まないと stderr の管が詰まって ffmpeg ごと止まる。残すのは末尾だけ
        try:
            for line in iter(proc.stderr.readline, b""):
                tail.append(line)
                del tail[:-5]
        except (OSError, ValueError):
            pass

    @staticmethod
    def _kill(proc) -> None:
        try:
            if proc.poll() is None:
                proc.kill()
            proc.wait(5)
        except (OSError, subprocess.TimeoutExpired):
            pass


class PlateLook:
    """命令 PLATE_LOOK の実行役。同時に走るのは 1 回だけ（次が来たら前を止める）"""

    def __init__(self, api: RelayApi, cams: tuple[YardCamera, ...],
                 frames: Callable[[YardCamera, int, threading.Event, float], Iterator[bytes]]):
        self.api, self.cams, self.frames = api, cams, frames
        self._lock = threading.Lock()
        self._stop: threading.Event | None = None

    def start(self, look_id: str, arg: str | None = None) -> str:
        """撮り始めて、撮る通道を主から順に返す（例 "2,6"）。待たない。
        後端が引数で通道を渡したら（app.yard.look.cameras・大王 11-30「必须后台静默操作」）そちらを使う＝この機械の設定を触らずに替えられる。
        引数が無ければ CAMERA_LOOK。どちらも無ければ ValueError（NVR に触らない）"""
        given, gap = parse_look_arg(arg)
        cams = tuple(given) or self.cams
        gap = GAP if gap is None else gap
        if not cams:
            raise ValueError("看车牌の通道がありません（後端の YARD_LOOK_CAMERAS か、この機械の CAMERA_LOOK）")
        with self._lock:
            if self._stop is not None:
                self._stop.set()
            self._stop = stop = threading.Event()
        for i, cam in enumerate(cams):
            threading.Thread(target=self._camera, args=(look_id, cam, SHOTS_MAIN if i == 0 else SHOTS_SUB, stop, gap),
                             daemon=True, name=f"look-{cam.channel}").start()
        return ",".join(str(c.channel) for c in cams)

    def close(self) -> None:
        with self._lock:
            if self._stop is not None:
                self._stop.set()

    def _camera(self, look_id: str, cam: YardCamera, shots: int, stop: threading.Event, gap: float) -> None:
        sent, error = 0, None
        stream = self.frames(cam, shots, stop, gap)
        try:
            for jpeg in stream:
                res = self.api.post_look_frame(look_id, cam.channel, jpeg)
                sent += 1
                # 後端がもう要らないと言ったら止める。答えが読めないときも止める（撮り続けない側へ倒す）
                if stop.is_set() or (res or {}).get("more") is not True:
                    break
        except FfmpegError as e:
            error = str(e)
        except NET_ERRORS as e:
            error = f"後端へ送れません: {type(e).__name__}"
        except Exception as e:  # noqa: BLE001 —— 1 台の想定外で、もう 1 台と後片付けを巻き込まない
            log.exception("%s: 看车牌で想定外の失敗: %s", cam.camera_id, type(e).__name__)
            error = f"想定外の失敗: {type(e).__name__}"
        finally:
            close = getattr(stream, "close", None)
            if close:
                close()
        if error:
            log.warning("%s: 看车牌で撮れませんでした: %s", cam.camera_id, error)
        else:
            log.info("%s: 看车牌 %d 枚", cam.camera_id, sent)
        try:
            self.api.post_json("/camera-agent/look-end",
                               {"id": look_id, "channel": cam.channel, "error": error[:300] if error else None})
        except NET_ERRORS as e:
            log.warning("%s: 看车牌の終わりを返せません: %s", cam.camera_id, type(e).__name__)


def make_plate_look(cfg, api: RelayApi) -> PlateLook:
    secrets = (cfg.nvr_password,)

    def source(ch: int) -> str:
        return rtsp_url(cfg.nvr_base, cfg.nvr_user, cfg.nvr_password, ch, 0, cfg.rtsp_port)

    grabber = Grabber(cfg.ffmpeg, source, secrets)
    return PlateLook(api, cfg.look_cameras, LookStream(cfg.ffmpeg, source, grabber, secrets).frames)
