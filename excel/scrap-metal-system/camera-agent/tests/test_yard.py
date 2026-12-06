"""来車の写真（裁定 262〔仮番〕）: ROI・引き金・ffmpeg で 4K を切る・後端の契約・送り直し・控え・設定。

ffmpeg の試験は本物の ffmpeg で 4K の試験映像を作って切る（無い機械では飛ばす）。
"""
import base64
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.error
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from camera_agent import yard
from camera_agent.config import Config, ConfigError
from camera_agent.yard import (JST, ArriveTrigger, BurstTrigger, FfmpegError, Grabber, HourlyCap, LocalKeep, Roi, SettleTrigger,
                               Uploader, Watcher, YardApi, YardCamera, YardService, build_event, burst_offsets, rtsp_url, scrub, split_jpegs)

FFMPEG = shutil.which("ffmpeg")
N = yard.SAMPLE_W * yard.SAMPLE_H
EMPTY = bytes([40]) * N


def with_block(base: bytes, start: int, length: int, value: int = 220) -> bytes:
    b = bytearray(base)
    b[start:start + length] = bytes([value]) * length
    return bytes(b)


def jpeg_size(j: bytes) -> tuple[int, int]:
    """SOF0〜SOF2 から (幅, 高さ)"""
    i = 2
    while i < len(j):
        marker, seg = j[i + 1], int.from_bytes(j[i + 2:i + 4], "big")
        if marker in (0xC0, 0xC1, 0xC2):
            return int.from_bytes(j[i + 7:i + 9], "big"), int.from_bytes(j[i + 5:i + 7], "big")
        i += 2 + seg
    raise AssertionError("SOF が無い")


class RoiTest(unittest.TestCase):
    def test_parse_and_forms(self):
        r = Roi.parse(" 0.30, 0.40 ,0.40,0.35")
        self.assertEqual(r.crop_filter(), "crop=iw*0.4000:ih*0.3500:iw*0.3000:ih*0.4000")
        self.assertEqual(r.rect(), "0.300,0.400,0.400,0.350")
        self.assertLessEqual(len(Roi(0.123456, 0.123456, 0.876544, 0.876544).rect()), 40)  # 後端 roi_rect VARCHAR(40)

    def test_bad_roi_is_refused(self):
        for bad in ("0.3,0.4,0.4", "a,b,c,d", "0.7,0.1,0.4,0.2", "0.1,0.1,0.01,0.5", "-0.1,0,0.5,0.5",
                    "nan,0,0.5,0.5", "0,0,inf,0.5"):
            with self.assertRaises(ValueError, msg=bad):
                Roi.parse(bad)

    def test_camera(self):
        c = YardCamera.parse("GATE", "4:0,0,1,1")
        self.assertEqual((c.channel, c.camera_id, c.zone), (4, "nvr-ch4", "GATE"))
        for bad in ("0.1,0.1,0.5,0.5", "9:0,0,1,1", "x:0,0,1,1"):
            with self.assertRaises(ValueError):
                YardCamera.parse("WORK", bad)
        with self.assertRaises(ValueError):
            YardCamera.parse("WAITING", "4:0,0,1,1")


class SecretTest(unittest.TestCase):
    def test_rtsp_url_quotes_and_scrub_hides(self):
        url = rtsp_url("http://192.168.10.102", "navi_view", "p@ss:w/rd", 4, 0)
        self.assertEqual(url, "rtsp://navi_view:p%40ss%3Aw%2Frd@192.168.10.102:554/cam/realmonitor?channel=4&subtype=0")
        msg = f"{url}: Connection refused / raw p@ss:w/rd"
        out = scrub(msg, "p@ss:w/rd")
        self.assertNotIn("p@ss", out)
        self.assertNotIn("p%40ss", out)
        self.assertIn("rtsp://***@192.168.10.102", out)

    def test_grabber_error_never_carries_the_password(self):
        def boom(args, stdin, timeout):
            raise FfmpegError(f"ffmpeg 終了コード 1: {args[args.index('-i') + 1]}: 401 Unauthorized")
        g = Grabber("ffmpeg", lambda ch: rtsp_url("http://10.0.0.1", "u", "s3cret-pw", ch, 0), ("s3cret-pw",), runner=boom)
        with self.assertRaises(FfmpegError) as cm:
            g.grab(YardCamera.parse("GATE", "4:0,0,1,1"))
        self.assertNotIn("s3cret-pw", str(cm.exception))


class ThumbTest(unittest.TestCase):
    def test_narrows_until_it_fits(self):
        widths = []

        def runner(args, stdin, timeout):
            w = int(args[args.index("-vf") + 1].split("=")[1].split(":")[0])
            widths.append(w)
            return b"\xff\xd8\xff" + b"x" * (30_000 if w > 200 else 10_000)
        g = Grabber("ffmpeg", lambda ch: "x", runner=runner)
        self.assertEqual(len(g.thumb(b"\xff\xd8\xffj")), 10_003)
        self.assertEqual(widths, [320, 240, 160])

    def test_never_too_big(self):
        g = Grabber("ffmpeg", lambda ch: "x", runner=lambda a, s, t: b"\xff\xd8\xff" + b"x" * 30_000)
        with self.assertRaises(FfmpegError):
            g.thumb(b"\xff\xd8\xffj")


class SplitTest(unittest.TestCase):
    def test_split(self):
        a, b = b"\xff\xd8\xff\xe0aaa\xff\xd9", b"\xff\xd8\xff\xdbbbbb\xff\xd9"
        self.assertEqual(split_jpegs(b"junk" + a + b + b"\xff\xd8\xff tail-without-eoi"), [a, b])
        self.assertEqual(split_jpegs(b""), [])


class ArriveTriggerTest(unittest.TestCase):
    def feed(self, trig, frames, t0=0.0, dt=0.25):
        return [(t0 + i * dt, trig.feed(f, t0 + i * dt)) for i, f in enumerate(frames)]

    def test_fires_once_per_arrival(self):
        trig = ArriveTrigger(gap=20)
        moving = [with_block(EMPTY, (i * 300) % N, 600) for i in range(12)]   # 3 秒動き続ける
        hits = [t for t, h in self.feed(trig, [EMPTY] * 4 + moving) if h]
        self.assertEqual(len(hits), 1)
        self.assertAlmostEqual(hits[0], 1.25)    # 動いた 2 枚目（0.5 秒続いた所）

    def test_a_forklift_working_for_a_minute_fires_once(self):
        # 動きが止まないうちは、gap を過ぎても次を出さない（止んで 3 秒経ってから次の車）
        trig = ArriveTrigger(gap=20)
        busy = [with_block(EMPTY, (i * 300) % N, 600) for i in range(240)]   # 60 秒
        self.assertEqual(sum(1 for _, h in self.feed(trig, busy) if h), 1)

    def test_still_scene_never_fires(self):
        self.assertFalse(any(h for _, h in self.feed(ArriveTrigger(), [EMPTY] * 40)))

    def test_next_car_after_quiet_and_gap(self):
        trig = ArriveTrigger(gap=20, quiet=3)
        car = [with_block(EMPTY, (i * 300) % N, 600) for i in range(8)]
        first = self.feed(trig, [EMPTY] * 2 + car + [EMPTY] * 20)                      # 0〜7.5 秒
        soon = self.feed(trig, car, t0=10.0)                                          # 静まったが 20 秒経っていない
        later = self.feed(trig, [EMPTY] * 20 + car, t0=25.0)
        self.assertEqual(sum(1 for _, h in first if h), 1)
        self.assertEqual(sum(1 for _, h in soon if h), 0)
        self.assertEqual(sum(1 for _, h in later if h), 1)


class SettleTriggerTest(unittest.TestCase):
    def run_frames(self, frames, dt=0.25):
        trig = SettleTrigger(settle=3, min_move=1.5, scene=0.08)
        return [h for i, f in enumerate(frames) if (h := trig.feed(f, i * dt))]

    def test_truck_stops_on_the_scale(self):
        truck = with_block(EMPTY, 0, N // 2)          # 停まった車＝半分が変わる
        driving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]   # 2.5 秒動く
        hits = self.run_frames([EMPTY] * 8 + driving + [truck] * 16)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["trigger"], "SETTLE")
        self.assertGreaterEqual(hits[0]["scene"], 0.4)

    def test_someone_walks_through_and_scene_is_the_same(self):
        walking = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        self.assertEqual(self.run_frames([EMPTY] * 8 + walking + [EMPTY] * 16), [])

    def test_a_flicker_is_not_a_truck(self):
        truck = with_block(EMPTY, 0, N // 2)
        flick = [with_block(EMPTY, 0, 900)] * 1 + [with_block(EMPTY, 1000, 900)]   # 0.5 秒だけ
        self.assertEqual(self.run_frames([EMPTY] * 8 + flick + [truck] * 16), [])

    # ── 停まったままの車をもう一度撮る（2026-11-23・後端の多数決に票を足す）──

    def dwell_run(self, after_stop, dt=0.25, dwell=(60.0,)):
        trig = SettleTrigger(settle=3, min_move=1.5, scene=0.08, dwell=dwell)
        truck = with_block(EMPTY, 0, N // 2)
        driving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        frames = [EMPTY] * 8 + driving + after_stop(truck)
        return [(i * dt, h) for i, f in enumerate(frames) if (h := trig.feed(f, i * dt))]

    def test_parked_truck_is_shot_again_once_after_a_minute(self):
        hits = self.dwell_run(lambda truck: [truck] * (4 * 200))     # 200 秒停まったまま
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE", "DWELL"])
        settle_t, dwell_t = hits[0][0], hits[1][0]
        self.assertGreaterEqual(dwell_t - settle_t, 60)
        self.assertLess(dwell_t - settle_t, 61)
        self.assertEqual(hits[1][1]["n"], 1)

    def test_no_second_shot_when_the_truck_already_left(self):
        leaving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(6)]   # 1.5 秒で走り去る
        hits = self.dwell_run(lambda truck: [truck] * 40 + leaving + [EMPTY] * (4 * 120))
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE"], "出て行った後の空の場所は撮らない")

    def test_next_truck_after_one_left_is_shot(self):
        leaving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(6)]
        other = with_block(EMPTY, N // 4, N // 2)
        coming = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        hits = self.dwell_run(lambda truck: [truck] * 40 + leaving + [EMPTY] * 40 + coming + [other] * 40)
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE", "SETTLE"])

    def test_unloading_resettle_keeps_the_empty_scene(self):
        # Codex #1830: 来る→荷下ろしで形が変わって再び停まる→出て行く→次の車。空の基準を荷下ろし後の画で上書きすると、
        # 出て行く時に撮り、次の車を「出て行った」と見て撮らない
        moving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        def after(truck):
            unloaded = with_block(truck, N // 2, N // 4)          # 荷台が空になって形が変わった
            other = with_block(EMPTY, N // 4, N // 2)
            return ([truck] * 40 + moving + [unloaded] * 40 + moving[:6] + [EMPTY] * 40
                    + moving + [other] * 40)
        hits = self.dwell_run(after)
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE", "SETTLE", "SETTLE"],
                         "到着・荷下ろし後の再停止・次の車は撮り、出て行った空の場所は撮らない")

    def test_dwell_waits_until_unloading_stops(self):
        # 予定の 60 秒に荷下ろしで動いていれば、止まるまで待ってから撮る（ぶれた画で票を入れない）
        def after(truck):
            busy = [with_block(truck, N // 2 + (i * 250) % (N // 2 - 900), 900) for i in range(4 * 30)]
            return [truck] * (4 * 50) + busy + [truck] * (4 * 20)
        hits = self.dwell_run(after)
        self.assertEqual([h["trigger"] for _, h in hits][:2], ["SETTLE", "DWELL"])
        self.assertGreaterEqual(hits[1][0] - hits[0][0], 80)

    def test_dwell_gives_up_when_it_never_stops(self):
        def after(truck):
            busy = [with_block(truck, N // 2 + (i * 250) % (N // 2 - 900), 900) for i in range(4 * 200)]
            return [truck] * (4 * 50) + busy + [truck] * (4 * 10)
        hits = self.dwell_run(after)
        self.assertNotIn("DWELL", [h["trigger"] for _, h in hits])

    def test_dwell_can_be_turned_off(self):
        hits = self.dwell_run(lambda truck: [truck] * (4 * 200), dwell=())
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE"])

    def test_quiet_departure_forgets_the_truck_so_the_next_one_is_shot_again(self):
        # 動きの閾値に届かないままゆっくり景色が「来る前」へ戻った（静かに出て行った）。基準を持ち続けると、
        # 次の車を「居る間の再停止」と見て、もう 1 回撮る予定を立てない
        step = int(N * 0.03)                                   # 1 枚ごとに 3%（MOVING 未満・STILL 以上）
        fade = [with_block(EMPTY, k * step, N // 2 - k * step) for k in range(1, (N // 2) // step + 1)]
        coming = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        other = with_block(EMPTY, N // 4, N // 2)
        hits = self.dwell_run(lambda truck: [truck] * 40 + fade + [EMPTY] * (4 * 100) + coming + [other] * (4 * 100))
        self.assertEqual([h["trigger"] for _, h in hits], ["SETTLE", "SETTLE", "DWELL"],
                         "静かに出て行った後の次の車も、到着と 1 分後の 2 回撮る")

    def test_empty_scene_older_than_an_hour_is_not_trusted(self):
        # 夕方に照明が変わり、出て行くのを「来る前と同じ景色」と見られなかった。1 時間より古い空の景色は捨て、
        # 次の車を新しい来車として扱う（到着と 1 分後の 2 回）
        trig = SettleTrigger(settle=3, min_move=1.5, scene=0.08, dwell=(60.0,))
        dark = bytes([5]) * N
        driving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        leaving = [with_block(dark, (i * 250) % N, 900) for i in range(6)]
        frames = [(i * 0.25, f) for i, f in enumerate([EMPTY] * 8 + driving + [with_block(EMPTY, 0, N // 2)] * 40
                                                       + leaving + [dark] * 40)]
        t = frames[-1][0]
        frames += [(t + 30.0 * k, dark) for k in range(1, 130)]               # 約 65 分なにも来ない
        t = frames[-1][0]
        coming = [with_block(dark, (i * 250) % N, 900) for i in range(10)]
        truck2 = with_block(dark, 0, N // 2)
        frames += [(t + 0.25 * (k + 1), f) for k, f in enumerate([dark] * 8 + coming + [truck2] * (4 * 100))]
        start2 = t
        hits = [(at, h) for at, f in frames if (h := trig.feed(f, at))]
        self.assertEqual([h["trigger"] for at, h in hits if at > start2], ["SETTLE", "DWELL"])


class HourlyCapTest(unittest.TestCase):
    def test_cap(self):
        cap = HourlyCap(2)
        self.assertEqual([cap.allow(t) for t in (0, 10, 20, 3599, 3600, 3611)], [True, True, False, False, True, True])


class FakeBackend:
    """/yard-agent/events と心跳を受ける。answers に返す番号を順に積む（尽きたら 200）"""

    def __init__(self):
        self.answers: list[int] = []
        self.got: list[tuple[str, dict, str]] = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                outer.got.append((self.path, body, self.headers.get("X-Yard-Key")))
                code = outer.answers.pop(0) if outer.answers else 200
                if code == 200 and not body.get("frames") and self.path.endswith("/events"):
                    data = b'{"code":"FRAMES_REQUIRED"}'      # 後端 requireFrames と同じ（鍵は通った）
                    code = 400
                elif code == 200:
                    data = json.dumps({"eventId": len(outer.got), "duplicate": False}).encode()
                else:
                    data = b'{"code":"X"}'
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.httpd.server_port}/api"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def tiny_event(key="k1"):
    cam = YardCamera.parse("GATE", "4:0,0,1,1")
    return build_event(cam, "a/ch4", datetime(2026, 11, 11, 9, 0, tzinfo=JST), [b"\xff\xd8\xffJ\xff\xd9"],
                       [b"\xff\xd8\xffT\xff\xd9"], {"trigger": "ARRIVE"}, event_key=key)


class UploaderTest(unittest.TestCase):
    def setUp(self):
        self.be = FakeBackend()
        self.now = 0.0
        self.up = Uploader(YardApi(self.be.base, "yard-key-xyz", timeout=5), clock=lambda: self.now)

    def tearDown(self):
        self.be.close()

    def test_sent_with_key(self):
        self.up.put(tiny_event())
        self.assertTrue(self.up.once())
        path, body, key = self.be.got[0]
        self.assertEqual((path, key, self.up.pending(), self.up.sent), ("/api/yard-agent/events", "yard-key-xyz", 0, 1))
        self.assertEqual(body["eventKey"], "k1")

    def test_server_error_is_retried_with_the_same_key(self):
        self.be.answers = [503]
        self.up.put(tiny_event("same"))
        self.assertFalse(self.up.once())
        self.assertEqual(self.up.pending(), 1)
        self.assertTrue(self.up.once())
        self.assertEqual([b["eventKey"] for _, b, _ in self.be.got], ["same", "same"])

    def test_wrong_key_is_kept_not_dropped(self):
        self.be.answers = [403]
        self.up.put(tiny_event())
        self.assertFalse(self.up.once())
        self.assertEqual((self.up.pending(), self.up.dropped), (1, 0))

    def test_bad_shape_is_dropped(self):
        self.be.answers = [400]
        self.up.put(tiny_event())
        self.assertTrue(self.up.once())
        self.assertEqual((self.up.pending(), self.up.dropped), (0, 1))

    def test_gives_up_after_an_hour(self):
        self.be.answers = [503, 503]
        self.up.put(tiny_event())
        self.assertFalse(self.up.once())
        self.now = 3601
        self.assertTrue(self.up.once())
        self.assertEqual((self.up.pending(), self.up.dropped), (0, 1))

    def test_queue_is_bounded(self):
        for i in range(Uploader.MAX_QUEUE + 3):
            self.up.put(tiny_event(f"k{i}"))
        self.assertEqual((self.up.pending(), self.up.dropped), (Uploader.MAX_QUEUE, 3))

    def test_check_key(self):
        ok, text = yard.check_key(self.be.base, "k")
        self.assertTrue(ok, text)
        self.be.answers = [403]
        ok, text = yard.check_key(self.be.base, "k")
        self.assertFalse(ok)
        self.assertIn("YARD_AGENT_KEY", text)


class ContractTest(unittest.TestCase):
    """後端 YardAgentController.EventRequest / YardVehicleEventService の上限に合わせる"""

    def test_event_shape(self):
        cam = YardCamera.parse("WORK", "2:0.1,0.2,0.3,0.4")
        ev = build_event(cam, "camera-agent@PC/ch2", datetime(2026, 11, 11, 0, 30, tzinfo=JST),
                         [b"\xff\xd8\xff1\xff\xd9", b"\xff\xd8\xff2\xff\xd9"], [b"t1", b"t2"], {"trigger": "SETTLE"})
        self.assertEqual(set(ev), {"eventKey", "agentId", "cameraId", "zone", "capturedAt", "source", "lowLight",
                                   "motionJson", "roiRect", "frames"})
        self.assertLessEqual(len(ev["eventKey"]), 36)
        self.assertEqual(ev["capturedAt"], "2026-11-11T00:30:00")       # JST の壁時計（後端は LocalDateTime）
        self.assertEqual((ev["zone"], ev["cameraId"], ev["source"]), ("WORK", "nvr-ch2", "AGENT"))
        self.assertEqual([f["position"] for f in ev["frames"]], [1, 2])
        self.assertEqual(base64.b64decode(ev["frames"][1]["imageBase64"]), b"\xff\xd8\xff2\xff\xd9")
        self.assertTrue(all(f["mime"] == f["thumbMime"] == "image/jpeg" for f in ev["frames"]))
        self.assertEqual(json.loads(ev["motionJson"]), {"trigger": "SETTLE"})

    def test_capturedAt_is_jst_even_from_utc(self):
        ev = build_event(YardCamera.parse("GATE", "4:0,0,1,1"), "a", datetime(2026, 11, 10, 15, 30, tzinfo=yard.timezone.utc),
                         [b"j"], [b"t"], {})
        self.assertEqual(ev["capturedAt"], "2026-11-11T00:30:00")

    def test_agent_id_is_per_camera_and_fits(self):
        self.assertTrue(yard.agent_id(4).endswith("/ch4"))
        self.assertLessEqual(len(yard.agent_id(2)), 64)


class BurstTriggerTest(unittest.TestCase):
    """大秤の連写（2026-11-25）: 止まらなくても撮る・空に戻ったら止める"""
    TRUCK = with_block(EMPTY, 0, N // 2)
    DRIVE = [with_block(EMPTY, (i * 250) % (N - 1500), 1500) for i in range(10)]

    def run_frames(self, frames, offsets=(2, 5, 10, 20), dt=0.25):
        trig = BurstTrigger(offsets)
        return [(i * dt, h) for i, f in enumerate(frames) if (h := trig.feed(f, i * dt))]

    def busy(self, seconds):
        # 車は停まっているが、人と荷が動き続けて 3 秒静かになる瞬間が無い（F8 のときの大秤）
        return [with_block(self.TRUCK, N // 2 + (i * 250) % (N // 2 - 900), 900) for i in range(int(seconds * 4))]

    def test_shoots_on_schedule_even_if_it_never_settles(self):
        hits = self.run_frames([EMPTY] * 20 + self.DRIVE + self.busy(40))
        self.assertEqual([h["n"] for _, h in hits], [1, 2, 3, 4])
        self.assertTrue(all(h["trigger"] == "BURST" and h["burst"] == 1 for _, h in hits))
        t0 = hits[0][0] - 2
        for (t, _), off in zip(hits, (2, 5, 10, 20)):
            self.assertAlmostEqual(t - t0, off, delta=0.5)

    def test_walking_through_does_not_shoot(self):
        small = [with_block(EMPTY, (i * 250) % (N - 200), 200) for i in range(40)]   # 画面の 8% に届かない人
        self.assertEqual(self.run_frames([EMPTY] * 20 + small + [EMPTY] * 80), [])

    def test_someone_before_the_truck_does_not_use_up_the_shots(self):
        small = [with_block(EMPTY, (i * 250) % (N - 200), 200) for i in range(40)]
        hits = self.run_frames([EMPTY] * 20 + small + self.DRIVE + self.busy(40))
        self.assertEqual([h["n"] for _, h in hits], [1, 2, 3, 4])

    def test_flicker_does_not_shoot(self):
        flick = [with_block(EMPTY, 0, 1500), with_block(EMPTY, 2000, 1500)]
        self.assertEqual(self.run_frames([EMPTY] * 20 + flick + [EMPTY] * 120), [])

    def test_stops_when_the_truck_leaves(self):
        hits = self.run_frames([EMPTY] * 20 + self.DRIVE + [self.TRUCK] * 24 + self.DRIVE + [EMPTY] * 120)
        self.assertEqual({h["burst"] for _, h in hits}, {1})
        self.assertLess(len(hits), 4, "出て行った後の空の秤は撮らない")

    def test_next_truck_starts_a_new_burst(self):
        other = with_block(EMPTY, N // 4, N // 2)
        hits = self.run_frames([EMPTY] * 20 + self.DRIVE + [self.TRUCK] * 90 + self.DRIVE + [EMPTY] * 40
                               + self.DRIVE + [other] * 90)
        self.assertEqual([h["n"] for _, h in hits], [1, 2, 3, 4] * 2)
        self.assertEqual(len({h["burst"] for _, h in hits}), 2)

    def test_moving_again_after_the_burst_shoots_again(self):
        # 荷下ろしが終わってもう一度量る: 前の連写が済んでいれば撮り直す
        unloaded = with_block(EMPTY, 0, N // 4)
        hits = self.run_frames([EMPTY] * 20 + self.DRIVE + [self.TRUCK] * 100 + self.busy(3) + [unloaded] * 100)
        self.assertEqual([h["burst"] for _, h in hits], [1] * 4 + [2] * 4)

    def test_moving_during_the_burst_does_not_restart_it(self):
        unloaded = with_block(EMPTY, 0, N // 4)
        hits = self.run_frames([EMPTY] * 20 + self.DRIVE + [self.TRUCK] * 16 + self.busy(3) + [unloaded] * 60)
        self.assertEqual([(h["burst"], h["n"]) for _, h in hits], [(1, 1), (1, 2), (1, 3), (1, 4)])

    def test_a_long_gap_in_the_stream_drops_the_late_shots(self):
        trig = BurstTrigger((2, 5, 10, 20))
        for i, f in enumerate([EMPTY] * 20 + self.DRIVE):
            trig.feed(f, i * 0.25)
        self.assertIsNone(trig.feed(self.TRUCK, 100.0))

    def test_offsets(self):
        self.assertEqual(burst_offsets(12), yard.BURST_OFFSETS)
        for n in range(1, 13):
            o = burst_offsets(n)
            self.assertEqual((len(o), list(o)), (n, sorted(set(o))))
        self.assertEqual((burst_offsets(4)[0], burst_offsets(4)[-1]), (yard.BURST_OFFSETS[0], yard.BURST_OFFSETS[-1]))


class FakeGrabber:
    def __init__(self):
        self.calls = 0
        self.frames = []

    def grab(self, cam, frames=2):
        self.calls += 1
        self.frames.append(frames)
        return [b"\xff\xd8\xffA\xff\xd9", b"\xff\xd8\xffB\xff\xd9"][:frames]

    def thumb(self, j):
        return b"\xff\xd8\xffT\xff\xd9"


class WatcherTest(unittest.TestCase):
    def test_trigger_shoots_keeps_and_queues_and_respects_the_cap(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        up = Uploader(YardApi("http://127.0.0.1:9", "k"))
        keep = LocalKeep(tmp, 30, 0, free_bytes=lambda p: 10 ** 12)
        w = Watcher(YardCamera.parse("GATE", "4:0,0,1,1"), "ffmpeg", "x", FakeGrabber(), up, keep, "a/ch4", per_hour=1)
        ev = w.shoot({"trigger": "ARRIVE"})
        self.assertEqual(up.pending(), 1)
        self.assertEqual(len(ev["frames"]), 2)
        day = os.listdir(tmp)
        self.assertEqual(len(os.listdir(os.path.join(tmp, day[0]))), 2)
        # 上限 1/時: 2 回目の引き金は撮らない
        w.cap.allow(0)
        w.trigger = type("T", (), {"feed": lambda self, f, t: {"trigger": "ARRIVE"}})()
        w.on_frame(EMPTY, 1.0)
        self.assertEqual((w.capped, w.grabber.calls), (1, 1))

    def burst_watcher(self):
        return Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), "ffmpeg", "x", FakeGrabber(),
                       Uploader(YardApi("http://127.0.0.1:9", "k")), None, "a/ch2", per_hour=40, burst_shots=10)

    def test_burst_sends_one_frame_per_shot_and_has_room_for_twenty_trucks(self):
        w = self.burst_watcher()
        self.assertIsInstance(w.trigger, BurstTrigger)
        self.assertEqual(len(w.shoot({"trigger": "BURST"})["frames"]), 1)
        self.assertEqual(w.grabber.frames, [1])
        self.assertEqual(sum(w.cap.allow(i * 0.01) for i in range(300)), 200)

    def test_burst_never_runs_two_grabs_at_once(self):
        w = self.burst_watcher()
        with w.shooting:
            self.assertIsNone(w.shoot({"trigger": "BURST"}))
            w.trigger = type("T", (), {"feed": lambda self, f, t: {"trigger": "BURST"}})()
            w.on_frame(EMPTY, 1.0)
        self.assertEqual((w.grabber.calls, w.skipped_busy, len(w.cap.times)), (0, 2, 0))
        self.assertIsNotNone(w.shoot({"trigger": "BURST"}))

    def test_burst_releases_the_lock_after_a_failed_grab(self):
        w = self.burst_watcher()
        def boom(cam, frames=2):
            raise yard.FfmpegError("x")
        w.grabber.grab = boom
        self.assertIsNone(w.shoot({"trigger": "BURST"}))
        self.assertFalse(w.shooting.locked())

    def test_status_reports_error_until_frames_arrive(self):
        w = Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), "ffmpeg", "x", FakeGrabber(),
                    Uploader(YardApi("http://127.0.0.1:9", "k")), None, "a/ch2", 30)
        self.assertEqual(w.status(100.0)[0], "ERROR")
        w.last_frame_at = 95.0
        self.assertEqual(w.status(100.0)[0], "READY")
        self.assertEqual(w.status(200.0)[0], "ERROR")


class FakeProc:
    """副码流の ffmpeg の代役。frames 枚の画を出してから、hang なら殺されるまで黙る／でなければ終わる"""

    def __init__(self, frames=0, stderr=b"", hang=False, stderr_lines=0, delay=0.0):
        size = yard.SAMPLE_W * yard.SAMPLE_H
        self.killed = threading.Event()
        self._frames = [bytes(size)] * frames
        self._hang = hang
        self._delay = delay
        self.finished = threading.Event()
        lines = stderr + b"".join(b"decode error %d\n" % i for i in range(stderr_lines))
        self.stderr = io.BytesIO(lines)
        outer = self

        class Out:
            def read(self, n):
                if outer._frames and outer._delay:
                    outer.killed.wait(outer._delay)
                if outer.killed.is_set():
                    return b""
                if outer._frames:
                    return outer._frames.pop(0)
                if outer._hang:
                    outer.killed.wait(10)
                outer.finished.set()
                return b""

        self.stdout = Out()

    def poll(self):
        # 本物と同じく、画を出し終えるか殺されるまでは「まだ動いている」（見張りの糸が回る）
        return 0 if self.killed.is_set() or self.finished.is_set() else None

    def kill(self):
        self.killed.set()

    def wait(self):
        return 0


def watcher_with(popen, **kw):
    return Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), "ffmpeg", "rtsp://navi_view:S3cr%21t@nvr/x", FakeGrabber(),
                   Uploader(YardApi("http://127.0.0.1:9", "k")), None, "a/ch2", 30, secrets=("S3cr!t",),
                   popen=popen, **kw)


class WatcherLifetimeTest(unittest.TestCase):
    def test_ffmpeg_error_text_reaches_the_heartbeat_without_the_password(self):
        # 心跳の detail は後端の DB に残る。ffmpeg は URL（暗証番号入り）をそのまま stderr へ書く
        err = b"[rtsp @ 0x1] rtsp://navi_view:S3cr%21t@nvr/x: 401 Unauthorized (S3cr!t)\n"
        w = watcher_with(lambda *a, **k: FakeProc(frames=2, stderr=err))
        self.assertEqual(w.run_once(), w.RESTART_WAIT)
        detail = w.status(10 ** 9)[1]
        self.assertIn("401 Unauthorized", detail)
        self.assertNotIn("S3cr", detail)
        self.assertNotIn("navi_view", detail)

    def test_a_silent_stream_is_cut_by_the_watchdog_and_reconnected(self):
        proc = FakeProc(frames=1, hang=True)
        w = watcher_with(lambda *a, **k: proc)
        w.STALL, w.DOG_TICK = 0.2, 0.05
        done = threading.Event()
        threading.Thread(target=lambda: (w.run_once(), done.set()), daemon=True).start()
        self.assertTrue(done.wait(5), "read() が返らず、繋ぎ直しに進まない")
        self.assertTrue(proc.killed.is_set())
        self.assertIn("画が来ない", w.last_error)

    def test_the_watchdog_leaves_a_stream_that_keeps_sending_alone(self):
        # 画が来続けている間は、見張りの閾値を何周ぶん過ぎても殺さない（来るたびに時計を戻す）
        # 画は 0.05 秒おき・閾値は 6 倍の 0.3 秒・全体 0.75 秒＝閾値 2 周を超えて送り続ける（CI が遅くても余裕を持たせる）
        proc = FakeProc(frames=15, delay=0.05)
        w = watcher_with(lambda *a, **k: proc)
        w.STALL, w.DOG_TICK = 0.3, 0.02
        w.run_once()
        self.assertNotIn("画が来ない", w.last_error)
        self.assertIsNotNone(w.last_frame_at)

    def test_a_chatty_stderr_does_not_block_and_keeps_only_the_tail(self):
        w = watcher_with(lambda *a, **k: FakeProc(frames=3, stderr_lines=5000))
        w.run_once()
        self.assertIn("decode error 4999", w.last_error)

    def test_other_os_errors_on_start_are_retried_not_fatal(self):
        def boom(*a, **k):
            raise PermissionError("Access is denied")
        w = watcher_with(boom)
        self.assertEqual(w.run_once(), w.RESTART_WAIT)
        self.assertIn("PermissionError", w.last_error)

        def leaky(*a, **k):
            raise PermissionError("rtsp://navi_view:S3cr%21t@nvr/x: denied (S3cr!t)")
        w = watcher_with(leaky)
        w.run_once()
        self.assertIn("denied", w.last_error)
        self.assertNotIn("S3cr", w.status(10 ** 9)[1])

        def missing(*a, **k):
            raise FileNotFoundError("ffmpeg")
        w = watcher_with(missing)
        self.assertEqual(w.run_once(), w.RESTART_WAIT * 6)

    def test_run_keeps_going_after_a_start_failure(self):
        calls = []

        def flaky(*a, **k):
            calls.append(1)
            if len(calls) == 1:
                raise OSError("EAGAIN")
            w.stop.set()
            return FakeProc()
        w = watcher_with(flaky)
        w.RESTART_WAIT = 0.01
        t = threading.Thread(target=w.run, daemon=True)
        t.start()
        t.join(5)
        self.assertFalse(t.is_alive())
        self.assertEqual(len(calls), 2)


class HeartbeatTest(unittest.TestCase):
    def test_beats_well_inside_the_backend_offline_window(self):
        # 後端の既定 app.yard.agent.offline-after-seconds=60。1 回取りこぼしても離線にならない間隔
        self.assertLessEqual(YardService.HEARTBEAT * 2, 60 - 10)

    def test_a_slow_backend_cannot_stretch_one_round_past_the_window(self):
        # 2 台を順に送る。1 台ぶんの待ちが長いと、後端が遅い日に 1 周＋間隔が 60 秒を超えて離線に見える
        seen = []

        class Api:
            def post(self, path, body, timeout=None):
                seen.append(timeout)
        svc = YardService([watcher_with(lambda *a, **k: FakeProc()), watcher_with(lambda *a, **k: FakeProc())],
                          Uploader(YardApi("http://127.0.0.1:9", "k")), Api(), "t")
        svc.heartbeat_once()
        self.assertEqual(len(seen), 2)
        self.assertTrue(all(t is not None and t * len(seen) + YardService.HEARTBEAT <= 60 - 10 for t in seen), seen)

    # 後端の答え motionCapture で、動きの撮影を止める・戻す（大王 11-30「不用无条件定时拍摄」「必须后台静默操作」）
    def test_backend_can_pause_and_resume_motion_capture(self):
        answers = [{"motionCapture": False}, {}, {"motionCapture": "no"}, {"motionCapture": True}]

        class Api:
            def post(self, path, body, timeout=None):
                return answers.pop(0)
        w = watcher_with(lambda *a, **k: FakeProc())
        w.grabber = FakeGrabber()
        w.trigger = type("T", (), {"feed": lambda self, f, t: {"trigger": "SETTLE"}})()
        svc = YardService([w], Uploader(YardApi("http://127.0.0.1:9", "k")), Api(), "t")
        svc.heartbeat_once()
        self.assertFalse(w.capture_on)
        w.on_frame(EMPTY, 1.0)
        self.assertEqual((w.paused, w.grabber.calls), (1, 0))
        self.assertIn("撮影停止中", w.status(1.0)[1])
        svc.heartbeat_once()          # 席が無い（旧い後端）→ 今のまま
        svc.heartbeat_once()          # 形が違う → 今のまま
        self.assertFalse(w.capture_on)
        svc.heartbeat_once()
        self.assertTrue(w.capture_on)

    def test_paused_capture_still_feeds_the_home_keeper(self):
        w = watcher_with(lambda *a, **k: FakeProc())
        w.grabber = FakeGrabber()
        w.capture_on = False
        seen = []
        w.on_sample = lambda ch, t, moved: seen.append(ch)
        w.trigger = type("T", (), {"feed": lambda self, f, t: {"trigger": "SETTLE"}})()
        w.on_frame(EMPTY, 1.0)
        self.assertEqual((seen, w.grabber.calls), ([w.cam.channel], 0))

    def test_first_beat_goes_out_at_once(self):
        svc = YardService([], Uploader(YardApi("http://127.0.0.1:9", "k")), YardApi("http://127.0.0.1:9", "k"), "t")
        beats = []
        svc.heartbeat_once = lambda: (beats.append(1), svc.stop.set())
        t = threading.Thread(target=svc._beat_loop, daemon=True)
        t.start()
        t.join(2)
        self.assertEqual(beats, [1])


class LocalKeepTest(unittest.TestCase):
    def test_low_disk_keeps_nothing_and_purge_by_day(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        at = datetime(2026, 11, 11, 9, 0, tzinfo=JST)
        self.assertEqual(LocalKeep(tmp, 30, 100, free_bytes=lambda p: 99).save(tiny_event(), [b"j"], at), 0)
        keep = LocalKeep(tmp, 30, 0, free_bytes=lambda p: 10 ** 12)
        old = at - timedelta(days=31)
        keep.save(tiny_event(), [b"j"], old)
        keep.save(tiny_event(), [b"j"], at)
        os.makedirs(os.path.join(tmp, "notes"))
        self.assertEqual(keep.purge(at), 1)
        self.assertEqual(sorted(os.listdir(tmp)), ["2026-11-11", "notes"])


BASE_ENV = {"CAMERA_NVR_BASE": "http://192.168.10.102", "CAMERA_NVR_USER": "navi_view", "CAMERA_NVR_PASSWORD": "pw",
            "CAMERA_STORE_DIR": "/tmp/x", "CAMERA_VIEW_KEY": "v" * 40, "CAMERA_ALLOWED_ORIGINS": "https://app.recycle-navi.co.jp"}


class ConfigTest(unittest.TestCase):
    def cfg(self, **extra):
        return Config.from_env({**BASE_ENV, **extra})

    def test_off_by_default(self):
        c = self.cfg()
        self.assertEqual((c.yard_url, c.yard_cameras), ("", ()))

    def test_on(self):
        c = self.cfg(CAMERA_YARD_URL="https://api.recycle-navi.co.jp/api/", CAMERA_YARD_KEY="y" * 20,
                     CAMERA_YARD_GATE="4:0.3,0.4,0.4,0.35", CAMERA_YARD_WORK="2:0,0.5,1,0.5")
        self.assertEqual(c.yard_url, "https://api.recycle-navi.co.jp/api")
        self.assertEqual([(x.zone, x.channel) for x in c.yard_cameras], [("GATE", 4), ("WORK", 2)])
        self.assertNotIn("y" * 20, repr(c))

    def test_burst(self):
        on = {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "y" * 20,
              "CAMERA_YARD_WORK": "2:0,0,1,1;6:0,0,1,1"}
        self.assertEqual(self.cfg(**on).yard_burst, {})
        self.assertEqual(self.cfg(**on, CAMERA_YARD_BURST=" 2:10; 6:4;").yard_burst, {2: 10, 6: 4})
        for bad in ("7:4", "2", "2:0", "2:13", "2:x", "2:4;2:5"):
            with self.assertRaises(ConfigError, msg=bad):
                self.cfg(**on, CAMERA_YARD_BURST=bad)

    def test_several_cameras_in_one_zone(self):
        c = self.cfg(CAMERA_YARD_URL="https://a/api", CAMERA_YARD_KEY="y" * 20,
                     CAMERA_YARD_WORK="6:0.1,0.3,0.8,0.6; 7:0.2,0.3,0.7,0.6;", CAMERA_YARD_GATE="")
        self.assertEqual([(x.zone, x.channel) for x in c.yard_cameras], [("WORK", 6), ("WORK", 7)])
        self.assertEqual(c.yard_cameras[1].roi.x, 0.2)

    def test_refusals(self):
        for extra in ({"CAMERA_YARD_URL": "https://a/api"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "k",
                       "CAMERA_YARD_WORK": "6:0,0,1,1;6:0,0,1,1"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "k",
                       "CAMERA_YARD_WORK": "6:0,0,1,1;9:0,0,1,1"},
                      {"CAMERA_YARD_URL": "http://a/api", "CAMERA_YARD_KEY": "k", "CAMERA_YARD_GATE": "4:0,0,1,1"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "k"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "k", "CAMERA_YARD_GATE": "4:0,0,1,1",
                       "CAMERA_YARD_WORK": "4:0,0,1,1"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "v" * 40, "CAMERA_YARD_GATE": "4:0,0,1,1"},
                      {"CAMERA_YARD_URL": "https://a/api", "CAMERA_YARD_KEY": "k", "CAMERA_YARD_GATE": "4:0.5,0,0.6,1"}):
            with self.assertRaises(ConfigError, msg=extra):
                self.cfg(**extra)


@unittest.skipUnless(FFMPEG, "ffmpeg が無い")
class RealFfmpegTest(unittest.TestCase):
    """本物の ffmpeg で 4K の試験映像を作り、ROI を原寸で切れるか・1MB と 24KB に収まるか・副码流の画が読めるか"""

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        cls.video = os.path.join(cls.dir, "uhd.mp4")
        subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                        "testsrc2=size=3840x2160:rate=10:duration=2", "-pix_fmt", "yuv420p", cls.video], check=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir)

    def test_grab_crops_at_native_size_and_fits(self):
        g = Grabber(FFMPEG, lambda ch: self.video)
        cam = YardCamera.parse("GATE", "4:0.25,0.5,0.5,0.25")
        shots = g.grab(cam)
        self.assertEqual(len(shots), 2)
        for j in shots:
            self.assertTrue(j.startswith(b"\xff\xd8\xff"))
            self.assertEqual(jpeg_size(j), (1920, 540))           # 3840×0.5, 2160×0.25（縮めていない）
            self.assertLessEqual(len(j), yard.MAX_IMAGE_BYTES)
            t = g.thumb(j)
            self.assertLessEqual(len(t), yard.MAX_THUMB_BYTES)
            self.assertEqual(jpeg_size(t)[0], 320)

    def test_fit_lowers_quality_only(self):
        g = Grabber(FFMPEG, lambda ch: self.video)
        big = g.grab(YardCamera.parse("GATE", "4:0,0,1,1"), frames=1)[0]
        old = yard.MAX_IMAGE_BYTES
        try:
            yard.MAX_IMAGE_BYTES = len(big) // 3
            small = g.fit(big)
        finally:
            yard.MAX_IMAGE_BYTES = old
        self.assertLessEqual(len(small), len(big) // 3)
        self.assertEqual(jpeg_size(small), (3840, 2160))

    def test_watcher_reads_sample_frames(self):
        w = Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), FFMPEG, self.video, FakeGrabber(),
                    Uploader(YardApi("http://127.0.0.1:9", "k")), None, "a/ch2", 30)
        seen = []
        w.on_frame = lambda f, t: (seen.append(len(f)), w.stop.set() if len(seen) >= 5 else None)
        w.RESTART_WAIT = 0.01
        w.run()
        self.assertGreaterEqual(len(seen), 5)
        self.assertTrue(all(n == N for n in seen))


class MutationFoundGapsTest(unittest.TestCase):
    """2026-11-18 手で変異を入れて「壊しても緑のまま」だった所（どれも 1 度赤を見てから足した）"""

    def test_scrub_hides_the_url_quoted_password_outside_the_userinfo(self):
        out = scrub("auth failed for p%40ss%3Aw%2Frd", "p@ss:w/rd")
        self.assertNotIn("p%40ss", out)

    def test_roi_refusals_name_the_reason(self):
        with self.assertRaisesRegex(ValueError, "4 つ"):
            Roi.parse("0,0,0.5,0.5,0.1")
        for bad in ("0.1,0.1,0.5,0.01", "0.1,0.7,0.2,0.4"):     # 高さが小さすぎ・下へはみ出す
            with self.assertRaises(ValueError, msg=bad):
                Roi.parse(bad)

    def test_camera_channel_zero_and_missing_colon(self):
        with self.assertRaises(ValueError):
            YardCamera.parse("GATE", "0:0,0,1,1")
        with self.assertRaisesRegex(ValueError, "通道"):
            YardCamera.parse("GATE", "4")

    def test_split_does_not_end_at_the_soi_bytes(self):
        a = b"\xff\xd8\xff\xd9body\xff\xd9"          # SOI の直後に D9 が来ても、そこを終わりにしない
        self.assertEqual(split_jpegs(a), [a])

    def test_changed_ratio_edges(self):
        self.assertEqual(yard.changed_ratio(b"", b""), 1.0)
        a = bytes([40]) * 100
        self.assertEqual(yard.changed_ratio(a, bytes([40 + yard.PIXEL_DIFF]) * 100), 0.0)   # ちょうど閾値は動いていない
        self.assertEqual(yard.changed_ratio(a, bytes([41 + yard.PIXEL_DIFF]) * 100), 1.0)

    def test_arrive_short_pauses_do_not_rearm(self):
        # 動きの合間に 1 枚だけ止まる（荷下ろし）。3 秒静まらないうちは、gap を過ぎても 2 回目を出さない
        trig = ArriveTrigger(gap=20, quiet=3)
        hits, t, i = 0, 0.0, 0
        while t < 60:
            for _ in range(6):
                i += 1
                f = with_block(EMPTY, (i * 300) % N, 600)
                hits += 1 if trig.feed(f, t) else 0
                t += 0.25
            hits += 1 if trig.feed(f, t) else 0       # 同じ画＝止まった 1 枚
            t += 0.25
        self.assertEqual(hits, 1)

    def test_arrive_isolated_blips_never_add_up(self):
        trig = ArriveTrigger(gap=0, quiet=0)
        blip = with_block(EMPTY, 0, 600)
        frames = [EMPTY, EMPTY, blip, blip] * 20          # 動いた 1 枚と止まった 1 枚が交互（2 枚続けて動かない）
        self.assertFalse(any(trig.feed(f, i * 0.25) for i, f in enumerate(frames)))

    def test_settle_follows_slow_light_changes(self):
        # 日の傾き: 1 枚ごとに 0.5% ずつ（止まっている扱い）景色が変わる。人が通り過ぎても基準は今の明るさ
        trig = SettleTrigger(settle=3, min_move=1.5, scene=0.08)
        frame, frames = EMPTY, []
        for k in range(80):
            frame = with_block(frame, k * 15, 15, 200)
            frames.append(frame)
        walking = [with_block(frame, (i * 250) % N, 900) for i in range(10)]
        frames += walking + [frame] * 16
        self.assertEqual([h for i, f in enumerate(frames) if (h := trig.feed(f, i * 0.25))], [])

    def test_settle_waits_the_full_settle_time(self):
        trig = SettleTrigger(settle=3, min_move=1.5, scene=0.08)
        truck = with_block(EMPTY, 0, N // 2)
        driving = [with_block(EMPTY, (i * 250) % N, 900) for i in range(10)]
        frames = [EMPTY] * 8 + driving + [truck] * 16
        times = [i * 0.25 for i, f in enumerate(frames) if trig.feed(f, i * 0.25)]
        stop_at = (8 + 10) * 0.25                          # truck が最初に写った時刻
        self.assertEqual(len(times), 1)
        self.assertGreaterEqual(times[0], stop_at + 3)

    def test_motion_json_fits_the_backend_column(self):
        ev = build_event(YardCamera.parse("GATE", "4:0,0,1,1"), "a", datetime(2026, 11, 11, tzinfo=JST), [b"j"], [b"t"],
                         {"x": "y" * 5000})
        self.assertLessEqual(len(ev["motionJson"]), 2000)

    def test_full_queue_drops_the_oldest(self):
        up = Uploader(YardApi("http://127.0.0.1:9", "k"))
        for i in range(Uploader.MAX_QUEUE + 1):
            up.put(tiny_event(f"k{i}"))
        keys = [ev["eventKey"] for _, ev in up.q]
        self.assertEqual((keys[0], keys[-1]), ("k1", f"k{Uploader.MAX_QUEUE}"))

    def test_timeout_and_rate_limit_are_retried(self):
        be = FakeBackend()
        self.addCleanup(be.close)
        up = Uploader(YardApi(be.base, "k", timeout=5), clock=lambda: 0.0)
        for code in (408, 429, 401):
            be.answers = [code]
            up.put(tiny_event(f"r{code}"))
            self.assertFalse(up.once(), code)
            self.assertEqual(up.dropped, 0, code)
            up.q.clear()

    def test_a_head_evicted_while_sending_is_not_popped_twice(self):
        class Api:
            def post(inner, path, body, timeout=None):
                for i in range(Uploader.MAX_QUEUE):           # 送っている間に列が溢れて先頭が入れ替わる
                    up.put(tiny_event(f"n{i}"))
                return {}
        up = Uploader(Api())
        up.put(tiny_event("first"))
        self.assertTrue(up.once())
        self.assertEqual(up.pending(), Uploader.MAX_QUEUE)

    def test_backoff_is_capped_at_five_minutes(self):
        up = Uploader(YardApi("http://127.0.0.1:9", "k"))
        up.put(tiny_event())
        waits = []

        class Stop:
            def is_set(self):
                return len(waits) >= 10

            def wait(self, s):
                waits.append(s)
        up.stop = Stop()
        up.once = lambda: False
        up.run()
        self.assertEqual(waits[:4], [5.0, 10.0, 20.0, 40.0])
        self.assertEqual(max(waits), 300.0)

    def test_purge_keeps_the_boundary_day_and_foreign_folders(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        at = datetime(2026, 11, 11, 9, 0, tzinfo=JST)
        keep = LocalKeep(tmp, 30, 0, free_bytes=lambda p: 10 ** 12)
        keep.save(tiny_event(), [b"j"], at - timedelta(days=30))      # ちょうど 30 日前は残す
        os.makedirs(os.path.join(tmp, "1999-keep"))                   # 日付の形でない置き場は触らない
        self.assertEqual(keep.purge(at), 0)
        self.assertEqual(sorted(os.listdir(tmp)), ["1999-keep", "2026-10-12"])

    def test_cap_warning_is_not_written_every_time(self):
        up = Uploader(YardApi("http://127.0.0.1:9", "k"))
        w = Watcher(YardCamera.parse("GATE", "4:0,0,1,1"), "ffmpeg", "x", FakeGrabber(), up, None, "a/ch4", per_hour=0)
        w.trigger = type("T", (), {"feed": lambda self, f, t: {"trigger": "ARRIVE"}})()
        with self.assertLogs("camera_agent.yard", "WARNING") as cm:
            for i in range(12):
                w.on_frame(EMPTY, float(i))
        self.assertEqual((w.capped, len(cm.output)), (12, 2))          # 1 回目と 10 回目だけ

    def test_zone_picks_the_trigger_and_rtsp_goes_over_tcp(self):
        up = Uploader(YardApi("http://127.0.0.1:9", "k"))
        work = Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), "ffmpeg", "rtsp://u:p@nvr/x", FakeGrabber(), up, None, "a", 30)
        gate = Watcher(YardCamera.parse("GATE", "4:0,0,1,1"), "ffmpeg", "file.mp4", FakeGrabber(), up, None, "a", 30)
        self.assertIsInstance(work.trigger, SettleTrigger)
        self.assertIsInstance(gate.trigger, ArriveTrigger)
        self.assertIn("-rtsp_transport", work.sample_args())
        self.assertNotIn("-rtsp_transport", gate.sample_args())

    def test_status_detail_fits_the_backend_column(self):
        w = Watcher(YardCamera.parse("WORK", "2:0,0,1,1"), "ffmpeg", "x", FakeGrabber(),
                    Uploader(YardApi("http://127.0.0.1:9", "k")), None, "a/ch2", 30)
        w.last_error = "e" * 900
        self.assertEqual(len(w.status(0.0)[1]), 500)

    def test_check_key_reads_the_body_and_401(self):
        be = FakeBackend()
        self.addCleanup(be.close)
        be.answers = [400]                                  # 400 でも FRAMES_REQUIRED でなければ鍵の確認にならない
        self.assertFalse(yard.check_key(be.base, "k")[0])
        be.answers = [401]
        ok, text = yard.check_key(be.base, "k")
        self.assertFalse(ok)
        self.assertIn("YARD_AGENT_KEY", text)

    def test_agent_id_fits_with_a_long_host_name(self):
        orig = yard.socket.gethostname
        yard.socket.gethostname = lambda: "h" * 200
        self.addCleanup(setattr, yard.socket, "gethostname", orig)
        self.assertTrue(yard.agent_id(4).endswith("/ch4"))
        self.assertLessEqual(len(yard.agent_id(4)), 64)


if __name__ == "__main__":
    unittest.main()
