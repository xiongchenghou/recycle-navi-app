import unittest
from decimal import Decimal

from scale_agent.agent import Config, decide_send, fresh, judge_stable
from scale_agent.frames import Frame
from scale_agent.serial_port import SerialParams
from scale_agent.stability import StabilityTracker


class StabilityTest(unittest.TestCase):
    def test_same_value_for_one_second_is_stable(self):
        t = StabilityTracker()
        self.assertFalse(t.update(Decimal("10"), 0.0))
        self.assertFalse(t.update(Decimal("10"), 0.9))
        self.assertTrue(t.update(Decimal("10"), 1.0))

    def test_change_restarts(self):
        t = StabilityTracker()
        t.update(Decimal("10"), 0.0)
        t.update(Decimal("10"), 1.5)
        self.assertFalse(t.update(Decimal("10.5"), 1.6))
        self.assertTrue(t.update(Decimal("10.5"), 2.6))

    def test_same_value_different_notation(self):
        t = StabilityTracker()
        t.update(Decimal("10.0"), 0.0)
        self.assertTrue(t.update(Decimal("10.000"), 1.0))


class SendDecisionTest(unittest.TestCase):
    def test_change_waits_point_two_seconds(self):
        self.assertFalse(decide_send(10.1, (Decimal(1), False), (Decimal(0), False), 10.0))
        self.assertTrue(decide_send(10.2, (Decimal(1), False), (Decimal(0), False), 10.0))

    def test_stable_flip_counts_as_change(self):
        self.assertTrue(decide_send(10.2, (Decimal(1), True), (Decimal(1), False), 10.0))

    def test_heartbeat_every_second(self):
        self.assertFalse(decide_send(10.9, (Decimal(1), True), (Decimal(1), True), 10.0))
        self.assertTrue(decide_send(11.0, (Decimal(1), True), (Decimal(1), True), 10.0))

    def test_first_send(self):
        self.assertTrue(decide_send(0.5, (Decimal(0), False), None, 0.0))

    def test_silence_stops_sending(self):
        self.assertTrue(fresh(12.0, 10.0))
        self.assertFalse(fresh(12.01, 10.0))
        self.assertFalse(fresh(1.0, 0.0))


class JudgeStableTest(unittest.TestCase):
    def test_scale_flag_wins_over_time(self):
        t = StabilityTracker()
        self.assertTrue(judge_stable(Frame(Decimal("5"), True), t, 0.0))
        self.assertFalse(judge_stable(Frame(Decimal("5"), False), t, 5.0))

    def test_no_flag_uses_time(self):
        t = StabilityTracker()
        self.assertFalse(judge_stable(Frame(Decimal("5")), t, 0.0))
        self.assertTrue(judge_stable(Frame(Decimal("5")), t, 1.0))


class SerialParamsTest(unittest.TestCase):
    def test_nu01a_range(self):
        import termios
        p = SerialParams(baud=57600, data_bits=7, parity="E", stop_bits=2)
        f = p.cflag()
        self.assertEqual(f & termios.CSIZE, termios.CS7)
        self.assertTrue(f & termios.CSTOPB)
        self.assertTrue(f & termios.PARENB)
        self.assertFalse(f & termios.PARODD)
        self.assertEqual(p.label(), "57600 7E2")

    def test_odd_and_default(self):
        import termios
        o = SerialParams(parity="O").cflag()
        self.assertTrue(o & termios.PARENB and o & termios.PARODD)
        d = SerialParams().cflag()
        self.assertEqual(d & termios.CSIZE, termios.CS8)
        self.assertFalse(d & (termios.PARENB | termios.CSTOPB))

    def test_rejects_unknown(self):
        for bad in (SerialParams(baud=115200), SerialParams(data_bits=6), SerialParams(parity="M"),
                    SerialParams(stop_bits=3)):
            with self.assertRaises(ValueError):
                bad.validate()


SMALL = {"SCALE_AGENT_KEY": "k", "SCALE_SMALL_PORT": "/dev/ttyUSB0"}


class ConfigTest(unittest.TestCase):
    def test_key_is_required(self):
        with self.assertRaises(SystemExit):
            Config.from_env({"SCALE_SMALL_PORT": "/dev/ttyUSB0"})

    def test_defaults_are_the_small_scale(self):
        c = Config.from_env(dict(SMALL, SCALE_SMALL_CMD_TARE="T\\r\\n"))
        self.assertEqual([s.source for s in c.scales], ["small"])
        s = c.scales[0]
        self.assertEqual(s.serial, SerialParams(1200, 8, "N", 1))
        self.assertEqual(s.fmt, "yaohua")
        self.assertEqual(s.cmd_tare, b"T\r\n")
        self.assertIsNone(s.cmd_zero)

    def test_two_scales_each_with_own_port_and_serial(self):
        c = Config.from_env(dict(SMALL, SCALES="small,truck", SCALE_TRUCK_PORT="/dev/ttyUSB1",
                                 SCALE_TRUCK_BAUD="9600", SCALE_TRUCK_DATA_BITS="7", SCALE_TRUCK_PARITY="e",
                                 SCALE_TRUCK_STOP_BITS="2", SCALE_TRUCK_FORMAT="pattern",
                                 SCALE_TRUCK_FRAME_REGEX=r"(?P<stable>ST|US),(?P<value>\d+)kg",
                                 SCALE_TRUCK_STABLE_TOKEN="ST"))
        small, truck = c.scales
        self.assertEqual((small.source, small.port), ("small", "/dev/ttyUSB0"))
        self.assertEqual((truck.source, truck.port), ("truck", "/dev/ttyUSB1"))
        self.assertEqual(truck.serial, SerialParams(9600, 7, "E", 2))
        self.assertEqual(truck.parser().feed(b"ST,1200kg"), [Frame(Decimal("1200"), True)])

    def test_bad_settings_stop_at_startup(self):
        bad = [
            dict(SMALL, SCALES="big"),
            dict(SMALL, SCALES=""),
            {"SCALE_AGENT_KEY": "k"},                                     # PORT が無い
            dict(SMALL, SCALES="small,truck", SCALE_TRUCK_PORT="/dev/ttyUSB0"),  # 同じシリアル
            dict(SMALL, SCALE_SMALL_BAUD="115200"),
            dict(SMALL, SCALE_SMALL_PARITY="X"),
            dict(SMALL, SCALE_SMALL_BAUD="abc"),
            dict(SMALL, SCALE_SMALL_FORMAT="pattern"),                    # 正規表現が無い
            dict(SMALL, SCALE_SMALL_FORMAT="pattern", SCALE_SMALL_FRAME_REGEX="(?P<value>"),
        ]
        with self.assertRaises(SystemExit) as dup:
            Config.from_env(dict(SMALL, SCALES="small,small"))
        self.assertIn("同じ秤が 2 回", str(dup.exception))
        for env in bad:
            with self.subTest(env=env), self.assertRaises(SystemExit):
                Config.from_env(env)


if __name__ == "__main__":
    unittest.main()
