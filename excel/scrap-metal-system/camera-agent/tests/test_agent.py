"""カメラ代理の第 1 期の試験（模擬 NVR → 抓拍 → 置き場 → LAN 配信 を本物の HTTP で通す）。"""
import json
import logging
import os
import tempfile
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from camera_agent import view_token
from camera_agent.capture import capture
from camera_agent.config import Config, ConfigError, load_env
from camera_agent.nvr import NvrClient, NvrError
from camera_agent.server import PhotoServer
from camera_agent.sim_nvr import SIM_PASS, SIM_USER, SimNvr
from camera_agent.store import JST, PhotoStore, StoreFull

KEY = b"k" * 40
ORIGIN = "https://app.recycle-navi.co.jp"
MB = 1024 * 1024


class Clock:
    def __init__(self):
        self.t = datetime(2026, 11, 10, 9, 0, tzinfo=JST)

    def __call__(self):
        return self.t


def big_disk(_):
    return 10_000 * MB


class NvrTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sim = SimNvr().start()

    @classmethod
    def tearDownClass(cls):
        cls.sim.stop()

    def test_digest_snapshot(self):
        jpeg = NvrClient(self.sim.base, SIM_USER, SIM_PASS).snapshot(4)
        self.assertTrue(jpeg.startswith(b"\xff\xd8\xff"))
        self.assertIn(b"ch4", jpeg)

    def test_wrong_password_is_auth_and_hides_password(self):
        with self.assertRaises(NvrError) as cm:
            NvrClient(self.sim.base, SIM_USER, "wrong-secret-xyz").snapshot(4)
        self.assertEqual(cm.exception.code, "auth")
        self.assertNotIn("wrong-secret-xyz", str(cm.exception))

    def test_unreachable(self):
        with self.assertRaises(NvrError) as cm:
            NvrClient("http://127.0.0.1:9", SIM_USER, SIM_PASS, timeout=1).snapshot(1)
        self.assertEqual(cm.exception.code, "unreachable")

    def test_non_jpeg_is_rejected(self):
        self.sim.fail_next = "html"
        with self.assertRaises(NvrError) as cm:
            NvrClient(self.sim.base, SIM_USER, SIM_PASS).snapshot(1)
        self.assertEqual(cm.exception.code, "bad_image")

    def test_server_error(self):
        self.sim.fail_next = "500"
        with self.assertRaises(NvrError) as cm:
            NvrClient(self.sim.base, SIM_USER, SIM_PASS).snapshot(1)
        self.assertEqual(cm.exception.code, "http")


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.clock = Clock()
        self.free = 10_000 * MB
        self.store = PhotoStore(self.dir.name, max_bytes=1000, min_free_bytes=100 * MB, retention_days=30,
                                now=self.clock, disk_free=lambda _: self.free)

    def tearDown(self):
        self.store.close()
        self.dir.cleanup()

    def jpeg(self, n=100):
        return b"\xff\xd8\xff" + b"x" * (n - 3)

    def test_single_photo_bigger_than_the_cap_is_refused(self):
        self.store.save("slip:1", "site", 4, self.jpeg())
        with self.assertRaises(StoreFull):
            self.store.save("slip:2", "site", 4, self.jpeg(1001))
        self.assertEqual(len(self.store.by_ref("slip:1")), 1)   # 既存を消してまで入れない

    def test_save_and_read_back(self):
        p = self.store.save("slip:123", "site", 4, self.jpeg(), {"weightKg": "1234.5"})
        got, path = self.store.get(p.id)
        self.assertEqual(got.ref, "slip:123")
        self.assertEqual(got.meta, {"weightKg": "1234.5"})
        self.assertEqual(got.captured_at, "2026-11-10T09:00:00+09:00")
        with open(path, "rb") as f:
            self.assertEqual(f.read(), self.jpeg())
        self.assertEqual([x.id for x in self.store.by_ref("slip:123")], [p.id])
        self.assertFalse(any(n.endswith(".part") for _, _, fs in os.walk(self.dir.name) for n in fs))

    def test_bad_ref_or_kind(self):
        for ref in ("slip:", "slip:1/../x", "other:1", "slip:1;drop"):
            with self.assertRaises(ValueError):
                self.store.save(ref, "site", 1, self.jpeg())
        with self.assertRaises(ValueError):
            self.store.save("slip:1", "selfie", 1, self.jpeg())

    def test_cap_evicts_oldest_first(self):
        ids = []
        for i in range(10):
            self.clock.t += timedelta(minutes=1)
            ids.append(self.store.save("slip:1", "site", 1, self.jpeg()).id)
        self.clock.t += timedelta(minutes=1)
        newest = self.store.save("slip:2", "site", 1, self.jpeg(300)).id
        left = {p.id for p in self.store.by_ref("slip:1")}
        self.assertEqual(left, set(ids[3:]))              # 古い 3 枚が消えて 1000 バイトに収まる
        self.assertLessEqual(self.store.stats()["bytes"], 1000)
        self.assertIsNotNone(self.store.get(newest))
        self.assertIsNone(self.store.get(ids[0]))

    def test_low_disk_refuses_instead_of_filling(self):
        self.free = 100 * MB + 50
        with self.assertRaises(StoreFull):
            self.store.save("slip:1", "site", 1, self.jpeg())
        self.assertEqual(self.store.stats()["count"], 0)

    def test_purge_expired_uses_current_retention(self):
        old = self.store.save("slip:1", "site", 1, self.jpeg()).id
        self.clock.t += timedelta(days=10)
        mid = self.store.save("slip:1", "site", 1, self.jpeg()).id
        self.clock.t += timedelta(days=21)                 # old は 31 日前・mid は 21 日前
        self.assertEqual(self.store.purge_expired(), 1)
        self.assertIsNone(self.store.get(old))
        self.assertIsNotNone(self.store.get(mid))
        self.store.retention_days = 7                      # 設定で短くしたら次の掃除で効く
        self.assertEqual(self.store.purge_expired(), 1)
        self.assertEqual(self.store.stats()["count"], 0)
        self.assertEqual([n for n in os.listdir(self.dir.name) if n[:4] == "2026"], [])

    def test_manual_delete(self):
        p = self.store.save("slip:1", "site", 1, self.jpeg())
        _, path = self.store.get(p.id)
        self.assertTrue(self.store.delete(p.id))
        self.assertFalse(os.path.exists(path))
        self.assertFalse(self.store.delete(p.id))
        self.assertFalse(self.store.delete("../../photos.db"))


class TokenTest(unittest.TestCase):
    def test_round_trip(self):
        t = view_token.sign(KEY, ["slip:1", "weigh:9"], ttl=300, now=1000)
        self.assertEqual(view_token.verify(KEY, t, now=1100), frozenset({"slip:1", "weigh:9"}))

    def test_rejects_expired_tampered_wrong_key_and_too_long(self):
        t = view_token.sign(KEY, ["slip:1"], ttl=300, now=1000)
        self.assertIsNone(view_token.verify(KEY, t, now=1301))
        head, body, sig = t.split(".")
        forged = view_token.sign(b"x" * 40, ["slip:2"], ttl=300, now=1000).split(".")[1]
        self.assertIsNone(view_token.verify(KEY, f"{head}.{forged}.{sig}", now=1100))
        self.assertIsNone(view_token.verify(b"z" * 40, t, now=1100))
        self.assertIsNone(view_token.verify(KEY, view_token.sign(KEY, ["slip:1"], ttl=3600, now=1000), now=1100))
        for junk in ("", "cam1", "cam2.a.b", "cam1.!!.!!"):
            self.assertIsNone(view_token.verify(KEY, junk, now=1100))


class ConfigTest(unittest.TestCase):
    BASE = {"CAMERA_NVR_BASE": "http://192.168.10.102", "CAMERA_NVR_USER": "u", "CAMERA_NVR_PASSWORD": "pw-SECRET-123",
            "CAMERA_STORE_DIR": "C:\\x", "CAMERA_VIEW_KEY": "k" * 32, "CAMERA_ALLOWED_ORIGINS": ORIGIN}

    def test_ok_and_defaults(self):
        c = Config.from_env(self.BASE)
        self.assertEqual(c.retention_days, 30)
        self.assertEqual(c.allowed_origins, (ORIGIN,))
        self.assertNotIn("pw-SECRET-123", repr(c))   # 暗証番号を repr に出さない
        self.assertNotIn("kkkk", repr(c))

    def test_errors(self):
        for k in self.BASE:
            env = dict(self.BASE)
            del env[k]
            with self.assertRaises(ConfigError):
                Config.from_env(env)
        for bad in ({"CAMERA_ALLOWED_ORIGINS": "*"}, {"CAMERA_ALLOWED_ORIGINS": "http://evil.example"},
                    {"CAMERA_VIEW_KEY": "short"}, {"CAMERA_RETENTION_DAYS": "0"},
                    {"CAMERA_RETENTION_DAYS": "abc"}, {"CAMERA_NVR_BASE": "192.168.10.102"},
                    {"CAMERA_NVR_BASE": "http://u:pw-SECRET-123@192.168.10.102"}):
            with self.assertRaises(ConfigError, msg=str(bad)):
                Config.from_env({**self.BASE, **bad})


    def test_userinfo_in_base_does_not_leak(self):
        with self.assertRaises(ConfigError) as cm:
            Config.from_env({**self.BASE, "CAMERA_NVR_BASE": "http://u:pw-SECRET-123@192.168.10.102"})
        self.assertNotIn("pw-SECRET-123", str(cm.exception))


class EnvFileTest(unittest.TestCase):
    """README の手順（camera-agent.env を作って python -m … を叩く）がそのまま動くこと"""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, "camera-agent.env")

    def tearDown(self):
        self.dir.cleanup()

    def write(self, text, bom=False):
        with open(self.path, "w", encoding="utf-8-sig" if bom else "utf-8") as f:
            f.write(text)

    def test_file_is_read_and_process_env_wins(self):
        lines = [f"{k}={v}" for k, v in ConfigTest.BASE.items() if k != "CAMERA_NVR_USER"]
        self.write("# 見本\n\n" + "\n".join(lines) + '\nCAMERA_NVR_USER="from-file"\nCAMERA_RETENTION_DAYS = 45\n', bom=True)
        env = load_env({"CAMERA_AGENT_ENV": self.path, "CAMERA_RETENTION_DAYS": "60"})
        c = Config.from_env(env)
        self.assertEqual(c.nvr_user, "from-file")        # 引用符を外す・BOM で 1 行目が壊れない
        self.assertEqual(c.retention_days, 60)           # プロセスの環境変数が勝つ
        self.assertEqual(c.nvr_password, "pw-SECRET-123")

    def test_default_file_in_current_folder(self):
        self.write("CAMERA_NVR_USER=cwd-user\n")
        old = os.getcwd()
        os.chdir(self.dir.name)
        try:
            self.assertEqual(load_env({})["CAMERA_NVR_USER"], "cwd-user")
        finally:
            os.chdir(old)

    def test_missing_named_file_and_bad_line(self):
        with self.assertRaises(ConfigError):
            load_env({"CAMERA_AGENT_ENV": self.path + ".none"})
        self.write("CAMERA_NVR_PASSWORD pw-SECRET-123\n")
        with self.assertRaises(ConfigError) as cm:
            load_env({"CAMERA_AGENT_ENV": self.path})
        self.assertNotIn("pw-SECRET-123", str(cm.exception))   # 壊れた行の中身を出さない


class EndToEndTest(unittest.TestCase):
    """模擬 NVR → capture → 置き場 → LAN の HTTP → 画面と同じ要求（Origin 付き）"""

    @classmethod
    def setUpClass(cls):
        cls.sim = SimNvr().start()
        cls.dir = tempfile.TemporaryDirectory()
        cls.store = PhotoStore(cls.dir.name, 100 * MB, 1, 30, disk_free=big_disk)
        cls.nvr = NvrClient(cls.sim.base, SIM_USER, SIM_PASS)
        cls.server = PhotoServer(cls.store, KEY, (ORIGIN,), bind="127.0.0.1", port=0, nvr=cls.nvr)
        cls.server.start()
        cls.url = f"http://127.0.0.1:{cls.server.port}"
        cls.mine = capture(cls.nvr, cls.store, "slip:100", "site", 4)
        cls.other = capture(cls.nvr, cls.store, "slip:200", "site", 1)

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.store.close()
        cls.dir.cleanup()
        cls.sim.stop()

    def req(self, path, origin=ORIGIN, method="GET", data=None):
        r = urllib.request.Request(self.url + path, method=method, data=data,
                                   headers={"Origin": origin} if origin else {})
        try:
            with urllib.request.urlopen(r, timeout=5) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, dict(e.headers), e.read()

    def test_health_has_cors_and_pna_for_our_origin_only(self):
        code, h, body = self.req("/health")
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(body)["ok"])
        self.assertEqual(h.get("Access-Control-Allow-Origin"), ORIGIN)
        self.assertEqual(h.get("Access-Control-Allow-Private-Network"), "true")
        _, h2, _ = self.req("/health", origin="https://evil.example")
        self.assertNotIn("Access-Control-Allow-Origin", h2)
        self.assertNotIn("Access-Control-Allow-Private-Network", h2)

    def test_preflight(self):
        code, h, _ = self.req("/photos", method="OPTIONS")
        self.assertEqual(code, 204)
        self.assertEqual(h.get("Access-Control-Allow-Private-Network"), "true")
        self.assertEqual(h.get("Access-Control-Allow-Origin"), ORIGIN)

    def test_list_and_fetch_with_token(self):
        t = view_token.sign(KEY, ["slip:100"])
        code, _, body = self.req(f"/photos?ref=slip:100&t={t}")
        self.assertEqual(code, 200)
        photos = json.loads(body)["photos"]
        self.assertEqual([p["id"] for p in photos], [self.mine.id])
        code, h, img = self.req(f"/photos/{self.mine.id}.jpg?t={t}")
        self.assertEqual(code, 200)
        self.assertEqual(h.get("Content-Type"), "image/jpeg")
        self.assertIn(b"ch4", img)

    def test_no_token_wrong_ref_and_other_slip(self):
        self.assertEqual(self.req("/photos?ref=slip:100")[0], 401)
        self.assertEqual(self.req(f"/photos/{self.mine.id}.jpg?t=bogus")[0], 401)
        t = view_token.sign(KEY, ["slip:100"])
        self.assertEqual(self.req(f"/photos?ref=slip:200&t={t}")[0], 403)
        # 他の伝票の写真は「無い」と同じ 404（在ることを漏らさない）
        self.assertEqual(self.req(f"/photos/{self.other.id}.jpg?t={t}")[0], 404)
        self.assertEqual(self.req(f"/photos/{'a' * 24}.jpg?t={t}")[0], 404)

    def test_token_not_written_to_log(self):
        t = view_token.sign(KEY, ["slip:100"])
        with self.assertLogs("camera_agent.server", level=logging.INFO) as cm:
            self.req(f"/photos?ref=slip:100&t={t}")
        self.assertTrue(cm.output)
        self.assertFalse(any(t in line or "t=" in line for line in cm.output))



    # ---- 撮る・消す（第 2 期）----
    def test_capture_from_screen(self):
        t = view_token.sign(KEY, ["slip:300"])
        meta = json.dumps({"weightKg": 12340}).encode()
        code, h, body = self.req(f"/photos?ref=slip:300&kind=scale_gross&channel=4&t={t}", method="POST", data=meta)
        self.assertEqual(code, 201, body)
        self.assertEqual(h.get("Access-Control-Allow-Origin"), ORIGIN)
        p = json.loads(body)
        self.assertEqual((p["ref"], p["kind"], p["channel"], p["meta"]), ("slip:300", "scale_gross", 4, {"weightKg": 12340}))
        _, _, listing = self.req(f"/photos?ref=slip:300&t={t}")
        self.assertEqual([x["id"] for x in json.loads(listing)["photos"]], [p["id"]])

    def test_capture_guards(self):
        t = view_token.sign(KEY, ["slip:301"])
        self.assertEqual(self.req("/photos?ref=slip:301&kind=site&channel=4", method="POST", data=b"")[0], 401)
        self.assertEqual(self.req(f"/photos?ref=slip:999&kind=site&channel=4&t={t}", method="POST", data=b"")[0], 403)
        self.assertEqual(self.req(f"/photos?ref=slip:301&kind=selfie&channel=4&t={t}", method="POST", data=b"")[0], 400)
        self.assertEqual(self.req(f"/photos?ref=slip:301&kind=site&channel=99&t={t}", method="POST", data=b"")[0], 400)
        self.assertEqual(self.req(f"/photos?ref=slip:301&kind=site&channel=4&t={t}", method="POST", data=b"[1]")[0], 400)
        self.assertEqual(self.store.by_ref("slip:301"), [])

    def test_capture_nvr_failure_says_why_and_saves_nothing(self):
        t = view_token.sign(KEY, ["slip:302"])
        self.sim.fail_next = "html"
        code, _, body = self.req(f"/photos?ref=slip:302&kind=site&channel=4&t={t}", method="POST", data=b"")
        self.assertEqual(code, 503)
        self.assertEqual(json.loads(body), {"error": "nvr", "code": "bad_image"})
        self.assertEqual(self.store.by_ref("slip:302"), [])

    def test_delete_is_admin_only(self):
        p = capture(self.nvr, self.store, "slip:303", "site", 4)
        staff = view_token.sign(KEY, ["slip:303"])
        admin = view_token.sign(KEY, ["slip:303"], delete=True)
        admin_other = view_token.sign(KEY, ["slip:100"], delete=True)
        self.assertEqual(self.req(f"/photos/{p.id}.jpg?t={staff}", method="DELETE")[0], 403)
        self.assertEqual(self.req(f"/photos/{p.id}.jpg?t={admin_other}", method="DELETE")[0], 404)
        self.assertIsNotNone(self.store.get(p.id))
        self.assertEqual(self.req(f"/photos/{p.id}.jpg?t={admin}", method="DELETE")[0], 200)
        self.assertIsNone(self.store.get(p.id))

    def test_preflight_allows_post_and_delete(self):
        _, h, _ = self.req("/photos", method="OPTIONS")
        self.assertIn("POST", h.get("Access-Control-Allow-Methods", ""))
        self.assertIn("DELETE", h.get("Access-Control-Allow-Methods", ""))


class TokenVectorTest(unittest.TestCase):
    """後端 CameraViewTokenServiceTest と同じ見本（1 バイトでも違えば代理が後端のトークンを拒む）"""

    def test_vectors(self):
        self.assertEqual(view_token.sign(b"k" * 40, ["slip:1", "weigh:7"], ttl=300, now=1700000000),
                         "cam1.eyJleHAiOjE3MDAwMDAzMDAsInJlZnMiOlsic2xpcDoxIiwid2VpZ2g6NyJdfQ."
                         "lLhQZllebTmhdF1BpvkeFPYsk18Trzq_kn4lBijZwPo")
        g = view_token.verify_grant(b"k" * 40, view_token.sign(b"k" * 40, ["slip:1"], delete=True))
        self.assertTrue(g.can_delete)
        self.assertFalse(view_token.verify_grant(b"k" * 40, view_token.sign(b"k" * 40, ["slip:1"])).can_delete)


if __name__ == "__main__":
    unittest.main()
