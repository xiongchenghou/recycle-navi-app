"""「看车牌」（look.py）の試験: JPEG の流し切り・撮影の止め方・後端との往復・命令・設定・本物の ffmpeg。"""
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from camera_agent import look, yard
from camera_agent.config import Config, ConfigError
from camera_agent.look import JpegCutter, LookStream, PlateLook
from camera_agent.relay import RelayApi, RelayLoop, execute
from camera_agent.yard import FfmpegError, Grabber, YardCamera

FFMPEG = shutil.which("ffmpeg")
CAM2 = YardCamera.parse("WORK", "2:0,0,0.5,1")
CAM6 = YardCamera.parse("WORK", "6:0,0.5,1,0.5")
KEY = "a" * 40


def jpg(n: int) -> bytes:
    return b"\xff\xd8\xff" + bytes([n]) * 50 + b"\xff\xd9"


class JpegCutterTest(unittest.TestCase):
    def test_frames_come_out_as_soon_as_they_are_whole(self):
        c = JpegCutter()
        data = b"xx" + jpg(1) + jpg(2)
        out = []
        for i in range(0, len(data), 7):
            out += c.feed(data[i:i + 7])
        self.assertEqual(out, [jpg(1), jpg(2)])
        self.assertEqual(c.feed(jpg(3)[:20]), [])
        self.assertEqual(c.feed(jpg(3)[20:] + jpg(4)), [jpg(3), jpg(4)])

    def test_endless_jpeg_is_refused(self):
        old = look.MAX_BUFFER
        look.MAX_BUFFER = 1000
        try:
            c = JpegCutter()
            with self.assertRaises(FfmpegError):
                for _ in range(100):
                    c.feed(b"\xff\xd8\xff" + b"a" * 100)
        finally:
            look.MAX_BUFFER = old


class FakeProc:
    """ffmpeg の代役: chunks を順に出し、hang なら殺されるまで黙る"""

    def __init__(self, chunks=(), stderr=b"", hang=False):
        self.killed = threading.Event()
        self.stderr = io.BytesIO(stderr)
        outer, left = self, list(chunks)

        class Out:
            def read1(self, n):
                if left and not outer.killed.is_set():
                    return left.pop(0)
                if hang:
                    outer.killed.wait(10)
                return b""

        self.stdout = Out()

    def poll(self):
        return 0 if self.killed.is_set() else None

    def kill(self):
        self.killed.set()

    def wait(self, timeout=None):
        return 0


class NoGrab:
    def fit(self, jpeg):
        return jpeg


class LookStreamTest(unittest.TestCase):
    def stream(self, proc, limit=5.0, secrets=("pw",)):
        self.args = []

        def popen(args, **kw):
            self.args = args
            if isinstance(proc, Exception):
                raise proc
            return proc

        return LookStream("ffmpeg", lambda ch: f"rtsp://u:pw@h/{ch}", NoGrab(), secrets, popen, limit)

    def test_yields_up_to_shots_and_kills_ffmpeg(self):
        p = FakeProc([jpg(1) + jpg(2), jpg(3), jpg(4)], hang=True)
        self.assertEqual(list(self.stream(p).frames(CAM2, 3, threading.Event())), [jpg(1), jpg(2), jpg(3)])
        self.assertTrue(p.killed.is_set())
        self.assertIn("rtsp://u:pw@h/2", self.args)

    def test_the_doubled_first_frame_is_sent_once(self):
        p = FakeProc([jpg(1) + jpg(1) + jpg(2)])
        self.assertEqual(list(self.stream(p).frames(CAM2, 3, threading.Event())), [jpg(1), jpg(2)])

    def test_silent_stream_is_killed_at_the_limit(self):
        p = FakeProc(hang=True)
        t = time.monotonic()
        with self.assertRaisesRegex(FfmpegError, "待っても"):
            list(self.stream(p, limit=0.3).frames(CAM2, 3, threading.Event()))
        self.assertLess(time.monotonic() - t, 3)
        self.assertTrue(p.killed.is_set())

    def test_stop_signal_kills_a_silent_stream_without_an_error(self):
        p, stop = FakeProc([jpg(1)], hang=True), threading.Event()
        threading.Timer(0.2, stop.set).start()
        self.assertEqual(list(self.stream(p).frames(CAM2, 3, stop)), [jpg(1)])
        self.assertTrue(p.killed.is_set())

    def test_caller_that_stops_early_leaves_no_ffmpeg(self):
        p = FakeProc([jpg(1), jpg(2)], hang=True)
        g = self.stream(p).frames(CAM2, 5, threading.Event())
        next(g)
        g.close()
        self.assertTrue(p.killed.is_set())

    def test_no_picture_reports_ffmpegs_last_line_without_the_password(self):
        p = FakeProc(stderr=b"noise\nrtsp://u:pw@h/2: 401 Unauthorized pw\n")
        with self.assertRaises(FfmpegError) as e:
            list(self.stream(p).frames(CAM2, 3, threading.Event()))
        self.assertIn("401", str(e.exception))
        self.assertNotIn("pw", str(e.exception))

    def test_missing_ffmpeg(self):
        with self.assertRaisesRegex(FfmpegError, "起動できません"):
            list(self.stream(FileNotFoundError("x")).frames(CAM2, 3, threading.Event()))


class FakeBackend:
    """look-frame / look-end だけ答える。more は通道ごとに「何枚目まで True を返すか」"""

    def __init__(self, more=None, frame_code=200):
        self.frames: list[tuple[str, int, bytes]] = []
        self.ends: list[dict] = []
        self.results: list[dict] = []
        self.queue: list[dict] = []
        self.end_seen = threading.Semaphore(0)
        fake, lock = self, threading.Lock()
        more = more or {}

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                data = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                u = urllib.parse.urlsplit(self.path)
                q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                code, obj = 404, {}
                with lock:
                    if self.headers.get("X-Camera-Key") != KEY:
                        code, obj = 403, {}
                    elif u.path == "/api/camera-agent/look-frame":
                        ch = int(q["channel"])
                        fake.frames.append((q["id"], ch, data))
                        n = sum(1 for f in fake.frames if f[1] == ch)
                        code, obj = frame_code, {"more": n < more.get(ch, 99)}
                    elif u.path == "/api/camera-agent/look-end":
                        fake.ends.append(json.loads(data))
                        code, obj = 200, {"accepted": True}
                    elif u.path == "/api/camera-agent/commands":
                        code, obj = 200, {"command": fake.queue.pop(0) if fake.queue else None}
                    elif u.path == "/api/camera-agent/command-result":
                        fake.results.append(json.loads(data))
                        code, obj = 200, {"accepted": True}
                body = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                if u.path.endswith("look-end"):
                    fake.end_seen.release()

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def api(self):
        return RelayApi(f"http://127.0.0.1:{self.httpd.server_address[1]}/api", KEY)

    def wait_ends(self, n):
        for _ in range(n):
            assert self.end_seen.acquire(timeout=5), "look-end が来ない"

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class PlateLookTest(unittest.TestCase):
    def back(self, **kw):
        b = FakeBackend(**kw)
        self.addCleanup(b.close)
        return b

    def shots(self, cam, n, stop, gap=None):
        for i in range(n):
            yield jpg(cam.channel * 10 + i)

    def test_both_cameras_send_their_shots_and_say_they_are_done(self):
        b = self.back()
        self.assertEqual(PlateLook(b.api, (CAM2, CAM6), self.shots).start("L1"), "2,6")
        b.wait_ends(2)
        self.assertEqual(sorted(f[1] for f in b.frames), [2] * look.SHOTS_MAIN + [6] * look.SHOTS_SUB)
        self.assertTrue(all(f[0] == "L1" for f in b.frames))
        self.assertEqual([f[2] for f in b.frames if f[1] == 6], [jpg(60), jpg(61), jpg(62)])
        self.assertEqual(sorted((e["id"], e["channel"], e["error"]) for e in b.ends), [("L1", 2, None), ("L1", 6, None)])

    def test_a_camera_stops_when_the_backend_needs_no_more(self):
        b = self.back(more={2: 2})
        PlateLook(b.api, (CAM2,), self.shots).start("L1")
        b.wait_ends(1)
        self.assertEqual(len(b.frames), 2)

    def test_an_unreadable_answer_also_stops(self):
        b = self.back(frame_code=404)
        PlateLook(b.api, (CAM2,), self.shots).start("L1")
        b.wait_ends(1)
        self.assertEqual(len(b.frames), 1)
        self.assertIn("後端へ送れません", b.ends[0]["error"])

    def test_one_broken_camera_does_not_take_the_other_down(self):
        def frames(cam, n, stop, gap=None):
            if cam.channel == 2:
                raise FfmpegError("401")
            yield jpg(1)

        b = self.back()
        PlateLook(b.api, (CAM2, CAM6), frames).start("L1")
        b.wait_ends(2)
        self.assertEqual({e["channel"]: e["error"] for e in b.ends}, {2: "401", 6: None})

    def test_unexpected_failure_still_ends_and_hides_the_text(self):
        def frames(cam, n, stop, gap=None):
            raise RuntimeError("rtsp://u:pw@h")
            yield

        b = self.back()
        with self.assertLogs("camera_agent.look", "ERROR"):
            PlateLook(b.api, (CAM2,), frames).start("L1")
            b.wait_ends(1)
        self.assertEqual(b.ends[0]["error"], "想定外の失敗: RuntimeError")

    def test_the_next_look_stops_the_running_one(self):
        started = threading.Event()

        def frames(cam, n, stop, gap=None):
            started.set()
            yield jpg(1)
            stop.wait(5)
            if not stop.is_set():
                yield jpg(2)

        b = self.back()
        p = PlateLook(b.api, (CAM2,), frames)
        p.start("L1")
        self.assertTrue(started.wait(2))
        t = time.monotonic()
        p.start("L2")
        b.wait_ends(1)
        self.assertLess(time.monotonic() - t, 3)
        self.assertEqual(b.ends[0]["id"], "L1")
        p.close()
        b.wait_ends(1)
        self.assertEqual(b.ends[1]["id"], "L2")

    def test_command_answers_at_once_with_the_channels(self):
        b = self.back()
        b.queue.append({"id": "L9", "command": "PLATE_LOOK", "channel": None, "arg": None})
        self.assertTrue(RelayLoop(b.api, None, None, PlateLook(b.api, (CAM2, CAM6), self.shots)).once())
        self.assertEqual((b.results[0]["id"], b.results[0]["ok"], b.results[0]["detail"]), ("L9", True, "2,6"))
        b.wait_ends(2)

    def test_command_without_relay_is_refused(self):
        ok, detail, jpeg = execute({"id": "x", "command": "PLATE_LOOK", "channel": None, "arg": None}, None, None)
        self.assertEqual((ok, jpeg), (False, None))
        self.assertIn("看车牌", detail)

    # 後端が通道を渡す（YARD_LOOK_CAMERAS・大王 11-30「必须后台静默操作」）＝事務所 PC の設定を触らずに替えられる
    def test_backend_channels_win_over_the_local_setting(self):
        b = self.back()
        b.queue.append({"id": "L9", "command": "PLATE_LOOK", "channel": None, "arg": "7:0,0.25,1,0.75;2:0,0.1,1,0.9"})
        self.assertTrue(RelayLoop(b.api, None, None, PlateLook(b.api, (CAM2, CAM6), self.shots)).once())
        self.assertEqual((b.results[0]["ok"], b.results[0]["detail"]), (True, "7,2"))
        b.wait_ends(2)
        self.assertEqual({e["channel"] for e in b.ends}, {7, 2})

    def test_backend_channels_work_without_any_local_setting(self):
        b = self.back()
        b.queue.append({"id": "L9", "command": "PLATE_LOOK", "channel": None, "arg": "2:0,0.1,1,0.9"})
        self.assertTrue(RelayLoop(b.api, None, None, PlateLook(b.api, (), self.shots)).once())
        self.assertEqual((b.results[0]["ok"], b.results[0]["detail"]), (True, "2"))
        b.wait_ends(1)

    def test_no_channels_anywhere_is_refused_without_shooting(self):
        calls = []
        ok, detail, _ = execute({"id": "x", "command": "PLATE_LOOK", "channel": None, "arg": None}, None, None,
                                PlateLook(None, (), lambda *a: calls.append(a) or iter(())))
        self.assertFalse(ok)
        self.assertIn("通道がありません", detail)
        self.assertEqual(calls, [])

    # 撮る間隔（大王 12-01「先读＋快拍一起做」）: 既定 0.5 秒・後端が "gap=秒" で替えられる
    def gaps_used(self, arg, cams=(CAM2,)):
        got = []

        def frames(cam, n, stop, gap):
            got.append(gap)
            yield jpg(1)

        b = self.back()
        b.queue.append({"id": "L9", "command": "PLATE_LOOK", "channel": None, "arg": arg})
        self.assertTrue(RelayLoop(b.api, None, None, PlateLook(b.api, cams, frames)).once())
        b.wait_ends(len(got) or 1)
        return b, got

    def test_shoots_every_half_second_by_default(self):
        _, got = self.gaps_used(None)
        self.assertEqual(got, [0.5])
        self.assertEqual(look.GAP, 0.5)

    def test_backend_gap_wins_and_keeps_the_local_channels(self):
        b, got = self.gaps_used("gap=1.5")
        self.assertEqual((b.results[0]["ok"], b.results[0]["detail"]), (True, "2"))
        self.assertEqual(got, [1.5])

    def test_backend_gap_together_with_backend_channels(self):
        b, got = self.gaps_used("2:0,0.1,1,0.9;7:0,0.25,1,0.75;gap=0.3", cams=())
        self.assertEqual(b.results[0]["detail"], "2,7")
        self.assertEqual(sorted(got), [0.3, 0.3])

    def test_bad_gap_is_refused_without_shooting(self):
        calls = []
        p = PlateLook(None, (CAM2,), lambda *a: calls.append(a) or iter(()))
        for arg in ("gap=0.1", "gap=6", "gap=x", "gap=", "2:0,0,1,1;gap=0"):
            ok, _, _ = execute({"id": "x", "command": "PLATE_LOOK", "channel": None, "arg": arg}, None, None, p)
            self.assertFalse(ok, arg)
        self.assertEqual(calls, [])

    def test_the_gap_reaches_ffmpeg(self):
        st = LookStream("ffmpeg", lambda ch: "rtsp://h/x", None)
        vf = lambda a: a[a.index("-vf") + 1]
        self.assertIn("prev_selected_t\\,0.5)", vf(st.args(CAM2, 5)))
        self.assertIn("prev_selected_t\\,2)", vf(st.args(CAM2, 5, 2)))

    def test_bad_backend_channels_are_refused_without_shooting(self):
        calls = []
        p = PlateLook(None, (CAM2,), lambda *a: calls.append(a) or iter(()))
        for arg in ("9:0,0,1,1", "2:0,0,1,1;2:0,0,1,1", "2:0,0,1,1;6:0,0,1,1;7:0,0,1,1", "x"):
            ok, _, _ = execute({"id": "x", "command": "PLATE_LOOK", "channel": None, "arg": arg}, None, None, p)
            self.assertFalse(ok, arg)
        self.assertEqual(calls, [])


class LookConfigTest(unittest.TestCase):
    BASE = {"CAMERA_NVR_BASE": "http://192.168.10.102", "CAMERA_NVR_USER": "u", "CAMERA_NVR_PASSWORD": "pw-SECRET-123",
            "CAMERA_STORE_DIR": "C:\\x", "CAMERA_VIEW_KEY": "k" * 32,
            "CAMERA_ALLOWED_ORIGINS": "https://app.recycle-navi.co.jp",
            "CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api", "CAMERA_AGENT_KEY": KEY}

    def test_off_by_default(self):
        self.assertEqual(Config.from_env(self.BASE).look_cameras, ())

    def test_order_is_kept(self):
        c = Config.from_env({**self.BASE, "CAMERA_LOOK": "6:0,0,1,1; 2:0.234,0.046,0.443,0.954"})
        self.assertEqual([x.channel for x in c.look_cameras], [6, 2])
        self.assertEqual(c.look_cameras[1].roi.x, 0.234)

    def test_example_value_is_accepted(self):
        here = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "deploy/windows/camera-agent.env.example")
        with open(here, encoding="utf-8") as f:
            line = next(x for x in f if x.startswith("# 例 CAMERA_LOOK="))
        c = Config.from_env({**self.BASE, "CAMERA_LOOK": line.split("CAMERA_LOOK=")[1].split(" ")[0].strip()})
        self.assertEqual([x.channel for x in c.look_cameras], [2, 6])

    def test_bad_settings_stop_at_startup(self):
        no_relay = {k: v for k, v in self.BASE.items() if k not in ("CAMERA_RELAY_URL", "CAMERA_AGENT_KEY")}
        for env in [{**self.BASE, "CAMERA_LOOK": "2:0,0,1,1;2:0,0,1,1"}, {**self.BASE, "CAMERA_LOOK": "9:0,0,1,1"},
                    {**self.BASE, "CAMERA_LOOK": "2:0,0,1,1;6:0,0,1,1;7:0,0,1,1"}, {**self.BASE, "CAMERA_LOOK": "2"},
                    {**no_relay, "CAMERA_LOOK": "2:0,0,1,1"}]:
            with self.assertRaises(ConfigError, msg=env.get("CAMERA_LOOK")):
                Config.from_env(env)


@unittest.skipUnless(FFMPEG, "ffmpeg が無い")
class RealFfmpegLookTest(unittest.TestCase):
    """本物の ffmpeg で 2 秒に 1 枚・ROI を原寸で切れるか。設定ごと make_plate_look の経路を通す"""

    def test_crops_at_native_size_every_two_seconds(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        v = os.path.join(d, "v.mp4")
        subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                        "testsrc2=size=1280x720:rate=10:duration=7", "-pix_fmt", "yuv420p", v], check=True)
        src = lambda ch: v
        got = list(LookStream(FFMPEG, src, Grabber(FFMPEG, src)).frames(CAM2, 5, threading.Event(), 2))
        self.assertEqual(len(got), 4)                        # 0・2・4・6 秒
        self.assertEqual(len(set(got)), 4)
        from tests.test_yard import jpeg_size
        self.assertTrue(all(jpeg_size(j) == (640, 720) for j in got))
        self.assertTrue(all(len(j) <= yard.MAX_IMAGE_BYTES for j in got))

    def test_half_second_gives_more_frames_from_the_same_seconds(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d)
        v = os.path.join(d, "v.mp4")
        subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                        "testsrc2=size=1280x720:rate=10:duration=3", "-pix_fmt", "yuv420p", v], check=True)
        src = lambda ch: v
        got = list(LookStream(FFMPEG, src, Grabber(FFMPEG, src)).frames(CAM2, 5, threading.Event()))
        self.assertEqual(len(got), 5)                        # 0・0.5・1・1.5・2 秒（旧 2 秒なら 2 枚）
        self.assertEqual(len(set(got)), 5)

    def test_make_plate_look_reads_the_main_stream_of_the_settings(self):
        cfg = Config.from_env({**LookConfigTest.BASE, "CAMERA_LOOK": "2:0,0,1,1"})
        p = look.make_plate_look(cfg, RelayApi(cfg.relay_url, KEY))
        args = p.frames.__self__.args(p.cams[0], 5)
        src = args[args.index("-i") + 1]
        self.assertIn("channel=2", src)
        self.assertIn("subtype=0", src)
        self.assertIn("tcp", args)


if __name__ == "__main__":
    unittest.main()
