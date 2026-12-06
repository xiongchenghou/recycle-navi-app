"""没车 5 分で預置点へ戻す（home.py・大王 11-28）の試験。時計は手で進める。"""
import unittest

from camera_agent.config import Config, ConfigError
from camera_agent.home import HomeKeeper, parse_homes
from camera_agent.nvr import NvrError
from camera_agent.yard import SAMPLE_H, SAMPLE_W, Roi, Watcher, YardCamera


class FakePtz:
    def __init__(self):
        self.calls = []
        self.fail = False

    def goto_preset(self, ch, preset):
        if self.fail:
            raise NvrError("unreachable", "x")
        self.calls.append((ch, preset))


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def keeper(homes=None):
    ptz, clock = FakePtz(), Clock()
    return HomeKeeper(ptz, homes or {2: 1, 6: 1}, clock=clock), ptz, clock


def watch(k, c, secs, chs=None, step=5.0):
    """副码流が途切れずに来ている（step 秒ごとに 1 枚・動きなし）まま secs 秒進める"""
    chs = list(k.homes) if chs is None else chs
    end = c.t + secs
    for ch in chs:
        k.sample(ch, c.t)
    while c.t < end:
        c.t = min(c.t + step, end)
        for ch in chs:
            k.sample(ch, c.t)


class HomeKeeperTest(unittest.TestCase):
    def test_returns_once_after_frames_have_been_quiet_for_5_minutes(self):
        k, ptz, c = keeper()
        watch(k, c, 299)
        self.assertEqual(k.tick(), [])
        watch(k, c, 1)
        self.assertEqual(sorted(k.tick()), [2, 6])
        self.assertEqual(sorted(ptz.calls), [(2, 1), (6, 1)])
        # 静かなまま: 送り続けない
        watch(k, c, 3600)
        self.assertEqual(k.tick(), [])
        self.assertEqual(len(ptz.calls), 2)

    def test_motion_resets_the_wait_and_returns_only_after_5_quiet_minutes(self):
        k, ptz, c = keeper({2: 1})
        watch(k, c, 300)
        k.tick()
        ptz.calls.clear()
        watch(k, c, 100)
        k.motion(2, c.t)     # 誰かが向きを変えた／車が来た
        watch(k, c, 200)
        k.motion(2, c.t)     # まだ動いている
        watch(k, c, 299)
        self.assertEqual(k.tick(), [])
        watch(k, c, 1)
        self.assertEqual(k.tick(), [2])
        self.assertEqual(ptz.calls, [(2, 1)])

    def test_own_turn_back_is_not_counted_as_motion(self):
        k, ptz, c = keeper({6: 3})
        watch(k, c, 300)
        k.tick()
        watch(k, c, 5)
        k.motion(6, c.t)     # 戻したときの動き（20 秒以内）
        watch(k, c, 600)
        self.assertEqual(k.tick(), [])
        self.assertEqual(ptz.calls, [(6, 3)])

    def test_other_channels_are_ignored(self):
        k, ptz, c = keeper({2: 1})
        watch(k, c, 300)
        k.tick()
        k.motion(7, c.t)
        watch(k, c, 600)
        self.assertEqual(k.tick(), [])

    def test_failure_is_retried_next_tick_and_not_raised(self):
        k, ptz, c = keeper({2: 1})
        ptz.fail = True
        watch(k, c, 300)
        self.assertEqual(k.tick(), [])
        self.assertEqual(k.failed[2], 1)
        ptz.fail = False
        watch(k, c, 15)
        self.assertEqual(k.tick(), [2])

    def test_never_turns_while_no_frames_arrive(self):
        # ffmpeg が起きない・副码流が来ない: 見えていないので静かとはみなさない（Codex 査読 #1901）
        k, ptz, c = keeper({2: 1})
        c.t += 3600
        self.assertEqual(k.tick(), [])
        self.assertEqual(ptz.calls, [])

    def test_stream_drop_pauses_and_restarts_the_quiet_count(self):
        k, ptz, c = keeper({2: 1})
        watch(k, c, 200)
        c.t += 600                       # 副码流が切れた（車が来ていても見えない）
        self.assertEqual(k.tick(), [])
        watch(k, c, 299)                 # 戻ってから数え直し
        self.assertEqual(k.tick(), [])
        watch(k, c, 1)
        self.assertEqual(k.tick(), [2])

    def test_motion_on_another_channel_during_the_first_turn_back_is_respected(self):
        # 2 号を回している間に 6 号へ車が来たら、6 号は戻さない（Codex 査読 #1901）
        k, ptz, c = keeper()
        watch(k, c, 300)
        orig = ptz.goto_preset

        def slow(ch, preset):
            orig(ch, preset)
            if ch == 2:
                c.t += 1
                k.motion(6, c.t)
        ptz.goto_preset = slow
        self.assertEqual(k.tick(), [2])
        self.assertEqual(ptz.calls, [(2, 1)])
        self.assertTrue(k.dirty[6])

    def test_motion_during_its_own_request_keeps_it_dirty(self):
        # 回している最中に（戻す前の時刻で）動きが届いたら消さない＝5 分後にもう一度戻す
        k, ptz, c = keeper({2: 1})
        watch(k, c, 300)
        orig = ptz.goto_preset

        def racing(ch, preset):
            k.motion(ch, c.t)            # 落ち着き時間の前に届いた動き
            orig(ch, preset)
        ptz.goto_preset = racing
        self.assertEqual(k.tick(), [2])
        self.assertTrue(k.dirty[2])


class ParseTest(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_homes(""), {})
        self.assertEqual(parse_homes("2:1; 6:1"), {2: 1, 6: 1})
        for bad in ("2", "2:0", "9:1", "2:17", "2:1;2:3", "x:1"):
            with self.assertRaises(ValueError, msg=bad):
                parse_homes(bad)


class WatcherHookTest(unittest.TestCase):
    def watcher(self):
        cam = YardCamera("WORK", 2, Roi(0, 0, 1, 1))
        return Watcher(cam, "ffmpeg", "rtsp://x", grabber=None, uploader=None, keep=None, agent_id="a", per_hour=1)

    def test_roi_motion_is_reported_with_the_channel(self):
        w = self.watcher()
        seen = []
        w.on_sample = lambda ch, t, moved: seen.append((ch, t, moved))
        still = bytes(SAMPLE_W * SAMPLE_H)
        moved = bytes([200]) * (SAMPLE_W * SAMPLE_H)
        w.trigger.feed = lambda f, t: None    # 撮影の判定はこの試験の外
        w.on_frame(still, 1.0)
        w.on_frame(still, 1.25)
        w.on_frame(moved, 1.5)
        # 動かない枚も知らせる（＝見えている証拠）・動いた枚だけ True
        self.assertEqual(seen, [(2, 1.0, False), (2, 1.25, False), (2, 1.5, True)])


BASE = {"CAMERA_NVR_BASE": "http://192.168.10.102", "CAMERA_NVR_USER": "v", "CAMERA_NVR_PASSWORD": "p",
        "CAMERA_STORE_DIR": "/tmp/x", "CAMERA_VIEW_KEY": "k" * 40, "CAMERA_ALLOWED_ORIGINS": "https://app.recycle-navi.co.jp"}
YARD = {"CAMERA_YARD_URL": "https://api.example", "CAMERA_YARD_KEY": "y" * 40,
        "CAMERA_YARD_WORK": "2:0,0,1,1;6:0,0,1,1"}
PTZ = {"CAMERA_NVR_PTZ_USER": "z", "CAMERA_NVR_PTZ_PASSWORD": "q"}


class ConfigTest(unittest.TestCase):
    def test_off_by_default(self):
        self.assertEqual(Config.from_env({**BASE, **YARD, **PTZ}).home_presets, {})

    def test_on(self):
        cfg = Config.from_env({**BASE, **YARD, **PTZ, "CAMERA_HOME": "2:1;6:1"})
        self.assertEqual(cfg.home_presets, {2: 1, 6: 1})

    def test_needs_ptz_account_and_a_watched_channel(self):
        with self.assertRaises(ConfigError):
            Config.from_env({**BASE, **YARD, "CAMERA_HOME": "2:1"})
        with self.assertRaises(ConfigError):
            Config.from_env({**BASE, **YARD, **PTZ, "CAMERA_HOME": "4:1"})
        with self.assertRaises(ConfigError):
            Config.from_env({**BASE, **YARD, **PTZ, "CAMERA_HOME": "2"})


if __name__ == "__main__":
    unittest.main()
