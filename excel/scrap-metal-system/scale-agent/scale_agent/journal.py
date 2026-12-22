"""秤の記録を、秤の横の機械の中に先に残す（裁定 229〔仮番〕・大王 11-07「先做备份和断网补传」）。

なぜ秤の横か（2026-11-07 本番実測）: 後端は 1 日 1〜9 回再起動し、1 回で約 29 秒読数を受けられない。
サーバで畳むと、その間に秤へ載った車は記録に残らない。ここで読んだ帧をそのまま畳み、
**ディスクへ書けてから**、番号付きで送る。何度送っても 1 行にしかならない（サーバは agent_uuid + uid で受ける）。

宁可记错，也不能挡营业: observe は箱へ入れて戻るだけ。ここが壊れても読数の送信（画面の大秤入格）は止めない。
"""
from __future__ import annotations

import json
import queue
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Callable

GAP_SECONDS = 5.0
SPAN_TOUCH_SECONDS = 30.0
UPLOAD_INTERVAL = 2.0
UPLOAD_RETRY_SECONDS = 10.0
BATCH_SIZE = 200
COUNT_DAYS = 7
CURVE_MAX_POINTS = 1_000  # 1 回の乗り降りの曲線の点の上限（空のまま 0 に戻らない日でも箱を膨らませない）
CURVE_BATCH = 20
CURVE_KEEP = 5_000  # 送れない間に手元へ溜める曲線の数。超えたら古い曲線から捨てる（重さの記録は捨てない）
SKEW_IGNORE_MS = 2_000  # サーバの ScaleHistoryIngestService.SKEW_IGNORE_MS と同じ
JST_SECONDS = 9 * 3600
# 大秤は 10kg 刻みで、空でも 10〜20kg を行き来する。小秤は 0 だけ
ZERO_BAND = {"truck": Decimal("20"), "small": Decimal("0")}


@dataclass(frozen=True)
class OpenSpan:
    at: float


@dataclass(frozen=True)
class TouchSpan:
    at: float


@dataclass(frozen=True)
class CloseSpan:
    at: float


@dataclass(frozen=True)
class InsertStable:
    value: Decimal
    trip_started_at: float
    at: float


@dataclass(frozen=True)
class CloseStable:
    at: float


@dataclass(frozen=True)
class InsertPeak:
    value: Decimal
    trip_started_at: float
    ended_at: float


class HistoryTracker:
    """読数の流れを残す出来事へ畳む純粋な状態機械（後端 ScaleHistoryTracker と同じ規則）。

    0 付近を離れて戻るまでが一度の乗り降り。止まった値は 1 行、一度も止まらなければ最大値を PEAK で 1 行。
    帧が GAP_SECONDS 途切れたら、最後に帧が来た時刻で全部閉じる（推測で伸ばさない）。
    """

    def __init__(self, zero_band: Decimal) -> None:
        self.zero_band = zero_band
        self.last_beat: float | None = None
        self.span_touched_at = 0.0
        self.trip_started_at: float | None = None
        self.trip_had_stable = False
        self.peak: Decimal | None = None
        self.open_value: Decimal | None = None

    def observe(self, value: Decimal, stable: bool, at: float) -> list:
        ops: list = []
        if self.last_beat is not None and at - self.last_beat > GAP_SECONDS:
            self._end_contact(ops)
        if self.last_beat is None:
            ops.append(OpenSpan(at))
            self.span_touched_at = at
        elif at - self.span_touched_at >= SPAN_TOUCH_SECONDS:
            ops.append(TouchSpan(at))
            self.span_touched_at = at
        self.last_beat = at

        if abs(value) <= self.zero_band:
            self._close_open(ops, at)
            self._end_trip(ops, at)
            return ops
        if self.trip_started_at is None:
            self.trip_started_at, self.trip_had_stable, self.peak = at, False, value
        elif abs(value) > abs(self.peak):
            self.peak = value
        if self.open_value is not None and self.open_value != value:
            self._close_open(ops, at)
        if stable and self.open_value is None:
            ops.append(InsertStable(value, self.trip_started_at, at))
            self.open_value, self.trip_had_stable = value, True
        return ops

    def tick(self, now: float) -> list:
        ops: list = []
        if self.last_beat is not None and now - self.last_beat > GAP_SECONDS:
            self._end_contact(ops)
        return ops

    def shutdown(self) -> list:
        ops: list = []
        if self.last_beat is not None:
            self._end_contact(ops)
        return ops

    def _end_contact(self, ops: list) -> None:
        at = self.last_beat
        self._close_open(ops, at)
        self._end_trip(ops, at)
        ops.append(CloseSpan(at))
        self.last_beat = None

    def _close_open(self, ops: list, at: float) -> None:
        if self.open_value is not None:
            ops.append(CloseStable(at))
            self.open_value = None

    def _end_trip(self, ops: list, at: float) -> None:
        if self.trip_started_at is None:
            return
        if not self.trip_had_stable:
            ops.append(InsertPeak(self.peak, self.trip_started_at, at))
        self.trip_started_at, self.peak = None, None


@dataclass(frozen=True)
class Curve:
    """一度の乗り降りの重さの動き。points は (乗り始めからのミリ秒, 重さ)。次の点までは同じ重さ"""
    trip_started_at: float
    ended_at: float
    points: tuple


class CurveTracker:
    """重さが変わったときだけ点を残す（大王 2026-12-21「照草稿做」）。乗り降りの区切りは HistoryTracker に合わせる。"""

    def __init__(self) -> None:
        self.trip: float | None = None
        self.last_at = 0.0
        self.points: list[tuple[int, Decimal]] = []

    def observe(self, trip: float | None, value: Decimal, at: float) -> Curve | None:
        done = None
        if self.trip is not None and trip != self.trip:
            if at - self.last_at <= GAP_SECONDS:
                self._add(value, at)  # 降りきった点まで描く
                self.last_at = at
            done = self._finish()
        if trip is not None:
            if self.trip is None:
                self.trip = trip
            self._add(value, at)
        self.last_at = at
        return done

    def tick(self, trip: float | None) -> Curve | None:
        return self._finish() if self.trip is not None and trip is None else None

    def _add(self, value: Decimal, at: float) -> None:
        if self.points and self.points[-1][1] == value:
            return
        if len(self.points) >= CURVE_MAX_POINTS:
            self.points = self.points[::2]  # 古い所も新しい所も同じ割合で粗くする
        self.points.append((_ms(at - self.trip), value))

    def _finish(self) -> Curve:
        done = Curve(self.trip, self.last_at, tuple(self.points))
        self.trip, self.points = None, []
        return done


def _ms(at: float | None) -> int | None:
    return None if at is None else int(round(at * 1000))


class JournalStore:
    """SQLite 1 ファイル。行は消さない・書き換えるのは終わりの時刻と「送った印」だけ。"""

    def __init__(self, path: str) -> None:
        self.lock = threading.Lock()
        self.writable = True  # 直近の書き込みが通ったか（通らない間はサーバに記録してもらう）
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")  # 電源が落ちても書けたと言った行は残す
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events (
                uid INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
                trip_started_ms INTEGER NOT NULL, started_ms INTEGER NOT NULL, ended_ms INTEGER,
                rev INTEGER NOT NULL DEFAULT 1, sent_rev INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS spans (
                uid INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, started_ms INTEGER NOT NULL, ended_ms INTEGER NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1, sent_rev INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS curves (
                uid INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, started_ms INTEGER NOT NULL, ended_ms INTEGER NOT NULL,
                points TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS idx_events_unsent ON events (uid) WHERE sent_rev < rev;
            CREATE INDEX IF NOT EXISTS idx_spans_unsent ON spans (uid) WHERE sent_rev < rev;
            CREATE INDEX IF NOT EXISTS idx_events_started ON events (started_ms);
        """)
        row = self.db.execute("SELECT v FROM meta WHERE k='uuid'").fetchone()
        if row:
            self.agent_uuid = row[0]
        else:
            self.agent_uuid = str(uuid.uuid4())
            self.db.execute("INSERT INTO meta VALUES ('uuid', ?)", (self.agent_uuid,))
        self.open_span: dict[str, int] = {}
        self.open_event: dict[str, int] = {}

    def recover(self) -> None:
        """前回落ちたときに開いたままの行は、最後に分かっている時刻までとする（推測で伸ばさない）"""
        with self.lock:
            self.db.execute("UPDATE events SET ended_ms=started_ms, rev=rev+1 WHERE ended_ms IS NULL")

    def apply(self, source: str, ops: list) -> None:
        if not ops:
            return
        with self.lock:
            try:
                self.db.execute("BEGIN IMMEDIATE")
                for op in ops:
                    self._write(source, op)
                self.db.execute("COMMIT")
                self.writable = True
            except sqlite3.Error:
                self.writable = False
                if self.db.in_transaction:
                    self.db.execute("ROLLBACK")
                raise

    def _write(self, source: str, op) -> None:
        if isinstance(op, OpenSpan):
            cur = self.db.execute("INSERT INTO spans (source, started_ms, ended_ms) VALUES (?,?,?)",
                                  (source, _ms(op.at), _ms(op.at)))
            self.open_span[source] = cur.lastrowid
        elif isinstance(op, (TouchSpan, CloseSpan)):
            uid = self.open_span.get(source)
            if uid is not None:
                cur = self.db.execute("UPDATE spans SET ended_ms=?, rev=rev+1 WHERE uid=?", (_ms(op.at), uid))
                if cur.rowcount == 0 and isinstance(op, TouchSpan):
                    # 管理者が今日を消して開いていた行も消えた。繋がったままなので、ここから行を起こす
                    self.open_span[source] = self.db.execute("INSERT INTO spans (source, started_ms, ended_ms) VALUES (?,?,?)",
                                                             (source, _ms(op.at), _ms(op.at))).lastrowid
            if isinstance(op, CloseSpan):
                self.open_span.pop(source, None)
        elif isinstance(op, InsertStable):
            cur = self.db.execute(
                "INSERT INTO events (source, kind, value, trip_started_ms, started_ms) VALUES (?,'STABLE',?,?,?)",
                (source, str(op.value), _ms(op.trip_started_at), _ms(op.at)))
            self.open_event[source] = cur.lastrowid
        elif isinstance(op, CloseStable):
            uid = self.open_event.pop(source, None)
            if uid is not None:
                self.db.execute("UPDATE events SET ended_ms=?, rev=rev+1 WHERE uid=?", (_ms(op.at), uid))
        elif isinstance(op, InsertPeak):
            self.db.execute(
                "INSERT INTO events (source, kind, value, trip_started_ms, started_ms, ended_ms) VALUES (?,'PEAK',?,?,?,?)",
                (source, str(op.value), _ms(op.trip_started_at), _ms(op.trip_started_at), _ms(op.ended_at)))

    def save_curve(self, source: str, c: Curve) -> None:
        """曲線は添え物。書けなくても writable は倒さない（倒すとサーバも同じ車を記録して 2 行になる）"""
        points = json.dumps([[ms, float(v)] for ms, v in c.points], separators=(",", ":"))
        with self.lock:
            self.db.execute("INSERT INTO curves (source, started_ms, ended_ms, points) VALUES (?,?,?,?)",
                            (source, _ms(c.trip_started_at), _ms(c.ended_at), points))
            self.db.execute("DELETE FROM curves WHERE uid <= (SELECT uid FROM curves ORDER BY uid DESC LIMIT 1 OFFSET ?)",
                            (CURVE_KEEP,))

    def unsent_curves(self) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT uid, source, started_ms, ended_ms, points FROM curves ORDER BY uid LIMIT ?",
                                   (CURVE_BATCH,)).fetchall()
        return [dict(uid=r[0], source=r[1], tripStartedMs=r[2], endedMs=r[3], points=json.loads(r[4])) for r in rows]

    def drop_curves(self, curves: list[dict]) -> None:
        """届いた曲線は手元に残さない（1 年の保存期限はサーバだけが見る）"""
        with self.lock:
            self.db.executemany("DELETE FROM curves WHERE uid=?", [(c["uid"],) for c in curves])

    def unsent(self, limit: int = BATCH_SIZE) -> tuple[list[dict], list[dict], int]:
        with self.lock:
            ev = self.db.execute(
                "SELECT uid, source, kind, value, trip_started_ms, started_ms, ended_ms, rev FROM events "
                "WHERE sent_rev < rev ORDER BY uid LIMIT ?", (limit,)).fetchall()
            sp = self.db.execute(
                "SELECT uid, source, started_ms, ended_ms, rev FROM spans WHERE sent_rev < rev ORDER BY uid LIMIT ?",
                (limit,)).fetchall()
            pending = self.db.execute("SELECT count(*) FROM events WHERE sent_rev = 0").fetchone()[0]
        return (
            [dict(uid=r[0], source=r[1], kind=r[2], value=r[3], tripStartedMs=r[4], startedMs=r[5], endedMs=r[6], rev=r[7]) for r in ev],
            [dict(uid=r[0], source=r[1], startedMs=r[2], endedMs=r[3], rev=r[4]) for r in sp],
            pending,
        )

    def mark_sent(self, events: list[dict], spans: list[dict]) -> None:
        """送った時の版だけ印を付ける（送っている間に閉じた行は次の便でまた送る）"""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                self.db.executemany("UPDATE events SET sent_rev=? WHERE uid=?", [(e["rev"], e["uid"]) for e in events])
                self.db.executemany("UPDATE spans SET sent_rev=? WHERE uid=?", [(s["rev"], s["uid"]) for s in spans])
                self.db.execute("COMMIT")
            except sqlite3.Error:
                self.db.execute("ROLLBACK")
                raise

    def day_counts(self, now_ms: int, days: int = COUNT_DAYS) -> list[dict]:
        """サーバと突き合わせる件数（JST の日付ごと）"""
        since = now_ms - days * 86_400_000
        with self.lock:
            rows = self.db.execute(
                "SELECT date((started_ms / 1000) + ?, 'unixepoch') d, source, count(*) FROM events "
                "WHERE started_ms >= ? GROUP BY 1, 2 ORDER BY 1, 2", (JST_SECONDS, since)).fetchall()
        return [dict(day=r[0], source=r[1], count=r[2]) for r in rows]

    def applied_purge_id(self) -> int:
        with self.lock:
            row = self.db.execute("SELECT v FROM meta WHERE k='purge_id'").fetchone()
        return int(row[0]) if row else 0

    def apply_purges(self, purges: list[dict], skew_ms: int = 0) -> None:
        """サーバで消した範囲を手元からも消す（管理者の削除・保存期限）。

        消した時刻より後の行は残す: 今日を消した後に来た車まで消さない。未送信の行も範囲に入れば消す。
        サーバの日付・時刻はこちらの時計のずれを直した値なので、同じずれで比べる（skew_ms はサーバの返事。2 秒以内は 0）。
        """
        if not purges:
            return
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                for p in purges:
                    at = f"(started_ms + {int(skew_ms)})"
                    day = f"date(({at} / 1000) + {JST_SECONDS}, 'unixepoch')"
                    cond = f"{day} <= ? AND {at} <= ?"
                    args: list = [p["toDay"], p["purgedAtMs"]]
                    if p.get("fromDay"):
                        cond += f" AND {day} >= ?"
                        args.append(p["fromDay"])
                    self.db.execute("DELETE FROM events WHERE " + cond, args)
                    self.db.execute("DELETE FROM spans WHERE " + cond, args)
                    self.db.execute("DELETE FROM curves WHERE " + cond, args)
                    self.db.execute("INSERT INTO meta VALUES ('purge_id', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
                                    (str(p["id"]),))
                self.db.execute("COMMIT")
            except sqlite3.Error:
                self.db.execute("ROLLBACK")
                raise

    def close(self) -> None:
        with self.lock:
            self.db.close()


class Journal:
    """帧を受けて畳み、書き、送る。呼ぶ側を決して待たせない。"""

    def __init__(self, path: str, agent_id: str, api, log: Callable[[str], None] = print, clock: Callable[[], float] = time.time) -> None:
        self.store = JournalStore(path)
        self.store.recover()
        self.agent_id = agent_id
        self.api = api
        self.log = log
        self.clock = clock
        self.stop_event = threading.Event()
        self.queue: queue.Queue = queue.Queue(maxsize=100_000)
        self.trackers: dict[str, HistoryTracker] = {}
        self.curves: dict[str, CurveTracker] = {}
        self.server_takes_curves = False  # 旧いサーバは曲線を捨てて 200 を返す。受けると言われるまで送らず手元に溜める
        self.dropped = 0

    def observe(self, source: str, value: Decimal, stable: bool) -> None:
        """読数の受け口。待たない・投げない。記録するのは大秤だけ（裁定 229〔仮番〕）"""
        if source != "truck":
            return
        try:
            self.queue.put_nowait((source, value, stable, self.clock()))
        except queue.Full:
            self.dropped += 1

    def _tracker(self, source: str) -> HistoryTracker:
        t = self.trackers.get(source)
        if t is None:
            t = self.trackers[source] = HistoryTracker(ZERO_BAND.get(source, Decimal("0")))
        return t

    def process_one(self, item) -> None:
        source, value, stable, at = item
        t = self._tracker(source)
        ops = t.observe(value, stable, at)
        # 曲線の区切りは重さの記録が書けたかに関わらず進める。書くのは記録の後（曲線で記録を巻き込まない）
        curve = self.curves.setdefault(source, CurveTracker()).observe(t.trip_started_at, value, at)
        self.store.apply(source, ops)
        if curve:
            self.store.save_curve(source, curve)

    def tick(self) -> None:
        now = self.clock()
        for source, t in self.trackers.items():
            ops = t.tick(now)
            curve = self.curves[source].tick(t.trip_started_at) if source in self.curves else None
            self.store.apply(source, ops)
            if curve:
                self.store.save_curve(source, curve)

    def write_loop(self) -> None:
        last_tick = 0.0
        while not self.stop_event.is_set():
            try:
                self.process_one(self.queue.get(timeout=0.5))
            except queue.Empty:
                pass
            except sqlite3.Error as e:
                self.log(f"秤の控えへ書けません: {e}")
            now = time.monotonic()
            if now - last_tick >= 1.0:
                last_tick = now
                try:
                    self.tick()
                except sqlite3.Error as e:
                    self.log(f"秤の控えへ書けません: {e}")

    def upload_once(self) -> bool:
        """1 便送る。送る物があって全部届いたら True（続けて次の便）"""
        events, spans, pending = self.store.unsent()
        curves = self.store.unsent_curves() if self.server_takes_curves else []
        now_ms = _ms(self.clock())
        body = {
            "agentUuid": self.store.agent_uuid,
            "agentId": self.agent_id,
            "agentNowMs": now_ms,
            "pending": pending,
            "appliedPurgeId": self.store.applied_purge_id(),
            "events": [{k: v for k, v in e.items() if k != "rev"} for e in events],
            "spans": [{k: v for k, v in s.items() if k != "rev"} for s in spans],
            "dayCounts": self.store.day_counts(now_ms),
        }
        if curves:
            body["curves"] = curves
        reply = self.api.post("/scale-agent/history-batch", body, timeout=15)
        self.store.mark_sent(events, spans)
        reply = reply or {}
        self.server_takes_curves = reply.get("curves") is not None
        if self.server_takes_curves:
            self.store.drop_curves(curves)
        skew = int(reply.get("skewMs") or 0)
        self.store.apply_purges(reply.get("purges") or [], 0 if abs(skew) <= SKEW_IGNORE_MS else skew)
        return bool(events or spans or curves)

    def upload_loop(self) -> None:
        failing = False
        while not self.stop_event.is_set():
            try:
                more = self.upload_once()
                if failing:
                    self.log("秤の控えの送信が戻りました")
                failing = False
                self.stop_event.wait(0.1 if more else UPLOAD_INTERVAL)
            except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error) as e:
                if not failing:
                    self.log(f"秤の控えを送れません（ここに残して後で送ります）: {e}")
                failing = True
                self.stop_event.wait(UPLOAD_RETRY_SECONDS)

    def threads(self) -> list[threading.Thread]:
        return [threading.Thread(target=self.write_loop, daemon=True, name="journal-write"),
                threading.Thread(target=self.upload_loop, daemon=True, name="journal-upload")]

    def stop(self) -> None:
        self.stop_event.set()
