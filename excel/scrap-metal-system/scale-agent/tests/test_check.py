"""自己点検（check.py）: どの輪が切れているかを正しく名指すか。偽の口・偽の HTTP で回す（実機・実サーバに触れない）"""
import unittest
import urllib.error

from scale_agent import check
from scale_agent.agent import Config
from tests.test_nu01a import wire

ENV = {"SCALE_AGENT_KEY": "k" * 20, "SCALES": "truck", "SCALE_TRUCK_PORT": "COM3", "SCALE_TRUCK_BAUD": "9600",
       "SCALE_TRUCK_DATA_BITS": "7", "SCALE_TRUCK_PARITY": "E", "SCALE_TRUCK_FORMAT": "nu01a"}


class FakePort:
    def __init__(self, chunks, closed):
        self.chunks, self.closed = list(chunks), closed

    def read(self, n):
        return self.chunks.pop(0) if self.chunks else b""

    def close(self):
        self.closed.append(1)


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        self.t += 0.5
        return self.t


def opener_with(chunks, closed=None):
    closed = closed if closed is not None else []
    return lambda path, params: FakePort(chunks, closed)


def boom(path, params):
    raise OSError("could not open port 'COM3': PermissionError(13)")


def scale(env=ENV):
    return Config.from_env(dict(env)).scales[0]


class ConfigTest(unittest.TestCase):
    def test_ok(self):
        step, cfg = check.check_config(ENV)
        self.assertTrue(step.ok)
        self.assertIsNotNone(cfg)

    def test_placeholder_key_is_ng_and_never_printed(self):
        step, cfg = check.check_config({**ENV, "SCALE_AGENT_KEY": "（大王が自分で貼る）"})
        self.assertFalse(step.ok)
        self.assertIsNone(cfg)

    def test_empty_key(self):
        self.assertFalse(check.check_config({**ENV, "SCALE_AGENT_KEY": ""})[0].ok)

    def test_bad_config_is_ng_not_a_crash(self):
        step, cfg = check.check_config({**ENV, "SCALE_TRUCK_PORT": ""})
        self.assertFalse(step.ok)
        self.assertIsNone(cfg)

    def test_detail_never_contains_key(self):
        self.assertNotIn(ENV["SCALE_AGENT_KEY"], check.check_config(ENV)[0].detail)


class NetworkTest(unittest.TestCase):
    def test_dns_fail(self):
        def resolve(h, p):
            raise OSError("no dns")
        s = check.check_network("api.x", resolve=resolve)
        self.assertFalse(s.ok)
        self.assertIn("名前", s.detail)

    def test_connect_fail(self):
        def connect(a, timeout):
            raise OSError("refused")
        s = check.check_network("api.x", connect=connect, resolve=lambda h, p: [])
        self.assertFalse(s.ok)
        self.assertIn("繋がりません", s.detail)

    def test_ok(self):
        class C:
            def close(self): pass
        self.assertTrue(check.check_network("api.x", connect=lambda a, timeout: C(), resolve=lambda h, p: []).ok)


class NetworkPortTest(unittest.TestCase):
    def ports(self, base):
        seen = []

        class C:
            def close(self): pass
        env = {**ENV, "SCALE_API_BASE": base}
        check.run(env, 1, out=lambda l: None,
                  net=dict(connect=lambda a, timeout: (seen.append(a[1]), C())[1], resolve=lambda h, p: seen.append(p)),
                  srv=dict(http=lambda r: (200, b'{"status":"UP"}')),
                  scale=dict(opener=boom, clock=Clock()))
        return seen

    def test_explicit_port_is_used(self):
        self.assertEqual(self.ports("http://localhost:8080/api"), [8080, 8080])

    def test_https_default_443(self):
        self.assertEqual(self.ports("https://api.x/api"), [443, 443])

    def test_http_default_80(self):
        self.assertEqual(self.ports("http://api.x/api"), [80, 80])


class ServerTest(unittest.TestCase):
    def test_up(self):
        self.assertTrue(check.check_server("https://a/api", http=lambda r: (200, b'{"status":"UP"}')).ok)

    def test_down(self):
        self.assertFalse(check.check_server("https://a/api", http=lambda r: (200, b'{"status":"DOWN"}')).ok)

    def test_503(self):
        self.assertFalse(check.check_server("https://a/api", http=lambda r: (503, b"")).ok)

    def test_not_json(self):
        self.assertFalse(check.check_server("https://a/api", http=lambda r: (200, b"<html>")).ok)

    def test_unreachable(self):
        def http(r):
            raise urllib.error.URLError("timed out")
        self.assertFalse(check.check_server("https://a/api", http=http).ok)


class KeyTest(unittest.TestCase):
    cfg = Config.from_env(dict(ENV))

    def test_400_means_key_accepted(self):
        self.assertTrue(check.check_key(self.cfg, http=lambda r: (400, b"")).ok)

    def test_403_means_wrong_key(self):
        s = check.check_key(self.cfg, http=lambda r: (403, b""))
        self.assertFalse(s.ok)
        self.assertIn("断りました", s.detail)

    def test_200_is_unexpected_not_ok(self):
        # 200 は「重量を受け取った」ことになる＝こちらの想定外。OK にしない
        self.assertFalse(check.check_key(self.cfg, http=lambda r: (200, b"")).ok)

    def test_request_carries_key_and_no_weight(self):
        seen = {}

        def http(r):
            seen["h"], seen["body"], seen["m"] = dict(r.header_items()), r.data, r.get_method()
            return 400, b""
        check.check_key(self.cfg, http=http)
        self.assertEqual(seen["h"]["X-scale-key"], ENV["SCALE_AGENT_KEY"])
        self.assertEqual(seen["m"], "POST")
        self.assertNotIn(b"value", seen["body"])
        self.assertNotIn(b"stable", seen["body"])


class ScaleTest(unittest.TestCase):
    def test_port_cannot_open(self):
        s = check.check_scale(scale(), 3, opener=boom, clock=Clock())
        self.assertFalse(s.ok)
        self.assertIn("口を開けません", s.detail)

    def test_silent_scale(self):
        closed = []
        s = check.check_scale(scale(), 3, opener=opener_with([], closed), clock=Clock())
        self.assertFalse(s.ok)
        self.assertIn("1 バイトも", s.detail)
        self.assertEqual(closed, [1])

    def test_garbage_bytes(self):
        s = check.check_scale(scale(), 3, opener=opener_with([b"\xff\xfe\x00garbage"]), clock=Clock())
        self.assertFalse(s.ok)
        self.assertIn("読める形が 0 件", s.detail)

    def test_bad_bcc_is_not_ok(self):
        s = check.check_scale(scale(), 3, opener=opener_with([wire(b"01MN+01550", bcc=0x41)]), clock=Clock())
        self.assertFalse(s.ok)
        self.assertIn("捨てた 1", s.detail)

    def test_good_frames(self):
        closed = []
        chunks = [wire(b"01SN+01070")] * 4
        s = check.check_scale(scale(), 3, opener=opener_with(chunks, closed), clock=Clock())
        self.assertTrue(s.ok, s.detail)
        self.assertIn("1070", s.detail)
        self.assertEqual(closed, [1])

    def test_read_error_midway(self):
        class Bad(FakePort):
            def read(self, n):
                raise OSError("device gone")
        s = check.check_scale(scale(), 3, opener=lambda p, q: Bad([], []), clock=Clock())
        self.assertFalse(s.ok)
        self.assertIn("切れました", s.detail)


class RunTest(unittest.TestCase):
    def go(self, **inject):
        lines = []
        ok = check.run(ENV, 3, out=lines.append, **inject)
        return ok, "\n".join(lines)

    def healthy(self):
        class C:
            def close(self): pass
        return dict(
            net=dict(connect=lambda a, timeout: C(), resolve=lambda h, p: []),
            srv=dict(http=lambda r: (200, b'{"status":"UP"}') if r.get_method() == "GET" else (400, b"")),
            scale=dict(opener=opener_with([wire(b"01SN+01070")] * 4), clock=Clock()),
        )

    def test_all_ok(self):
        ok, text = self.go(**self.healthy())
        self.assertTrue(ok, text)
        self.assertNotIn("NG", text.replace("NG があります", ""))
        self.assertNotIn(ENV["SCALE_AGENT_KEY"], text)

    def test_network_down_skips_server_and_key_but_still_checks_scale(self):
        h = self.healthy()

        def resolve(host, port):
            raise OSError("down")
        h["net"] = dict(resolve=resolve)
        ok, text = self.go(**h)
        self.assertFalse(ok)
        self.assertIn("[NG] ネットワーク", text)
        self.assertNotIn("[OK] サーバ", text)
        self.assertNotIn("鍵:", text)
        self.assertIn("[OK] 秤", text)   # 秤の輪はネットと別に見える＝「秤は無実」と言える

    def test_wrong_key_names_key(self):
        h = self.healthy()
        h["srv"] = dict(http=lambda r: (200, b'{"status":"UP"}') if r.get_method() == "GET" else (403, b""))
        ok, text = self.go(**h)
        self.assertFalse(ok)
        self.assertIn("[NG] 鍵", text)
        self.assertIn("[OK] サーバ", text)

    def test_scale_off_names_scale_only(self):
        h = self.healthy()
        h["scale"] = dict(opener=opener_with([]), clock=Clock())
        ok, text = self.go(**h)
        self.assertFalse(ok)
        self.assertIn("[NG] 秤", text)
        self.assertIn("[OK] 鍵", text)

    def test_bad_config_stops_early(self):
        lines = []
        self.assertFalse(check.run({**ENV, "SCALE_AGENT_KEY": ""}, 3, out=lines.append))
        self.assertEqual(sum(1 for l in lines if l.startswith("[")), 1)


if __name__ == "__main__":
    unittest.main()
