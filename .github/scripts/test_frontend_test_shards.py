"""frontend_test_shards.py: 漏れ・重複が必ず赤になること、分け方が確定的であること。"""

import json
import os
import tempfile
import unittest

import frontend_test_shards as s

FILES = [f"src/f{i}.test.ts" for i in range(20)] + ["src/heavy.test.tsx"]
WEIGHTS = {"src/heavy.test.tsx": 400.0, "src/f0.test.ts": 30.0, "src/f1.test.ts": 2.0}


class AssignTest(unittest.TestCase):
    def test_every_part_is_assigned_once_and_never_twice_in_a_shard(self):
        for total in (1, 2, 6, 40):
            got = [(f, *p) for shard in s.assign(FILES, WEIGHTS, total).values() for f, p in shard.items()]
            parts = min(total, 5)  # ceil(400 / 90)
            want = [(f, 1, 1) for f in FILES[:-1]] + [(FILES[-1], i, parts) for i in range(1, parts + 1)]
            self.assertEqual(sorted(got), sorted(want))

    def test_same_input_same_plan_and_no_weights_still_covers(self):
        self.assertEqual(s.assign(FILES, WEIGHTS, 6), s.assign(FILES, WEIGHTS, 6))
        self.assertEqual(sorted(f for x in s.assign(FILES, {}, 6).values() for f in x), sorted(FILES))


class GateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = tmp.name

    def shards(self, rans, files=("a", "b"), total=None):
        dirs = []
        for i, ran in enumerate(rans, 1):
            d = os.path.join(self.root, f"s{i}")
            os.makedirs(d, exist_ok=True)
            s.write_lines(os.path.join(d, "index.txt"), [i])
            s.write_lines(os.path.join(d, "total.txt"), [total or len(rans)])
            s.write_lines(os.path.join(d, "all-files.txt"), files)
            with open(os.path.join(d, "ran.json"), "w", encoding="utf-8") as f:
                json.dump({n: {"tests": t, "other": o} for n, (t, o) in ran.items()}, f)
            dirs.append(d)
        return s.gate(dirs)

    def test_split_file_passes_when_parts_complement(self):
        self.assertEqual(self.shards([{"a": (3, [1])}, {"a": (3, [0, 2]), "b": (2, [])}]), ([], 5, 2))

    def test_red(self):
        cases = {
            "用例の漏れ": [{"a": (3, [1])}, {"a": (3, [0, 1, 2]), "b": (2, [])}],
            "用例の重複": [{"a": (3, [1])}, {"a": (3, [0]), "b": (2, [])}],
            "部分の片方だけ": [{"a": (3, [1])}, {"b": (2, [])}],
            "割らないファイルの二重": [{"a": (3, []), "b": (2, [])}, {"b": (2, [])}],
            "ファイルの漏れ": [{"a": (3, [])}, {}],
            "一覧に無いファイル": [{"a": (3, []), "b": (2, [])}, {"c": (1, [])}],
            "用例数の食い違い": [{"a": (3, [1])}, {"a": (4, [0, 2, 3]), "b": (2, [])}],
            "用例 0": [{"a": (0, [])}, {"b": (2, [])}],
        }
        for name, rans in cases.items():
            with self.subTest(name):
                self.assertNotEqual(self.shards(rans)[0], [])

    def test_missing_shard_is_red(self):
        self.assertNotEqual(self.shards([{"a": (1, []), "b": (1, [])}], total=2)[0], [])
        self.assertNotEqual(s.gate([])[0], [])


class WeightsTest(unittest.TestCase):
    def test_parts_of_a_split_file_are_summed(self):
        self.assertEqual(s.merge_weights([{"a": 10.0, "b": 1.0}, {"a": 5.5}]), {"a": 15.5, "b": 1.0})


class ReportTest(unittest.TestCase):
    def test_native_skip_is_not_another_shard(self):
        report = {"testResults": [{"name": "/r/src/a.test.ts", "assertionResults": [
            {"status": "passed", "duration": 1500, "meta": {}},
            {"status": "skipped", "meta": {}},
            {"status": "skipped", "meta": {"otherShard": True}}]}]}
        self.assertEqual(s.read_report(report, "/r"),
                         ({"src/a.test.ts": {"tests": 3, "other": [2]}}, {"src/a.test.ts": 1.5}))


if __name__ == "__main__":
    unittest.main()
