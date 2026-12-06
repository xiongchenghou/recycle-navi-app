"""模擬秤（pty）→ エージェント → 偽のサーバ、を本物の道で通す。"""
import queue
import subprocess
import sys
import threading
import time
import unittest
from decimal import Decimal
from pathlib import Path

from scale_agent.agent import Agent, Config
from scale_agent.sim_scale import FLAGGED_REGEX

ROOT = Path(__file__).resolve().parents[1]


class FakeApi:
    def __init__(self):
        self.readings = []
        self.results = []
        self.commands = queue.Queue()
        self.lock = threading.Lock()

    def post(self, path, body, timeout=5.0):
        if path == "/scale-agent/reading":
            with self.lock:
                self.readings.append((time.monotonic(), body))
            return {"seq": 1}
        if path == "/scale-agent/commands":
            try:
                return {"command": self.commands.get(timeout=0.3)}
            except queue.Empty:
                return {"command": None}
        if path == "/scale-agent/command-result":
            with self.lock:
                self.results.append(body)
            return {"accepted": True}
        raise AssertionError(path)

    def last(self, source=None):
        with self.lock:
            got = [b for _, b in self.readings if source is None or b["source"] == source]
            return got[-1] if got else None


def wait_for(cond, timeout=6.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


def start_sim(test, *args):
    sim = subprocess.Popen([sys.executable, "-m", "scale_agent.sim_scale", *args],
                           cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)

    def cleanup():
        if sim.poll() is None:
            sim.kill()
        sim.wait()
        sim.stdout.close()
    test.addCleanup(cleanup)
    line = sim.stdout.readline().strip()
    test.assertTrue(line.startswith("SCALE_PORT="), line)
    return sim, line.split("=", 1)[1]


def start_agent(test, env):
    api = FakeApi()
    agent = Agent(Config.from_env(env), api=api, log=lambda *_: None)
    threading.Thread(target=agent.run, daemon=True).start()
    test.addCleanup(agent.stop.set)
    return agent, api


class EndToEndTest(unittest.TestCase):
    def setUp(self):
        self.sim, port = start_sim(self, "--scenario", "fixed", "--value", "128.400")
        self.agent, self.api = start_agent(self, {
            "SCALE_AGENT_KEY": "k", "SCALE_SMALL_PORT": port,
            "SCALE_SMALL_CMD_TARE": "T\\r\\n", "SCALE_AGENT_ID": "test"})

    def test_reading_becomes_stable_then_heartbeats(self):
        self.assertTrue(wait_for(lambda: (self.api.last() or {}).get("stable") is True))
        last = self.api.last()
        self.assertEqual(Decimal(last["value"]), Decimal("128.400"))
        self.assertEqual(last["source"], "small")
        self.assertEqual(last["agentId"], "test")
        # 最初は不安定で送り、約 1 秒後に安定で送る（同じ値でも安定への変化は送る）
        with self.api.lock:
            flags = [b["stable"] for _, b in self.api.readings]
        self.assertIn(False, flags)
        n = len(self.api.readings)
        time.sleep(2.2)
        with self.api.lock:
            beats = self.api.readings[n:]
        self.assertGreaterEqual(len(beats), 2, "1 秒ごとの心跳")
        self.assertLessEqual(len(beats), 4, "値が変わらなければ心跳だけ")

    def test_tare_command_round_trip(self):
        self.assertTrue(wait_for(lambda: (self.api.last() or {}).get("stable") is True))
        self.api.commands.put({"id": "c1", "command": "T"})
        self.assertTrue(wait_for(lambda: self.api.results))
        self.assertEqual(self.api.results[0], {"id": "c1", "ok": True, "detail": "送信済み"})
        self.assertTrue(wait_for(lambda: Decimal((self.api.last() or {"value": "1"})["value"]) == 0))

    def test_unset_command_fails_honestly(self):
        self.assertTrue(wait_for(lambda: self.api.readings))
        self.api.commands.put({"id": "c2", "command": "Z"})
        self.assertTrue(wait_for(lambda: self.api.results))
        self.assertEqual(self.api.results[0], {"id": "c2", "ok": False, "detail": "コマンド未設定"})

    def test_scale_silence_stops_sending(self):
        self.assertTrue(wait_for(lambda: self.api.readings))
        self.sim.kill()
        self.sim.wait()
        time.sleep(2.5)
        with self.api.lock:
            n = len(self.api.readings)
        time.sleep(1.5)
        with self.api.lock:
            self.assertEqual(len(self.api.readings), n, "秤が黙ったら古い値を送り続けない")


class TruckNu01aTest(unittest.TestCase):
    """大秤 NU-01A の実機の形で、模擬秤→エージェント→送信の道を通す"""

    def test_stable_only_after_mark_and_hold(self):
        start = time.monotonic()
        _, port = start_sim(self, "--scenario", "fixed", "--value", "6170", "--format", "nu01a", "--rate", "5")
        _, api = start_agent(self, {
            "SCALE_AGENT_KEY": "k", "SCALES": "truck",
            "SCALE_TRUCK_PORT": port, "SCALE_TRUCK_BAUD": "9600", "SCALE_TRUCK_DATA_BITS": "7",
            "SCALE_TRUCK_PARITY": "E", "SCALE_TRUCK_FORMAT": "nu01a"})
        self.assertTrue(wait_for(lambda: api.last("truck")))
        self.assertEqual(Decimal(api.last("truck")["value"]), Decimal(6170))
        with api.lock:
            self.assertFalse(api.readings[0][1]["stable"])  # 印があっても最初の 1 本は安定にしない
        self.assertTrue(wait_for(lambda: api.last("truck")["stable"] is True))
        self.assertGreaterEqual(time.monotonic() - start, 2.0)


class TwoScalesOneProcessTest(unittest.TestCase):
    """小秤（耀華・印なし）と大秤（印つきの仮の形）を 1 つのエージェントで同時に読む"""

    def setUp(self):
        _, small_port = start_sim(self, "--scenario", "fixed", "--value", "12.300")
        self.truck_sim, truck_port = start_sim(self, "--scenario", "fixed", "--value", "2500.5",
                                               "--format", "flagged")
        self.agent, self.api = start_agent(self, {
            "SCALE_AGENT_KEY": "k", "SCALES": "small,truck",
            "SCALE_SMALL_PORT": small_port,
            "SCALE_TRUCK_PORT": truck_port, "SCALE_TRUCK_BAUD": "9600", "SCALE_TRUCK_DATA_BITS": "7",
            "SCALE_TRUCK_PARITY": "E", "SCALE_TRUCK_FORMAT": "pattern",
            "SCALE_TRUCK_FRAME_REGEX": FLAGGED_REGEX, "SCALE_TRUCK_STABLE_TOKEN": "ST"})

    def test_each_scale_reports_its_own_source(self):
        self.assertTrue(wait_for(lambda: (self.api.last("small") or {}).get("stable") is True))
        self.assertTrue(wait_for(lambda: self.api.last("truck")))
        self.assertEqual(Decimal(self.api.last("small")["value"]), Decimal("12.300"))
        self.assertEqual(Decimal(self.api.last("truck")["value"]), Decimal("2500.5"))
        with self.api.lock:
            truck = [b for _, b in self.api.readings if b["source"] == "truck"]
        # 大秤は秤の印をそのまま使う：最初の 1 本から安定（1 秒待たない）
        self.assertTrue(truck[0]["stable"])

    def test_one_scale_silent_does_not_stop_the_other(self):
        self.assertTrue(wait_for(lambda: self.api.last("truck") and self.api.last("small")))
        self.truck_sim.kill()
        self.truck_sim.wait()
        time.sleep(2.5)
        with self.api.lock:
            n_truck = sum(1 for _, b in self.api.readings if b["source"] == "truck")
            n_small = sum(1 for _, b in self.api.readings if b["source"] == "small")
        time.sleep(1.5)
        with self.api.lock:
            self.assertEqual(sum(1 for _, b in self.api.readings if b["source"] == "truck"), n_truck)
            self.assertGreater(sum(1 for _, b in self.api.readings if b["source"] == "small"), n_small)

    def test_commands_go_to_the_right_scale(self):
        self.assertTrue(wait_for(lambda: self.api.last("truck")))
        self.assertEqual(self.agent.worker("truck").execute("T"), (False, "コマンド未設定"))


if __name__ == "__main__":
    unittest.main()
