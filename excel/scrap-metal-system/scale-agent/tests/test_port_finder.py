"""秤の線の口を自分で探す（11-09 USB の差し口を替えて COM3 → COM4 になり、開単頁が大秤を読めなくなった）。"""
import threading
import time
import unittest
from decimal import Decimal

from scale_agent import agent as agent_mod
from scale_agent import port_finder
from scale_agent.agent import Config, ScaleWorker
from scale_agent.frames import make_parser
from scale_agent.serial_port import SerialParams
from scale_agent.sim_scale import frame_nu01a

E71 = SerialParams(9600, 7, "E", 1)
GOOD = frame_nu01a(Decimal("1070"), True)
HKLM = "HKLM"


class FakeKey:
    def __init__(self, values=None, subkeys=None):
        self.values = values or {}
        self.subkeys = subkeys or {}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeWinreg:
    """レジストリの写し。SERIALCOMM（いま刺さっている口）と USB の Enum（昔の差し口の分も残る）"""
    HKEY_LOCAL_MACHINE = HKLM

    def __init__(self, present, usb):
        self.tree = {
            r"HARDWARE\DEVICEMAP\SERIALCOMM": FakeKey({f"\\Device\\x{i}": p for i, p in enumerate(present)}),
            r"SYSTEM\CurrentControlSet\Enum\USB\VID_056E&PID_5004": FakeKey(subkeys={
                f"inst{i}": FakeKey(subkeys={"Device Parameters": FakeKey({"PortName": p})}) for i, p in enumerate(usb)}),
        }

    def OpenKey(self, parent, path):
        if parent == HKLM:
            if path not in self.tree:
                raise OSError(path)
            return self.tree[path]
        node = parent
        for part in path.split("\\"):
            if part not in node.subkeys:
                raise OSError(path)
            node = node.subkeys[part]
        return node

    def EnumValue(self, key, i):
        items = list(key.values.items())
        if i >= len(items):
            raise OSError("no more")
        return (items[i][0], items[i][1], 1)

    def EnumKey(self, key, i):
        names = list(key.subkeys)
        if i >= len(names):
            raise OSError("no more")
        return names[i]

    def QueryValueEx(self, key, name):
        if name not in key.values:
            raise OSError(name)
        return key.values[name], 1


class FakePort:
    def __init__(self, name, chunks, log):
        self.name, self.chunks, self.log = name, list(chunks), log
        self.closed = False

    def read(self, size=256):
        if self.closed:
            raise OSError(f"{self.name} closed")
        time.sleep(0.001)
        return self.chunks.pop(0) if self.chunks else b""

    def write(self, data):
        self.log.append(("write", self.name, data))

    def close(self):
        self.closed = True


class FakeLine:
    """口ごとの線。streams[口] = 毎回開いた時に流れる中身。None は開けない口（無い・使用中）"""

    def __init__(self, streams):
        self.streams = streams
        self.opened, self.log, self.ports = [], [], []

    def open(self, name, params):
        self.opened.append(name)
        stream = self.streams.get(name)
        if stream is None:
            raise OSError(f"{name} を開けません")
        port = FakePort(name, stream, self.log)
        self.ports.append(port)
        return port


class StepClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        self.t += 0.01
        return self.t


class ListingTest(unittest.TestCase):
    def test_present_ports_sorted_by_number(self):
        reg = FakeWinreg(["COM10", "COM4", "COM1"], [])
        self.assertEqual(port_finder.present_ports(reg), ["COM1", "COM4", "COM10"])

    def test_usb_ports_include_old_plug_positions(self):
        reg = FakeWinreg(["COM4"], ["COM3", "COM4"])
        self.assertEqual(port_finder.usb_ports(winreg=reg), ["COM3", "COM4"])

    def test_no_winreg_means_no_ports(self):
        self.assertEqual(port_finder.present_ports(None) if port_finder._winreg() is None else [], [])

    def test_order_preferred_then_cable_only_skipping_unplugged_and_claimed(self):
        # 設定は COM3 だが抜けている。秤の線は COM4 と COM6（COM6 は他の秤が使っている）。COM5 は線でないので試さない
        order = port_finder.candidates("COM3", ["COM1", "COM4", "COM5", "COM6"], ["COM3", "COM4", "COM6"], exclude=["COM6"])
        self.assertEqual(order, ["COM4"])

    def test_preferred_first_when_present(self):
        # 線でない口でも設定に書けば試す
        self.assertEqual(port_finder.candidates("com5", ["COM4", "COM5"], ["COM4"]), ["COM5", "COM4"])

    def test_auto_tries_only_the_scale_cable(self):
        # 🔴 主板の COM1 は auto では触らない（11-09 事務所 PC に実在）
        self.assertEqual(port_finder.candidates("auto", ["COM1", "COM4"], ["COM4"]), ["COM4"])
        self.assertEqual(port_finder.candidates("auto", ["COM1"], []), [])

    def test_searchable_settings(self):
        for v in ("auto", "AUTO", "COM3", "com12", r"\\.\COM12"):
            self.assertTrue(port_finder.is_searchable(v), v)
        for v in ("/dev/ttyUSB0", "usb:pl2303", "/dev/ttys004"):
            self.assertFalse(port_finder.is_searchable(v), v)


class FindTest(unittest.TestCase):
    def parser(self):
        return make_parser("nu01a", None, None)

    def test_moved_from_com3_to_com4_is_found(self):
        """11-09 の実際: 設定 COM3・線は COM4 に振り直された・COM1 は別の機器で雑音"""
        reg = FakeWinreg(["COM1", "COM4"], ["COM3", "COM4"])
        line = FakeLine({"COM1": [b"\x00garbage\r\n"] * 50, "COM4": [GOOD] * 50})
        name, port = port_finder.find("COM3", E71, self.parser, line.open, clock=StepClock(), winreg=reg)
        self.assertEqual(name, "COM4")
        self.assertFalse(port.closed)  # 開いたまま渡す（閉じて開き直す間に他に取られない）
        self.assertEqual(line.opened, ["COM4"])  # 秤の線の口を先に試す
        self.assertEqual(line.log, [])  # 🔴 秤へは何も送らない

    def test_other_cable_is_not_touched_unless_written(self):
        reg = FakeWinreg(["COM1", "COM5"], [])  # 線の身分が引けない（別の型の線）
        line = FakeLine({"COM1": [b"\x02junk\x03x\r\n"] * 500, "COM5": [GOOD] * 50})
        self.assertEqual(port_finder.find("auto", E71, self.parser, line.open, clock=StepClock(), seconds=1.0, winreg=reg),
                         (None, None))
        self.assertEqual(line.opened, [])  # 🔴 一度も開かない
        name, _ = port_finder.find("COM5", E71, self.parser, line.open, clock=StepClock(), seconds=1.0, winreg=reg)
        self.assertEqual(name, "COM5")  # 設定に書けば使える
        self.assertEqual(line.opened, ["COM5"])

    def test_silent_scale_never_opens_motherboard_com1(self):
        """秤が黙っている（夜に電源を切った）間、探し直しても COM1 は開かない"""
        reg = FakeWinreg(["COM1", "COM3"], ["COM3"])
        line = FakeLine({"COM1": [b"\x00"] * 500, "COM3": [b""] * 500})
        for _ in range(3):
            self.assertEqual(port_finder.find("auto", E71, self.parser, line.open, clock=StepClock(), seconds=1.0, winreg=reg),
                             (None, None))
        self.assertEqual(line.opened, ["COM3"] * 3)

    def test_written_port_that_is_not_the_scale_is_closed(self):
        """設定に書いた口が秤でない（雑音だけ）→ 飛ばして秤の線の口へ。開いた口は必ず閉じる
        （WinSerialPort に __del__ は無い。閉じ忘れると探すたびに把手が漏れ、その口を他のプログラムが開けなくなる・#1472 の A 意見 3）"""
        reg = FakeWinreg(["COM1", "COM4"], ["COM4"])
        line = FakeLine({"COM1": [b"\x00garbage\r\n"] * 500, "COM4": [GOOD] * 50})
        name, port = port_finder.find("COM1", E71, self.parser, line.open, clock=StepClock(), seconds=1.0, winreg=reg)
        self.assertEqual(name, "COM4")
        self.assertEqual(line.opened, ["COM1", "COM4"])
        com1 = line.ports[0]
        self.assertEqual(com1.name, "COM1")
        self.assertTrue(com1.closed)  # 🔴 秤でない口は閉じて返す
        self.assertFalse(port.closed)

    def test_busy_port_is_skipped(self):
        """Serister が COM4 を開いている間は開けない → 見つからないと正直に返す"""
        reg = FakeWinreg(["COM4"], ["COM4"])
        line = FakeLine({"COM4": None})
        self.assertEqual(port_finder.find("COM3", E71, self.parser, line.open, clock=StepClock(), winreg=reg),
                         (None, None))

    def test_nothing_plugged(self):
        reg = FakeWinreg([], ["COM3"])
        line = FakeLine({})
        self.assertEqual(port_finder.find("COM3", E71, self.parser, line.open, clock=StepClock(), winreg=reg),
                         (None, None))
        self.assertEqual(line.opened, [])


class RecordingApi:
    def __init__(self):
        self.posts = []
        self.lock = threading.Lock()

    def post(self, path, body, timeout=5.0):
        with self.lock:
            self.posts.append((path, dict(body)))
        if path == "/scale-agent/commands":
            time.sleep(0.05)
            return {"command": None}
        return {"seq": 1}

    def of(self, path):
        with self.lock:
            return [b for p, b in self.posts if p == path]


def truck_env(port="COM3"):
    return {"SCALE_AGENT_KEY": "k" * 20, "SCALES": "truck", "SCALE_TRUCK_PORT": port, "SCALE_TRUCK_BAUD": "9600",
            "SCALE_TRUCK_DATA_BITS": "7", "SCALE_TRUCK_PARITY": "E", "SCALE_TRUCK_FORMAT": "nu01a"}


def wait_for(cond, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.01)
    return False


class WorkerTest(unittest.TestCase):
    """読む糸が口を探し、線が替わったら探し直し、状態をサーバへ知らせる"""

    def setUp(self):
        self.saved = (agent_mod.PORT_SILENCE, agent_mod.SEARCH_RETRY)
        agent_mod.PORT_SILENCE, agent_mod.SEARCH_RETRY = 0.3, 0.05
        self.stop = threading.Event()
        self.addCleanup(self.stop.set)
        self.addCleanup(lambda: setattr(agent_mod, "PORT_SILENCE", self.saved[0]) or
                        setattr(agent_mod, "SEARCH_RETRY", self.saved[1]))

    def start(self, finder):
        cfg = Config.from_env(truck_env())
        self.api = RecordingApi()
        logs = []
        w = ScaleWorker(cfg.scales[0], "office-truck", self.api, self.stop, time.monotonic, logs.append, finder=finder)
        for t in w.threads():
            t.start()
        return w, logs

    def test_replug_to_another_port_is_followed(self):
        """COM3 で読めていた線を抜いて別の口へ挿す → 人が設定を直さなくても COM4 で読み続ける"""
        com3 = FakePort("COM3", [GOOD] * 20, [])
        com4 = FakePort("COM4", [frame_nu01a(Decimal("900"), True)] * 100000, [])
        answers = [("COM3", com3), ("COM4", com4)]

        def finder(*a, **k):
            return answers.pop(0) if answers else (None, None)

        w, logs = self.start(finder)
        self.assertTrue(wait_for(lambda: w.port_name == "COM4"), logs)
        self.assertTrue(wait_for(lambda: w.state.value == Decimal("900")), logs)
        self.assertTrue(com3.closed)
        # 探すのが一瞬だと「探しています」は送られずに畳まれてよい。最後に送ったのは COM4 で繋がった姿
        self.assertTrue(wait_for(lambda: (self.api.of("/scale-agent/port-status") or [{}])[-1]
                                 == {"source": "truck", "state": "CONNECTED", "port": "COM4", "agentId": "office-truck"}),
                        self.api.of("/scale-agent/port-status"))
        self.assertTrue(any("COM4 で見つけました" in m and "（前は COM3）" in m for m in logs), logs)

    def test_not_found_is_reported_and_retried(self):
        calls = []

        def finder(*a, **k):
            calls.append(1)
            return None, None

        w, logs = self.start(finder)
        self.assertTrue(wait_for(lambda: len(calls) >= 3))
        self.assertTrue(wait_for(lambda: any(b["state"] == "NOT_FOUND" for b in self.api.of("/scale-agent/port-status"))))
        self.assertEqual(self.api.of("/scale-agent/reading"), [])  # 値が無いのに送らない
        self.assertEqual(w.port_state, "NOT_FOUND")

    def test_old_server_without_endpoint_does_not_stop_reading(self):
        class OldServer(RecordingApi):
            def post(self, path, body, timeout=5.0):
                if path == "/scale-agent/port-status":
                    raise OSError("HTTP Error 404")
                return super().post(path, body, timeout)

        port = FakePort("COM4", [GOOD] * 100000, [])
        cfg = Config.from_env(truck_env())
        api = OldServer()
        w = ScaleWorker(cfg.scales[0], "office-truck", api, self.stop, time.monotonic, lambda m: None,
                        finder=lambda *a, **k: ("COM4", port))
        for t in w.threads():
            t.start()
        self.assertTrue(wait_for(lambda: api.of("/scale-agent/reading")))

    def test_found_port_is_claimed_and_released_for_the_other_scale(self):
        """2 台とも探す設定のとき: 見つけた口は claimed へ載せ（もう 1 台はそこを探さない）、
        口を閉じたら外す（線を挿し替えたら相手がその口を使える）・#1472 の A 意見 4（P8/P9）"""
        claimed = {"small": "COM5"}  # 小秤が COM5 を使っている
        com4 = FakePort("COM4", [GOOD] * 20, [])  # 20 帧で黙る → 探し直し
        seen = []  # 探すたびの (exclude, その時の claimed)

        def finder(*a, exclude=(), **k):
            seen.append((list(exclude), dict(claimed)))
            return ("COM4", com4) if len(seen) == 1 else (None, None)

        cfg = Config.from_env(truck_env())
        w = ScaleWorker(cfg.scales[0], "office-truck", RecordingApi(), self.stop, time.monotonic, lambda m: None,
                        finder=finder, claimed=claimed)
        for t in w.threads():
            t.start()
        self.assertTrue(wait_for(lambda: len(seen) >= 2), seen)
        self.assertEqual(seen[0], (["COM5"], {"small": "COM5"}))  # 小秤の口を避けて探す
        self.assertEqual(seen[1], (["COM5"], {"small": "COM5"}))  # 🔴 閉じた COM4 は claimed から外れている（P9）
        self.assertTrue(com4.closed)

    def test_found_port_is_in_claimed_while_open(self):
        claimed = {}
        port = FakePort("COM4", [GOOD] * 100000, [])
        cfg = Config.from_env(truck_env())
        w = ScaleWorker(cfg.scales[0], "office-truck", RecordingApi(), self.stop, time.monotonic, lambda m: None,
                        finder=lambda *a, **k: ("COM4", port), claimed=claimed)
        for t in w.threads():
            t.start()
        self.assertTrue(wait_for(lambda: claimed.get("truck") == "COM4"), claimed)  # 🔴 P8: 相手の exclude に入る

    def test_search_log_is_one_line_per_interval_while_not_found(self):
        """夜に秤の電源を切っている間、同じ「探します」は 10 分に 1 行まで（A 意見 5）。探す回数は減らさない"""
        t = [0.0]
        logs, calls = [], []

        def finder(*a, log=None, **k):
            calls.append(1)
            t[0] += 8.0  # 1 回探すと約 8 秒（聞く 3 秒＋待つ 5 秒）
            log("秤の口を探します: 試す順 COM3")
            return None, None

        cfg = Config.from_env(truck_env())
        w = ScaleWorker(cfg.scales[0], "office-truck", RecordingApi(), self.stop, lambda: t[0], logs.append,
                        finder=finder)
        for _ in range(200):  # 約 27 分
            w._search()
        self.assertEqual(len(calls), 200)
        searching = [m for m in logs if "探します" in m]
        self.assertEqual(len(searching), 3, searching)  # 0 分・10 分・20 分
        self.assertNotIn("省きました", searching[0])
        self.assertIn("同じ行を 74 回省きました", searching[1])
        # 試す順が変わった（線を挿した）ら待たずに出す
        def finder2(*a, log=None, **k):
            log("秤の口を探します: 試す順 COM3, COM4")
            return None, None
        w.finder = finder2
        w._search()
        self.assertIn("COM3, COM4", logs[-1])

    def test_fixed_tty_setting_does_not_search(self):
        cfg = Config.from_env(truck_env("/dev/ttyUSB0"))
        w = ScaleWorker(cfg.scales[0], "a", RecordingApi(), self.stop, time.monotonic, lambda m: None)
        self.assertIsNone(w.finder)
        self.assertEqual(w.port_state, "FIXED")


if __name__ == "__main__":
    unittest.main()
