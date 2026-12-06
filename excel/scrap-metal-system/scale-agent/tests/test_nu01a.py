"""大秤 NU-01A の帧と安定の判定。実機の録り（tests/fixtures/nu01a-20261106.txt）で固定する。"""
import unittest
from decimal import Decimal
from pathlib import Path

from scale_agent.agent import judge_stable
from scale_agent.frames import NU01A_HOLD_SECONDS, Frame, Nu01aParser, make_parser, nu01a_bcc
from scale_agent.sim_scale import frame_nu01a
from scale_agent.stability import StabilityTracker

FIXTURE = Path(__file__).parent / "fixtures" / "nu01a-20261106.txt"
FRAMES_PER_SECOND = 3  # 実測 2〜5 帧/秒


def wire(body: bytes, bcc: int | None = None) -> bytes:
    return b"\x02" + body + b"\x03" + bytes([nu01a_bcc(body) if bcc is None else bcc]) + b"\r\n"


def recording() -> list[tuple[float, bytes]]:
    rows = []
    for line in FIXTURE.read_text(encoding="utf-8").splitlines():
        if line.startswith("#"):
            continue
        clock, body = line.split()
        h, m, s = map(int, clock.split(":"))
        rows.append((h * 3600 + m * 60 + s, body.encode("ascii")))
    # 同じ秒の行は秒の中で等間隔に並べる
    timed = []
    for i, (t, body) in enumerate(rows):
        same = [r for r in rows if r[0] == t]
        nth = sum(1 for r in rows[:i] if r[0] == t)
        timed.append((t + nth / len(same), body))
    return timed


def replay() -> list[tuple[float, Decimal, bool]]:
    """録りの間を同じ帧で埋めて（録りは変化だけ）、エージェントと同じ道で判定する"""
    parser = make_parser("nu01a")
    tracker = StabilityTracker(parser.stable_seconds)
    rows = recording()
    out = []
    for (t, body), (next_t, _) in zip(rows, rows[1:]):
        now = t
        while now < next_t:
            for f in parser.feed(wire(body)):
                out.append((now, f.value, judge_stable(f, tracker, now)))
            now += 1 / FRAMES_PER_SECOND
    return out


class Nu01aFrameTest(unittest.TestCase):
    def setUp(self):
        self.p = Nu01aParser()

    def test_reads_weight_and_stable_mark(self):
        self.assertEqual(self.p.feed(wire(b"01SN+04340")), [Frame(Decimal(4340), True, True)])
        self.assertEqual(self.p.feed(wire(b"01MN+06550")), [Frame(Decimal(6550), False, True)])
        self.assertEqual(self.p.feed(wire(b"01SZ+00000")), [Frame(Decimal(0), True, True)])

    def test_every_recorded_frame_is_read(self):
        rows = recording()
        self.assertGreater(len(rows), 100)
        got = []
        for _, body in rows:
            got += self.p.feed(wire(body))
        self.assertEqual(len(got), len(rows))
        self.assertEqual(self.p.rejected, 0)
        self.assertEqual(got[0].value, Decimal(0))
        self.assertEqual(got[1], Frame(Decimal(1550), False, True))

    def test_negative(self):
        self.assertEqual(self.p.feed(wire(b"01SN-00120"))[0].value, Decimal(-120))

    def test_parity_bit_is_ignored(self):
        raw = bytes(b | 0x80 for b in wire(b"01SN+01560"))
        self.assertEqual(self.p.feed(raw)[0].value, Decimal(1560))

    def test_frame_split_across_reads(self):
        raw = wire(b"01SN+01560")
        self.assertEqual(self.p.feed(raw[:5]), [])
        self.assertEqual(self.p.feed(raw[5:])[0].value, Decimal(1560))

    def test_bad_bcc_is_dropped_not_read(self):
        good = nu01a_bcc(b"01SN+01560")
        self.assertEqual(self.p.feed(wire(b"01SN+01560", bcc=good ^ 1)), [])
        self.assertEqual(self.p.rejected, 1)
        self.assertEqual(self.p.last_rejected, b"01SN+01560")

    def test_corrupted_digit_fails_bcc(self):
        raw = bytearray(wire(b"01SN+01560"))
        raw[8] ^= 0x01  # 数字の 1 ビット
        self.assertEqual(self.p.feed(bytes(raw)), [])

    def test_unknown_shape_is_dropped_even_with_good_bcc(self):
        for body in (b"02SN+01560", b"01XN+01560", b"01SX+01560", b"01SN+1560", b"01SN 01560", b"01SN+0156A"):
            self.assertEqual(self.p.feed(wire(body)), [], body)
        self.assertEqual(self.p.rejected, 6)

    def test_broken_frame_does_not_swallow_the_next(self):
        self.assertEqual(self.p.feed(b"\x0201SN+015" + wire(b"01SN+01560"))[0].value, Decimal(1560))

    def test_bcc_that_looks_like_control_char(self):
        for body in (b"01SN+01560", b"01MZ+00070", b"01SN+06170"):
            self.assertEqual(self.p.feed(wire(body))[0].value, Decimal(body[5:].decode()))

    def test_endless_noise_does_not_grow(self):
        for _ in range(100):
            self.p.feed(b"x" * 100)
        self.assertLessEqual(len(self.p._buf), 256)

    def test_simulator_round_trips(self):
        self.assertEqual(self.p.feed(frame_nu01a(Decimal(6170), True)), [Frame(Decimal(6170), True, True)])
        self.assertEqual(self.p.feed(frame_nu01a(Decimal(20), False)), [Frame(Decimal(20), False, True)])


class Nu01aStableTest(unittest.TestCase):
    def judge(self, tracker, stable, value, now):
        return judge_stable(Frame(Decimal(value), stable, True), tracker, now)

    def test_mark_alone_is_not_enough(self):
        t = StabilityTracker(NU01A_HOLD_SECONDS)
        self.assertFalse(self.judge(t, True, 4340, 0.0))
        self.assertFalse(self.judge(t, True, 4340, NU01A_HOLD_SECONDS - 0.1))
        self.assertTrue(self.judge(t, True, 4340, NU01A_HOLD_SECONDS))

    def test_same_value_without_mark_is_not_stable(self):
        t = StabilityTracker(NU01A_HOLD_SECONDS)
        for now in (0.0, 5.0, 10.0):
            self.assertFalse(self.judge(t, False, 6550, now))

    def test_losing_the_mark_restarts_the_count(self):
        t = StabilityTracker(NU01A_HOLD_SECONDS)
        self.assertFalse(self.judge(t, True, 3330, 0.0))
        self.assertFalse(self.judge(t, False, 3330, 1.0))
        self.assertFalse(self.judge(t, True, 3330, 1.5))
        self.assertFalse(self.judge(t, True, 3330, 3.0))
        self.assertTrue(self.judge(t, True, 3330, 3.5))

    def test_recording_stops_are_stable_and_passing_marks_are_not(self):
        rows = replay()
        self.assertGreater(len(rows), 300)
        stable_values = {v for _, v, s in rows if s}
        # 実車が止まった値は取れる
        for v in (1560, 3320, 6160, 0):
            self.assertIn(Decimal(v), stable_values)
        # S が 1 秒未満で消えた通過の値・動いている最中の S は取れない
        for v in (6580, 4340, 4350, 4360, 4370, 3340):
            self.assertNotIn(Decimal(v), stable_values)
        # M の帧だけの値は一度も安定にならない
        self.assertNotIn(Decimal(6550), stable_values)


if __name__ == "__main__":
    unittest.main()
