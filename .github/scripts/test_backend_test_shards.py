import os
import tempfile
import unittest

import backend_test_shards as b

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TEST_ROOT = os.path.join(REPO, "excel/scrap-metal-system/backend/src/test/java")
WEIGHTS = os.path.join(REPO, ".github/backend-test-weights.tsv")


def touch(root, rel):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write("class X {}\n")


def write_shard(d, index, total, all_classes, planned, ran, tests):
    os.makedirs(d)
    b.write_lines(os.path.join(d, "index.txt"), [index])
    b.write_lines(os.path.join(d, "total.txt"), [total])
    b.write_lines(os.path.join(d, "all-classes.txt"), all_classes)
    b.write_lines(os.path.join(d, "shard-classes.txt"), planned)
    b.write_lines(os.path.join(d, "ran-classes.txt"), ran)
    b.write_lines(os.path.join(d, "tests.txt"), [tests])


class ListTestClassesTest(unittest.TestCase):
    def test_matches_surefire_default_includes_only(self):
        with tempfile.TemporaryDirectory() as root:
            for rel in ("a/FooTest.java", "a/TestBar.java", "a/BazTests.java", "a/QuxTestCase.java",
                        "a/Helper.java", "a/FooTestSupport.java", "b/c/DeepTest.java", "a/notes.txt"):
                touch(root, rel)
            self.assertEqual(b.list_test_classes(root),
                             ["a.BazTests", "a.FooTest", "a.QuxTestCase", "a.TestBar", "b.c.DeepTest"])


class AssignTest(unittest.TestCase):
    def test_every_class_exactly_once_and_deterministic(self):
        classes = [f"p.C{i}Test" for i in range(50)]
        weights = {"p.C1Test": 200.0, "p.C2Test": 180.0, "p.C3Test": 0.5}
        first = b.assign(classes, weights, 4)
        self.assertEqual(first, b.assign(list(reversed(classes)), dict(weights), 4))
        flat = [c for v in first.values() for c in v]
        self.assertEqual(sorted(flat), sorted(classes))
        self.assertEqual(len(flat), len(set(flat)))
        self.assertEqual(sorted(first), [1, 2, 3, 4])

    def test_new_class_without_weight_lands_in_some_shard(self):
        classes = ["p.OldTest", "p.BrandNewTest"]
        shards = b.assign(classes, {"p.OldTest": 10.0}, 3)
        self.assertIn("p.BrandNewTest", [c for v in shards.values() for c in v])

    def test_heavy_classes_are_spread(self):
        classes = ["p.ATest", "p.BTest", "p.CTest", "p.DTest"]
        shards = b.assign(classes, {c: 100.0 for c in classes}, 4)
        self.assertEqual(sorted(len(v) for v in shards.values()), [1, 1, 1, 1])

    def test_real_backend_tests_split_cleanly(self):
        classes = b.list_test_classes(TEST_ROOT)
        self.assertGreater(len(classes), 0)
        shards = b.assign(classes, b.load_weights(WEIGHTS), 4)
        flat = [c for v in shards.values() for c in v]
        self.assertEqual(sorted(flat), classes)


class PlanTest(unittest.TestCase):
    def test_includes_file_names_each_class_by_full_path(self):
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as out:
            touch(root, "a/FooTest.java")
            touch(root, "b/FooTest.java")
            plans = []
            for i in (1, 2):
                b.main(["plan", "--shard", str(i), "--total", "2", "--root", root, "--out", os.path.join(out, str(i))])
                plans += b.read_lines(os.path.join(out, str(i), "includes.txt"))
            self.assertEqual(sorted(plans), ["a/FooTest.java", "b/FooTest.java"])


class CollectTest(unittest.TestCase):
    def test_nested_reports_count_toward_outer_class(self):
        with tempfile.TemporaryDirectory() as reports, tempfile.TemporaryDirectory() as out:
            for name, tests, time in (("p.FooTest", 3, "1.5"), ("p.FooTest$Inner", 2, "0.5"), ("p.BarTest", 4, "1,200.0")):
                with open(os.path.join(reports, f"TEST-{name}.xml"), "w", encoding="utf-8") as f:
                    f.write(f'<testsuite name="{name}" tests="{tests}" time="{time}"/>')
            with open(os.path.join(reports, "p.FooTest.txt"), "w") as f:
                f.write("ignored")
            ran, tests, seconds = b.read_reports(reports)
            self.assertEqual(ran, {"p.FooTest", "p.BarTest"})
            self.assertEqual(seconds, {"p.FooTest": 2.0, "p.BarTest": 1200.0})


class SummaryTest(unittest.TestCase):
    LOG = "\n".join([
        "[INFO] Tests run: 7, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 1.2 s - in p.FooTest",
        "[INFO] Results:",
        "[WARNING] Tests run: 2625, Failures: 0, Errors: 0, Skipped: 3",
        "[INFO] BUILD SUCCESS",
    ])

    def test_takes_surefire_results_total_not_per_class_lines(self):
        self.assertEqual(b.read_summary(self.LOG.splitlines()), 2625)

    def test_missing_summary_is_an_error(self):
        with self.assertRaises(SystemExit):
            b.read_summary(["[INFO] Tests run: 7, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 1 s - in p.FooTest"])

    def test_collect_writes_summary_total(self):
        with tempfile.TemporaryDirectory() as reports, tempfile.TemporaryDirectory() as out:
            with open(os.path.join(reports, "TEST-p.FooTest.xml"), "w", encoding="utf-8") as f:
                f.write('<testsuite name="p.FooTest" tests="1" time="1"/>')
            log = os.path.join(out, "mvn.log")
            with open(log, "w", encoding="utf-8") as f:
                f.write(self.LOG)
            b.main(["collect", "--reports", reports, "--mvn-log", log, "--out", out])
            self.assertEqual(b.read_lines(os.path.join(out, "tests.txt")), ["2625"])


class GateTest(unittest.TestCase):
    ALL = ["p.ATest", "p.BTest", "p.CTest"]

    def run_gate(self, shards, baseline=10):
        with tempfile.TemporaryDirectory() as root:
            dirs = []
            for i, (planned, ran, tests) in enumerate(shards, start=1):
                d = os.path.join(root, f"s{i}")
                write_shard(d, i, len(shards), self.ALL, planned, ran, tests)
                dirs.append(d)
            return b.gate(dirs, baseline)[0]

    def test_passes_when_every_class_ran_once(self):
        self.assertEqual(self.run_gate([(["p.ATest"], ["p.ATest"], 5), (["p.BTest", "p.CTest"], ["p.BTest", "p.CTest"], 5)]), [])

    def test_fails_when_a_planned_class_did_not_run(self):
        problems = self.run_gate([(["p.ATest"], ["p.ATest"], 5), (["p.BTest", "p.CTest"], ["p.BTest"], 5)])
        self.assertTrue(any("never ran" in p and "p.CTest" in p for p in problems), problems)

    def test_fails_when_a_class_ran_twice(self):
        problems = self.run_gate([(["p.ATest"], ["p.ATest", "p.BTest"], 5), (["p.BTest", "p.CTest"], ["p.BTest", "p.CTest"], 5)])
        self.assertTrue(any("ran in more than one shard" in p for p in problems), problems)

    def test_fails_when_tests_drop_below_baseline(self):
        problems = self.run_gate([(["p.ATest"], ["p.ATest"], 4), (["p.BTest", "p.CTest"], ["p.BTest", "p.CTest"], 5)])
        self.assertTrue(any("baseline" in p for p in problems), problems)

    def test_fails_when_a_shard_result_is_missing(self):
        with tempfile.TemporaryDirectory() as root:
            d = os.path.join(root, "s1")
            write_shard(d, 1, 2, self.ALL, self.ALL, self.ALL, 10)
            problems = b.gate([d], 10)[0]
            self.assertTrue(any("!= 1..2" in p for p in problems), problems)


if __name__ == "__main__":
    unittest.main()
