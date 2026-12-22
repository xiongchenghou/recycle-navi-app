"""秤の控え: 畳む規則・ディスクに残ること・送れなくても失わないこと。"""
import sqlite3
import tempfile
import unittest
from decimal import Decimal as D
from pathlib import Path
from unittest import mock
from urllib.error import URLError

from scale_agent import journal as journal_module
from scale_agent.journal import (CloseSpan, CloseStable, HistoryTracker, InsertPeak, InsertStable, Journal, JournalStore,
                                 OpenSpan, TouchSpan)


def kinds(ops):
    return [type(o).__name__ for o in ops]


class TrackerTest(unittest.TestCase):
    def setUp(self):
        self.t = HistoryTracker(D("20"))

    def test_止まった値は1行_同じ値が続いても増えない(self):
        self.assertEqual(kinds(self.t.observe(D("0"), True, 0)), ["OpenSpan"])
        self.assertEqual(self.t.observe(D("5620"), False, 1), [])
        ops = self.t.observe(D("5620"), True, 2)
        self.assertEqual(ops, [InsertStable(D("5620"), 1, 2)])
        self.assertEqual(self.t.observe(D("5620"), True, 3), [])

    def test_値が変わると閉じて次の行(self):
        self.t.observe(D("5620"), True, 0)
        ops = self.t.observe(D("5540"), True, 5)
        self.assertEqual(kinds(ops), ["CloseStable", "InsertStable"])

    def test_止まらず降りたら最大値をPEAKで1行(self):
        self.t.observe(D("0"), True, 0)
        self.t.observe(D("3000"), False, 1)
        self.t.observe(D("3210"), False, 2)
        self.t.observe(D("1500"), False, 3)
        self.assertEqual(self.t.observe(D("0"), True, 4), [InsertPeak(D("3210"), 1, 4)])

    def test_止まった回はPEAKを出さない(self):
        self.t.observe(D("5620"), True, 0)
        self.assertEqual(kinds(self.t.observe(D("0"), True, 5)), ["CloseStable"])

    def test_空の帯は行にならない_20kgまで(self):
        self.t.observe(D("10"), True, 0)
        self.assertEqual(self.t.observe(D("20"), True, 1), [])
        self.assertEqual(kinds(self.t.observe(D("30"), True, 2)), ["InsertStable"])

    def test_帧が途切れたら最後の帧の時刻で閉じる(self):
        self.t.observe(D("5620"), True, 10)
        ops = self.t.tick(16)
        self.assertEqual(ops, [CloseStable(10), CloseSpan(10)])
        self.assertEqual(self.t.tick(30), [])

    def test_再び帧が来たら新しい繋がりと新しい行(self):
        self.t.observe(D("5620"), True, 10)
        ops = self.t.observe(D("5620"), True, 20)
        self.assertEqual(kinds(ops), ["CloseStable", "CloseSpan", "OpenSpan", "InsertStable"])

    def test_5秒ちょうどは切れていない(self):
        self.t.observe(D("5620"), True, 10)
        self.assertEqual(self.t.tick(15), [])
        self.assertEqual(self.t.observe(D("5620"), True, 15), [])


class FakeApi:
    def __init__(self):
        self.fail = False
        self.batches = []
        self.purges = []
        self.skew = 0

    def post(self, path, body, timeout=5.0):
        assert path == "/scale-agent/history-batch"
        if self.fail:
            raise URLError("down")
        self.batches.append(body)
        return {"accepted": True, "purges": self.purges, "skewMs": self.skew}


class JournalTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = str(Path(self.dir.name) / "h.db")
        self.api = FakeApi()
        self.now = 1_000.0
        self.j = self.make()

    def make(self):
        j = Journal(self.path, "office", self.api, log=lambda _: None, clock=lambda: self.now)
        self.addCleanup(j.store.close)
        return j

    def feed(self, j, value, stable, at):
        self.now = at
        j.process_one(("truck", D(value), stable, at))

    def test_送れない間は残り_繋がれば全部届く(self):
        self.api.fail = True
        self.feed(self.j, "5620", True, 1_000.0)
        with self.assertRaises(URLError):
            self.j.upload_once()
        self.assertEqual(self.api.batches, [])
        self.api.fail = False
        self.assertTrue(self.j.upload_once())
        ev = self.api.batches[0]["events"]
        self.assertEqual([(e["value"], e["kind"], e["startedMs"]) for e in ev], [("5620", "STABLE", 1_000_000)])
        self.assertFalse(self.j.upload_once())
        self.assertEqual(self.api.batches[-1]["events"], [])

    def test_再起動しても未送信は残り_同じ番号で送る(self):
        self.api.fail = True
        self.feed(self.j, "5620", True, 1_000.0)
        uuid_before = self.j.store.agent_uuid
        self.j.store.close()

        self.api.fail = False
        j2 = self.make()
        self.assertEqual(j2.store.agent_uuid, uuid_before)
        j2.upload_once()
        body = self.api.batches[0]
        self.assertEqual(body["agentUuid"], uuid_before)
        self.assertEqual(body["events"][0]["uid"], 1)
        self.assertEqual(body["events"][0]["value"], "5620")
        # 落ちて開いたままの行は開始時刻で閉じる（推測で伸ばさない）
        self.assertEqual(body["events"][0]["endedMs"], 1_000_000)

    def test_送った後に閉じた行はもう一度送る(self):
        self.feed(self.j, "5620", True, 1_000.0)
        self.j.upload_once()
        self.assertIsNone(self.api.batches[0]["events"][0]["endedMs"])
        self.feed(self.j, "0", True, 1_004.0)
        self.j.upload_once()
        again = self.api.batches[1]["events"]
        self.assertEqual([(e["uid"], e["endedMs"]) for e in again], [(1, 1_004_000)])

    def test_送っている間に変わった行は印を付けない(self):
        self.feed(self.j, "5620", True, 1_000.0)
        events, spans, _ = self.j.store.unsent()
        self.feed(self.j, "0", True, 1_004.0)
        self.j.store.mark_sent(events, spans)
        again, _, _ = self.j.store.unsent()
        self.assertEqual([e["uid"] for e in again], [1])

    def test_未送信の件数を言う(self):
        self.api.fail = True
        self.feed(self.j, "5620", True, 1_000.0)
        self.feed(self.j, "5540", True, 1_010.0)
        self.assertEqual(self.j.store.unsent()[2], 2)
        self.api.fail = False
        self.j.upload_once()
        self.assertEqual(self.j.store.unsent()[2], 0)

    def test_件数はJSTの日付で数える(self):
        # 2026-11-07 15:30 UTC = 2026-11-08 00:30 JST
        at = 1794072600.0
        self.feed(self.j, "5620", True, at)
        self.assertEqual(self.j.store.day_counts(int(at * 1000)), [{"day": "2026-11-08", "source": "truck", "count": 1}])

    def test_大秤だけ記録する(self):
        self.j.observe("small", D("12"), True)
        self.assertEqual(self.j.queue.qsize(), 0)
        self.j.observe("truck", D("5620"), True)
        self.assertEqual(self.j.queue.qsize(), 1)

    def test_サーバで消した範囲は未送信も含めて手元から消え_次の便で済みと言う(self):
        day = 1794072600.0  # 2026-11-08 00:30 JST
        self.feed(self.j, "5620", True, day)
        self.j.upload_once()
        self.feed(self.j, "5540", True, day + 100)  # 未送信のまま範囲に入る
        self.api.purges = [dict(id=7, fromDay="2026-11-08", toDay="2026-11-08", purgedAtMs=int((day + 200) * 1000))]
        self.j.upload_once()
        self.assertEqual(self.j.store.db.execute("SELECT count(*) FROM events").fetchone()[0], 0)
        self.api.purges = []
        self.j.upload_once()
        self.assertEqual(self.api.batches[-1]["appliedPurgeId"], 7)

    def test_消した後に来た車と範囲外の日は消さない(self):
        day = 1794072600.0  # 2026-11-08 00:30 JST
        self.feed(self.j, "1000", True, day - 86400)  # 前日
        self.feed(self.j, "2000", True, day)
        self.feed(self.j, "3000", True, day + 500)  # 消した後
        self.j.store.apply_purges([dict(id=1, fromDay="2026-11-08", toDay="2026-11-08", purgedAtMs=int((day + 100) * 1000))])
        vals = [r[0] for r in self.j.store.db.execute("SELECT value FROM events ORDER BY uid")]
        self.assertEqual(vals, ["1000", "3000"])

    def test_始まりのない削除はそれ以前を全部消す(self):
        day = 1794072600.0
        self.feed(self.j, "1000", True, day - 86400 * 400)
        self.feed(self.j, "2000", True, day)
        self.j.store.apply_purges([dict(id=2, fromDay=None, toDay="2026-11-01", purgedAtMs=int(day * 1000))])
        vals = [r[0] for r in self.j.store.db.execute("SELECT value FROM events")]
        self.assertEqual(vals, ["2000"])

    def test_時計のずれはサーバと同じ基準で消す(self):
        # 2026-11-08 00:00:10 JST の PC 時刻。PC が 12 秒進んでいるのでサーバでは前日 23:59:58
        at = 1794063610.0
        self.feed(self.j, "5620", True, at)
        purge = dict(id=3, fromDay="2026-11-07", toDay="2026-11-07", purgedAtMs=int((at + 100) * 1000))
        self.j.store.apply_purges([purge], skew_ms=-12_000)
        self.assertEqual(self.j.store.db.execute("SELECT count(*) FROM events").fetchone()[0], 0)

    def test_消した時刻との比較もずれを直した値で(self):
        # PC が 12 秒進んでいる。PC の 5 秒前に消した = PC の時刻ではこの行が後でも、サーバでは消す前
        at = 1794067210.0  # 2026-11-08 01:00:10 JST
        self.feed(self.j, "5620", True, at)
        purge = dict(id=5, fromDay="2026-11-08", toDay="2026-11-08", purgedAtMs=int((at - 5) * 1000))
        self.j.store.apply_purges([purge], skew_ms=-12_000)
        self.assertEqual(self.j.store.db.execute("SELECT count(*) FROM events").fetchone()[0], 0)

    def test_返事の時計のずれを使い_2秒以内は無視する(self):
        at = 1794063600.5  # 2026-11-08 00:00:00.5 JST
        self.feed(self.j, "5620", True, at)
        self.api.purges = [dict(id=3, fromDay="2026-11-07", toDay="2026-11-07", purgedAtMs=int((at + 100) * 1000))]
        self.api.skew = -1_500  # サーバも直さない幅なので 11-08 のまま
        self.j.upload_once()
        self.assertEqual(self.j.store.db.execute("SELECT count(*) FROM events").fetchone()[0], 1)
        self.feed(self.j, "5540", True, at + 1)
        self.api.purges = [dict(id=4, fromDay="2026-11-07", toDay="2026-11-07", purgedAtMs=int((at + 100) * 1000))]
        self.api.skew = -12_000
        self.j.upload_once()
        self.assertEqual(self.j.store.db.execute("SELECT count(*) FROM events").fetchone()[0], 0)

    def test_開いた繋がりごと消されても次の印で行を起こす(self):
        self.j.store.apply("truck", [OpenSpan(100.0)])
        self.j.store.db.execute("DELETE FROM spans")
        self.j.store.apply("truck", [TouchSpan(130.0)])
        self.assertEqual(self.j.store.db.execute("SELECT started_ms, ended_ms FROM spans").fetchall(), [(130_000, 130_000)])

    def test_書けないときは書けないと分かり_戻れば戻る(self):
        self.assertTrue(self.j.store.writable)
        real = self.j.store._write
        def full(*_):
            raise sqlite3.OperationalError("disk full")
        self.j.store._write = full
        with self.assertRaises(sqlite3.Error):
            self.j.store.apply("truck", [OpenSpan(100.0)])
        self.assertFalse(self.j.store.writable)
        self.assertFalse(self.j.store.db.in_transaction)
        self.j.store._write = real
        self.j.store.apply("truck", [OpenSpan(101.0)])
        self.assertTrue(self.j.store.writable)

    def test_observeは満杯でも投げない(self):
        self.j.queue.maxsize = 1
        self.j.observe("truck", D("1"), True)
        self.j.observe("truck", D("2"), True)
        self.assertEqual(self.j.dropped, 1)


class StoreOpenTest(unittest.TestCase):
    def test_同じファイルを開き直すと同じ番号が続く(self):
        with tempfile.TemporaryDirectory() as d:
            p = str(Path(d) / "h.db")
            a = JournalStore(p)
            a.apply("truck", [InsertStable(D("1000"), 1.0, 1.0), CloseStable(2.0)])
            a.close()
            b = JournalStore(p)
            b.apply("truck", [InsertStable(D("2000"), 3.0, 3.0), OpenSpan(3.0)])
            self.assertEqual([e["uid"] for e in b.unsent()[0]], [1, 2])
            b.close()


class CurveApi:
    """曲線を受けるサーバ（takes=False なら旧いサーバ: 知らない鍵は捨てて 200）"""

    def __init__(self, takes=True):
        self.takes, self.bodies = takes, []

    def post(self, path, body, timeout=5.0):
        self.bodies.append(body)
        return {"accepted": 0, "curves": len(body.get("curves", []))} if self.takes else {"accepted": 0}

    def curves(self):
        return [c for b in self.bodies for c in b.get("curves", [])]


class CurveTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.now = 1_800_000_000.0
        self.api = CurveApi()
        self.path = str(Path(d.name) / "h.db")
        self.j = Journal(self.path, "t", self.api, log=lambda *_: None, clock=lambda: self.now)
        self.addCleanup(self.j.store.close)

    def feed(self, *frames):
        for at, kg in frames:
            self.j.process_one(("truck", D(kg), True, 1_800_000_000.0 + at))

    def test_重さが変わった時だけ点を残し_降りきった点で終わる(self):
        self.feed((0, "0"), (1, "3000"), (2, "6750"), (3, "6750"), (4, "6750"), (5, "2000"), (6, "0"), (7, "0"))
        [c] = self.j.store.unsent_curves()
        self.assertEqual(c["points"], [[0, 3000.0], [1000, 6750.0], [4000, 2000.0], [5000, 0.0]])
        self.assertEqual(c["tripStartedMs"], 1_800_000_001_000)
        self.assertEqual(c["endedMs"], 1_800_000_006_000)
        self.assertEqual(c["tripStartedMs"], self.j.store.unsent()[0][0]["tripStartedMs"])

    def test_空の間は残さない(self):
        self.feed((0, "0"), (1, "10"), (2, "20"), (3, "0"))
        self.assertEqual(self.j.store.unsent_curves(), [])

    def test_線が切れたら最後の帧までで閉じる(self):
        self.feed((0, "6750"), (2, "6760"))
        self.now += 60
        self.j.tick()
        [c] = self.j.store.unsent_curves()
        self.assertEqual((c["points"], c["endedMs"]), ([[0, 6750.0], [2000, 6760.0]], 1_800_000_002_000))
        self.feed((60, "3000"), (61, "0"))
        self.assertEqual(self.j.store.unsent_curves()[1]["points"], [[0, 3000.0], [1000, 0.0]])

    def test_切れた後の最初の帧で閉じるときも_止まっていた間を伸ばさない(self):
        self.feed((0, "6750"), (60, "0"))
        [c] = self.j.store.unsent_curves()
        self.assertEqual((c["points"], c["endedMs"]), ([[0, 6750.0]], 1_800_000_000_000))

    def test_点は上限を超えない(self):
        self.feed(*[(i, "30" if i % 2 else "40") for i in range(5000)], (5000, "0"))
        [c] = self.j.store.unsent_curves()
        self.assertLessEqual(len(c["points"]), journal_module.CURVE_MAX_POINTS)
        self.assertEqual(c["points"][0][0], 0)
        self.assertEqual(c["points"][-1], [5_000_000, 0.0])

    def test_受けると言うサーバにだけ送り_届いたら手元から消す(self):
        self.feed((0, "6750"), (1, "0"))
        self.j.upload_once()  # 1 便目はサーバが曲線を受けるかまだ知らない
        self.assertEqual(self.api.curves(), [])
        self.assertTrue(self.j.upload_once())
        self.assertEqual(len(self.api.curves()), 1)
        self.assertEqual(self.j.store.unsent_curves(), [])
        self.assertFalse(self.j.upload_once())

    def test_旧いサーバには送らず_手元に溜めておく(self):
        self.api.takes = False
        self.feed((0, "6750"), (1, "0"))
        for _ in range(3):
            self.j.upload_once()
        self.assertEqual(self.api.curves(), [])
        self.assertEqual(len(self.j.store.unsent_curves()), 1)

    def test_受けていたサーバが曲線の返事をやめたら_その便の曲線は残す(self):
        self.feed((0, "6750"), (1, "0"))
        self.j.upload_once()
        self.api.takes = False
        self.j.upload_once()
        self.assertEqual(len(self.api.curves()), 1)
        self.assertEqual(len(self.j.store.unsent_curves()), 1)

    def test_溜まりすぎたら古い曲線から捨て_重さの記録は残す(self):
        with mock.patch.object(journal_module, "CURVE_KEEP", 3):
            for i in range(5):
                self.feed((i * 10, str(1000 + i * 10)), (i * 10 + 1, "0"))
        self.assertEqual([c["points"][0][1] for c in self.j.store.unsent_curves()], [1020.0, 1030.0, 1040.0])
        self.assertEqual(len(self.j.store.unsent()[0]), 5)

    def test_送れなければ残る(self):
        self.feed((0, "6750"), (1, "0"))
        self.j.upload_once()

        def down(*_a, **_k):
            raise URLError("down")
        self.api.post = down
        with self.assertRaises(URLError):
            self.j.upload_once()
        self.assertEqual(len(self.j.store.unsent_curves()), 1)

    def test_曲線が書けなくても重さの記録は残り_writableは倒れない(self):
        self.j.store.db.execute("DROP TABLE curves")
        self.feed((0, "6750"))
        with self.assertRaises(sqlite3.Error):
            self.feed((1, "0"))
        self.assertTrue(self.j.store.writable)
        self.assertEqual(self.j.store.unsent()[0][0]["endedMs"], 1_800_000_001_000)

    def test_管理者が消した日の曲線も手元から消す(self):
        self.feed((0, "6750"), (1, "0"))
        self.j.store.apply_purges([{"id": 1, "fromDay": None, "toDay": "2099-01-01", "purgedAtMs": 1_800_000_100_000}])
        self.assertEqual(self.j.store.unsent_curves(), [])


if __name__ == "__main__":
    unittest.main()
