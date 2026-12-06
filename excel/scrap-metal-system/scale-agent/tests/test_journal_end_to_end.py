"""模擬秤 → エージェント → 控え → 偽のサーバ。サーバが落ちていても読み続け、戻れば届く。"""
import tempfile
import threading
import unittest
from decimal import Decimal
from pathlib import Path
from urllib.error import URLError

from scale_agent.agent import Agent, Config

from .test_end_to_end import FakeApi, start_sim, wait_for


class JournalApi(FakeApi):
    def __init__(self):
        super().__init__()
        self.down = True
        self.batches = []

    def post(self, path, body, timeout=5.0):
        if path == "/scale-agent/history-batch":
            if self.down:
                raise URLError("down")
            with self.lock:
                self.batches.append(body)
            return {"accepted": True}
        return super().post(path, body, timeout)

    def events(self):
        with self.lock:
            return [e for b in self.batches for e in b["events"]]


class JournalEndToEndTest(unittest.TestCase):
    def start(self, env):
        api = JournalApi()
        agent = Agent(Config.from_env(env), api=api, log=lambda *_: None)
        threading.Thread(target=agent.run, daemon=True).start()
        self.addCleanup(agent.stop.set)
        return agent, api

    def test_サーバが落ちている間も残し_戻れば届く(self):
        with tempfile.TemporaryDirectory() as d:
            _, port = start_sim(self, "--scenario", "fixed", "--value", "6170", "--format", "nu01a", "--rate", "5")
            agent, api = self.start({"SCALE_AGENT_KEY": "k", "SCALE_AGENT_ID": "test", "SCALES": "truck",
                                     "SCALE_TRUCK_PORT": port, "SCALE_TRUCK_BAUD": "9600", "SCALE_TRUCK_DATA_BITS": "7",
                                     "SCALE_TRUCK_PARITY": "E", "SCALE_TRUCK_FORMAT": "nu01a",
                                     "SCALE_HISTORY_DB": str(Path(d) / "h.db")})
            self.assertTrue(wait_for(lambda: agent.journal.store.unsent()[2] == 1))
            self.assertEqual(api.events(), [])
            self.assertTrue(wait_for(lambda: (api.last() or {}).get("journaled") is True))
            api.down = False
            agent.journal.upload_once()
            self.assertEqual(Decimal(api.events()[0]["value"]), Decimal(6170))
            self.assertEqual(agent.journal.store.unsent()[2], 0)
            agent.stop.set()
            agent.journal.stop()

    def test_控えが開けなくても読数は送る_journaledを付けない(self):
        _, port = start_sim(self, "--scenario", "fixed", "--value", "128.400")
        agent, api = self.start({"SCALE_AGENT_KEY": "k", "SCALE_SMALL_PORT": port, "SCALE_AGENT_ID": "test",
                                 "SCALE_HISTORY_DB": "/nonexistent-dir/h.db"})
        self.assertIsNone(agent.journal)
        self.assertTrue(wait_for(lambda: api.last() is not None))
        self.assertNotIn("journaled", api.last())


if __name__ == "__main__":
    unittest.main()
