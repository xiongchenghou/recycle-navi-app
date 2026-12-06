"""店外からの中継（relay.py）の試験。模擬の後端 ⇄ 代理 ⇄ 模擬 NVR を本物の HTTP で通す。"""
import json
import logging
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from camera_agent.check import check_relay
from camera_agent.config import Config, ConfigError
from camera_agent.nvr import NvrClient
from camera_agent.relay import RelayApi, RelayLoop, execute
from camera_agent.sim_nvr import SIM_PASS, SIM_USER, SimNvr

AGENT_KEY = "a" * 40


class FakeBackend:
    """/camera-agent/{commands,command-result,command-image} だけ答える。鍵が違えば 403。
    cut に道を入れると、その道は Content-Length 100 と言って 1 バイトで切る（応答の途中切れ）"""

    def __init__(self):
        self.cut: set[str] = set()
        self.queue: list[dict] = []
        self.results: list[dict] = []
        self.images: dict[str, bytes] = {}
        self.headers_seen: list[dict] = []
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _reply(self, code, obj):
                body = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                fake.headers_seen.append(dict(self.headers))
                data = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                if self.headers.get("X-Camera-Key") != AGENT_KEY:
                    return self._reply(403, {"error": "監視カメラ連携キーが無効です"})
                u = urllib.parse.urlsplit(self.path)
                if u.path in fake.cut:
                    if u.path == "/api/camera-agent/commands":
                        fake.queue.clear()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", "100")
                    self.end_headers()
                    self.wfile.write(b"{")
                    self.wfile.flush()
                    self.close_connection = True
                    return
                if u.path == "/api/camera-agent/commands":
                    return self._reply(200, {"command": fake.queue.pop(0) if fake.queue else None})
                if u.path == "/api/camera-agent/command-result":
                    fake.results.append(json.loads(data))
                    return self._reply(200, {"accepted": True})
                if u.path == "/api/camera-agent/command-image":
                    fake.images[urllib.parse.parse_qs(u.query)["id"][0]] = data
                    return self._reply(200, {"accepted": True})
                return self._reply(404, {})

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def base(self):
        return f"http://127.0.0.1:{self.httpd.server_address[1]}/api"

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class RelayTest(unittest.TestCase):
    def setUp(self):
        self.sim = SimNvr().start()
        self.back = FakeBackend()
        self.nvr = NvrClient(self.sim.base, SIM_USER, SIM_PASS, timeout=3)
        self.ptz = NvrClient(self.sim.base, SIM_USER, SIM_PASS, timeout=3)

    def tearDown(self):
        self.sim.stop()
        self.back.close()

    def loop(self, ptz=True, key=AGENT_KEY):
        return RelayLoop(RelayApi(self.back.base, key), self.nvr, self.ptz if ptz else None)

    def test_snapshot_goes_back_as_jpeg_with_the_key(self):
        self.back.queue.append({"id": "c1", "command": "SNAPSHOT", "channel": 4, "arg": None})
        self.assertTrue(self.loop().once())
        self.assertTrue(self.back.images["c1"].startswith(b"\xff\xd8\xff"))
        self.assertIn(b"SIM ch4", self.back.images["c1"])
        self.assertTrue(all(h.get("X-Camera-Key") == AGENT_KEY for h in self.back.headers_seen))

    def test_read_config_returns_only_that_channel(self):
        self.back.queue.append({"id": "c2", "command": "READ_CONFIG", "channel": 4, "arg": "Snap"})
        self.loop().once()
        r = self.back.results[0]
        self.assertTrue(r["ok"])
        lines = r["detail"].split("\n")
        self.assertEqual(len(lines), 2)
        self.assertTrue(all(ln.startswith("table.Snap[3].") for ln in lines))
        self.assertEqual(self.sim.writes, 0)

    def test_goto_preset_uses_the_ptz_account(self):
        self.back.queue.append({"id": "c3", "command": "GOTO_PRESET", "channel": 4, "arg": "1"})
        self.loop().once()
        self.assertTrue(self.back.results[0]["ok"])
        self.assertEqual(self.sim.presets, [(4, 1)])

    def test_goto_preset_without_ptz_account_is_refused_without_touching_nvr(self):
        self.back.queue.append({"id": "c4", "command": "GOTO_PRESET", "channel": 4, "arg": "1"})
        self.loop(ptz=False).once()
        self.assertFalse(self.back.results[0]["ok"])
        self.assertIn("CAMERA_NVR_PTZ_USER", self.back.results[0]["detail"])
        self.assertEqual(self.sim.presets, [])

    def test_ptz_move_starts_then_always_stops(self):
        self.back.queue.append({"id": "m1", "command": "PTZ_MOVE", "channel": 2, "arg": "Left:100"})
        self.loop().once()
        self.assertTrue(self.back.results[0]["ok"], self.back.results)
        self.assertEqual(self.sim.ptz_calls, [("start", "Left", 2), ("stop", "Left", 2)])
        self.assertEqual(self.sim.writes, 0)

    def test_ptz_move_stops_even_when_the_wait_fails(self):
        # 回し始めた後に何が起きても止める指示は出る（回りっぱなしにしない）
        def boom(_):
            raise RuntimeError("x")
        with self.assertRaises(RuntimeError):
            self.ptz.ptz_move(6, "Right", 100, sleep=boom)
        self.assertEqual(self.sim.ptz_calls, [("start", "Right", 6), ("stop", "Right", 6)])

    def test_set_preset_saves_with_the_ptz_account(self):
        self.back.queue.append({"id": "p1", "command": "SET_PRESET", "channel": 6, "arg": "1"})
        self.loop().once()
        self.assertTrue(self.back.results[0]["ok"])
        self.assertEqual(self.sim.saved, [(6, 1)])

    def test_ptz_move_and_set_preset_need_the_ptz_account(self):
        for c in ({"command": "PTZ_MOVE", "channel": 2, "arg": "Up:200"}, {"command": "SET_PRESET", "channel": 2, "arg": "1"}):
            ok, detail, _ = execute(c, self.nvr, None)
            self.assertFalse(ok)
            self.assertIn("CAMERA_NVR_PTZ_USER", detail)
        self.assertEqual(self.sim.ptz_calls, [])
        self.assertEqual(self.sim.saved, [])

    def test_unknown_or_malformed_commands_never_reach_the_nvr(self):
        bad = [
            {"command": "SET_CONFIG", "channel": 4, "arg": "Snap"},
            {"command": "REBOOT", "channel": 4, "arg": None},
            {"command": "READ_CONFIG", "channel": 4, "arg": "UserManager"},
            {"command": "GOTO_PRESET", "channel": 4, "arg": "1&code=SetPreset"},
            {"command": "GOTO_PRESET", "channel": 4, "arg": "99"},
            {"command": "SNAPSHOT", "channel": "4", "arg": None},
            {"command": "SNAPSHOT", "channel": 9, "arg": None},
            {"command": "PTZ_MOVE", "channel": 2, "arg": "Left"},
            {"command": "PTZ_MOVE", "channel": 2, "arg": "Left:5000"},
            {"command": "PTZ_MOVE", "channel": 2, "arg": "Left:50"},
            {"command": "PTZ_MOVE", "channel": 2, "arg": "SetPreset:200"},
            {"command": "PTZ_MOVE", "channel": 2, "arg": "Left:200&code=SetPreset"},
            {"command": "SET_PRESET", "channel": 2, "arg": "17"},
            {"command": "SET_PRESET", "channel": 2, "arg": None},
        ]
        before = self.sim.count
        for c in bad:
            ok, detail, jpeg = execute(c, self.nvr, self.ptz)
            self.assertFalse(ok, c)
            self.assertIsNone(jpeg)
        self.assertEqual(self.sim.count, before)
        self.assertEqual(self.sim.presets, [])
        self.assertEqual(self.sim.ptz_calls, [])
        self.assertEqual(self.sim.saved, [])
        self.assertEqual(self.sim.writes, 0)

    def test_unknown_command_is_refused_by_name_even_with_a_valid_looking_arg(self):
        # 白名単だけが止められる形（引数は預置点として正しい）。白名単を外すと云台が動く
        for name in ("SET_CONFIG", "SetPreset", "REBOOT", None):
            ok, detail, _ = execute({"command": name, "channel": 4, "arg": "1"}, self.nvr, self.ptz)
            self.assertFalse(ok, name)
            self.assertIn("受け付けません", detail)
        self.assertEqual(self.sim.presets, [])

    def test_nvr_failure_is_reported_not_raised(self):
        self.sim.fail_next = "html"
        self.back.queue.append({"id": "c5", "command": "SNAPSHOT", "channel": 2, "arg": None})
        self.loop().once()
        self.assertFalse(self.back.results[0]["ok"])
        self.assertNotIn("c5", self.back.images)

    def test_ping(self):
        self.back.queue.append({"id": "c6", "command": "PING", "channel": None, "arg": None})
        self.loop().once()
        self.assertEqual(self.back.results[0], {"id": "c6", "ok": True, "detail": "type=SIM-NVR"})

    def test_wrong_key_does_not_loop_hot_and_never_logs_the_key(self):
        with self.assertLogs("camera_agent.relay", level=logging.INFO) as logs:
            self.assertFalse(self.loop(key="b" * 40).once())
            self.assertFalse(self.loop(key="b" * 40).once())
            logging.getLogger("camera_agent.relay").info("marker")
        text = "\n".join(logs.output)
        self.assertIn("403", text)
        self.assertNotIn("b" * 40, text)
        self.assertNotIn(AGENT_KEY, text)

    def test_cut_response_while_polling_does_not_kill_the_loop(self):
        # 後端・nginx が頭だけ送って切ると IncompleteRead（OSError ではない）。漏れると中継の糸が永久に止まる
        self.back.cut.add("/api/camera-agent/commands")
        self.assertFalse(self.loop().once())

    def test_cut_response_while_returning_the_result_does_not_kill_the_loop(self):
        self.back.cut.add("/api/camera-agent/command-result")
        self.back.queue.append({"id": "c7", "command": "PING", "channel": None, "arg": None})
        self.assertTrue(self.loop().once())

    def test_run_survives_an_unexpected_error_and_keeps_polling(self):
        loop = self.loop()
        calls = []

        def boom():
            calls.append(1)
            if len(calls) == 1:
                raise RuntimeError("想定外")
            loop.stop.set()
            return True
        loop.once = boom
        import camera_agent.relay as relay_mod
        saved, relay_mod.RETRY_WAIT = relay_mod.RETRY_WAIT, 0.01
        try:
            loop.run()
        finally:
            relay_mod.RETRY_WAIT = saved
        self.assertEqual(len(calls), 2)

    def test_empty_poll_is_fine(self):
        self.assertTrue(self.loop().once())
        self.assertEqual(self.back.results, [])


class RelaySelfCheckTest(unittest.TestCase):
    def setUp(self):
        self.back = FakeBackend()

    def tearDown(self):
        self.back.close()

    def test_right_key_passes_and_takes_no_command(self):
        self.back.queue.append({"id": "waiting", "command": "PING", "channel": None, "arg": None})
        ok, text = check_relay(self.back.base, AGENT_KEY)
        self.assertTrue(ok, text)
        # 待っている命令を横取りしない（commands を叩かない）
        self.assertEqual(len(self.back.queue), 1)
        self.assertFalse(self.back.results[0]["ok"])

    def test_wrong_key_says_so(self):
        ok, text = check_relay(self.back.base, "b" * 40)
        self.assertFalse(ok)
        self.assertIn("CAMERA_AGENT_KEY", text)
        self.assertNotIn("b" * 40, text)

    def test_unreachable_is_ng_not_a_crash(self):
        ok, text = check_relay("http://127.0.0.1:9/api", AGENT_KEY, timeout=2)
        self.assertFalse(ok)


class RelayConfigTest(unittest.TestCase):
    BASE = {"CAMERA_NVR_BASE": "http://192.168.10.102", "CAMERA_NVR_USER": "u", "CAMERA_NVR_PASSWORD": "pw-SECRET-123",
            "CAMERA_STORE_DIR": "C:\\x", "CAMERA_VIEW_KEY": "k" * 32,
            "CAMERA_ALLOWED_ORIGINS": "https://app.recycle-navi.co.jp"}

    def test_relay_is_off_by_default(self):
        c = Config.from_env(self.BASE)
        self.assertEqual(c.relay_url, "")
        self.assertEqual(c.nvr_ptz_user, "")

    def test_relay_on(self):
        c = Config.from_env({**self.BASE, "CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api/",
                             "CAMERA_AGENT_KEY": AGENT_KEY, "CAMERA_NVR_PTZ_USER": "navi_ptz",
                             "CAMERA_NVR_PTZ_PASSWORD": "ptz-SECRET"})
        self.assertEqual(c.relay_url, "https://api.recycle-navi.co.jp/api")
        self.assertNotIn(AGENT_KEY, repr(c))
        self.assertNotIn("ptz-SECRET", repr(c))

    def test_bad_relay_settings_stop_at_startup(self):
        for extra in [
            {"CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api"},                       # 鍵なし
            {"CAMERA_AGENT_KEY": AGENT_KEY},                                                     # 先なし
            {"CAMERA_RELAY_URL": "http://api.recycle-navi.co.jp/api", "CAMERA_AGENT_KEY": AGENT_KEY},  # 平文
            {"CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api", "CAMERA_AGENT_KEY": "short"},
            {"CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api", "CAMERA_AGENT_KEY": "（大王が自分で貼る）"},
            {"CAMERA_RELAY_URL": "https://api.recycle-navi.co.jp/api", "CAMERA_AGENT_KEY": "k" * 32},  # 閲覧鍵と同じ
            {"CAMERA_NVR_PTZ_USER": "navi_ptz"},                                                  # 暗証なし
        ]:
            with self.assertRaises(ConfigError, msg=str(extra)):
                Config.from_env({**self.BASE, **extra})


if __name__ == "__main__":
    unittest.main()
