import unittest
from decimal import Decimal

from scale_agent.frames import Frame, FrameParser, make_parser
from scale_agent.sim_scale import FLAGGED_REGEX, Scale, frame, frame_flagged


def values(frames):
    return [f.value for f in frames]


class YaohuaFrameTest(unittest.TestCase):
    def test_single_frame_has_no_stable_flag(self):
        self.assertEqual(FrameParser().feed(b"wn000.000kg\r\n"), [Frame(Decimal("0.000"), None)])

    def test_values_and_prefixes(self):
        got = FrameParser().feed(b"wn128.400kg\r\nww012.5kg\r\nwn-003.250kg\r\n")
        self.assertEqual(values(got), [Decimal("128.400"), Decimal("12.5"), Decimal("-3.250")])

    def test_split_across_reads(self):
        p = FrameParser()
        self.assertEqual(p.feed(b"wn12"), [])
        self.assertEqual(p.feed(b"8.4"), [])
        self.assertEqual(values(p.feed(b"00kg")), [Decimal("128.400")])

    def test_no_delimiters(self):
        self.assertEqual(values(FrameParser().feed(b"wn001.000kgwn002.000kg")), [Decimal("1.000"), Decimal("2.000")])

    def test_garbage_is_dropped_not_guessed(self):
        p = FrameParser()
        self.assertEqual(p.feed(b"\x00\xffwn1x2.0kg"), [])
        self.assertEqual(values(p.feed(b"wn005.000kg")), [Decimal("5.000")])

    def test_buffer_does_not_grow_forever(self):
        p = FrameParser()
        p.feed(b"x" * 10000)
        self.assertLess(len(p._buf), 300)
        self.assertEqual(values(p.feed(b"wn001.000kg")), [Decimal("1.000")])

    def test_too_many_decimals_is_not_a_reading(self):
        # 小数 4 桁目は秤が出さない形。4 桁目以降で切れた数を値にしない
        self.assertEqual(FrameParser().feed(b"wn1.2345kg"), [])

    def test_simulator_frame_round_trips(self):
        self.assertEqual(values(make_parser("yaohua").feed(frame(Decimal("-12.5")))), [Decimal("-12.500")])


class PatternFrameTest(unittest.TestCase):
    def parser(self):
        return make_parser("pattern", FLAGGED_REGEX, "ST")

    def test_stable_flag_comes_from_the_scale(self):
        got = self.parser().feed(b"US,+000128.4kg\r\nST,+000128.4kg\r\nST,-000003.0kg\r\n")
        self.assertEqual(got, [Frame(Decimal("128.4"), False), Frame(Decimal("128.4"), True),
                               Frame(Decimal("-3.0"), True)])

    def test_simulator_flagged_round_trips(self):
        p = self.parser()
        self.assertEqual(p.feed(frame_flagged(Decimal("2500.5"), True)), [Frame(Decimal("2500.5"), True)])
        self.assertEqual(p.feed(frame_flagged(Decimal("0"), False)), [Frame(Decimal("0.0"), False)])

    def test_without_stable_group_falls_back_to_time(self):
        p = make_parser("pattern", r"N(?P<value>\d+)kg")
        self.assertEqual(p.feed(b"N120kg"), [Frame(Decimal("120"), None)])

    def test_config_mistakes_stop_at_startup(self):
        with self.assertRaises(ValueError):
            make_parser("pattern", None)
        with self.assertRaises(ValueError):
            make_parser("pattern", r"(?P<v>\d+)kg")       # value の組が無い
        with self.assertRaises(ValueError):
            make_parser("pattern", FLAGGED_REGEX, None)  # stable の組があるのに印の字が無い
        with self.assertRaises(ValueError):
            make_parser("unknown")


class SimulatorStableFlagTest(unittest.TestCase):
    # 🔴 起点は必ず渡す（壁の時計を読まない）。2026-11-11 CI で 1 回だけ赤くなった（#1568 の run 43067418385）:
    # 場面の終わりを「最初に呼ばれた時刻 + 長さ」で決めていたので、0.1 秒目に呼ぶと載せ終わりがちょうど 1.6 秒目になり、
    # 余裕が 0 だった。起点（機械の起動からの秒数）が 2 の冪の直前（63・511・1023 秒など）だと
    # 足し算の丸めで 1.6 秒目が境目の手前に落ちる —— 機械の遅さではなく起動からの秒数で決まる。
    T0S = (0.0, 63.0, 255.0, 511.0, 1023.0, 1023.95, 4095.3, 65535.0, 1_234_567.8)

    def test_flag_is_off_while_loading_and_on_when_settled(self):
        for t0 in self.T0S:
            with self.subTest(t0=t0):
                sim = Scale("cycle", Decimal(0), seed=1, t0=t0)
                self.assertFalse(sim.stable(t0 + 0.1))  # 始めは載せている途中（揺れる・1.5 秒）
                self.assertTrue(sim.stable(t0 + 1.6))   # 止まった（4 秒）
                self.assertTrue(sim.stable(t0 + 5.7))   # 下ろして空

    def test_the_cycle_follows_the_clock_not_the_moment_it_was_first_asked(self):
        """載せる 0〜1.5／止まる 1.5〜5.5／空 5.5〜8.5 —— 最初にいつ呼ばれても同じ"""
        for t0 in self.T0S:
            for first in (0.0, 0.1, 0.7, 1.4):
                with self.subTest(t0=t0, first=first):
                    sim = Scale("cycle", Decimal(0), seed=1, t0=t0)
                    self.assertFalse(sim.stable(t0 + first))
                    self.assertFalse(sim.stable(t0 + 1.4))
                    self.assertTrue(sim.stable(t0 + 1.6))
                    self.assertGreater(sim.gross(t0 + 5.4), 0)            # まだ載っている
                    self.assertTrue(sim.stable(t0 + 5.4))
                    self.assertEqual(sim.gross(t0 + 5.6), Decimal(0))     # 下ろした
                    self.assertTrue(sim.stable(t0 + 8.4))
                    self.assertFalse(sim.stable(t0 + 8.6))                # 次の車が載り始めた

    def test_a_long_silence_does_not_stretch_the_scene(self):
        """呼ばれない間も時計どおりに進む（間が空いても、呼ばれた時刻から数え直さない）"""
        sim = Scale("cycle", Decimal(0), seed=1, t0=100.0)
        self.assertFalse(sim.stable(100.0 + 0.1))
        self.assertFalse(sim.stable(100.0 + 8.5 * 3 + 0.2))   # 4 周目の載せている途中
        self.assertTrue(sim.stable(100.0 + 8.5 * 3 + 1.6))


if __name__ == "__main__":
    unittest.main()
