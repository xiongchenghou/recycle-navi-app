import re
import unittest
from pathlib import Path

import os

from ci_changed_jobs import (ADDIN_READS_PC, BACKEND_GUARDS_READING, DOC_GUARDS, DOCS_RUN_FULL_BACKEND, FIELD_READS_PC, JOBS, ROOT,
                             UI_TESTS_READ_BACKEND, full_run_requested, green_pr_run, outputs, select_jobs)

REPO = Path(__file__).resolve().parents[2]
BACKEND_TESTS = REPO / ROOT / "backend" / "src" / "test" / "java"


def backend_tests_reading(module):
    """Backend test classes that open files under ../<module>/ (both spellings in use)."""
    pattern = re.compile(
        rf'"\.\./{re.escape(module)}(/|")|Path\.of\(\s*"\.\."\s*,\s*"{re.escape(module)}"'
    )
    return {
        path.stem
        for path in BACKEND_TESTS.rglob("*.java")
        if pattern.search(path.read_text(encoding="utf-8"))
    }


# 前端等模块的测试里写成 '../../../backend/...' 的相对路径（import ?raw / readFileSync 两种写法都在用）
UI_READ_PATTERN = re.compile(r"""['"`]((?:\.\./)+(?:[\w.-]+/)*backend/[^'"`?\s$]*)""")
SOURCE_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py")


def ui_files_reading_backend():
    """{backend 下的文件: {读它的模块}}：扫描 backend 以外每个模块的源码和测试。"""
    found = {}
    for job in JOBS:
        if job == "backend":
            continue
        for path in (REPO / ROOT / job).rglob("*"):
            if "node_modules" in path.parts or not path.is_file() or path.suffix not in SOURCE_SUFFIXES:
                continue
            for rel in UI_READ_PATTERN.findall(path.read_text(encoding="utf-8", errors="ignore")):
                target = Path(os.path.normpath(path.parent / rel)).relative_to(REPO).as_posix()
                found.setdefault(target, set()).add(job)
    return found


def parse(output):
    return dict(line.split("=", 1) for line in output.splitlines())


class SelectJobsTest(unittest.TestCase):
    def test_single_module_runs_only_its_check(self):
        self.assertEqual(
            select_jobs(["excel/scrap-metal-system/kaisha-web/src/App.tsx"]),
            {"kaisha-web"},
        )

    def test_scale_agent_change_runs_its_python_check_only(self):
        # 以前は未知の道として全部の検査が回り、しかも Python の試験はどこでも回っていなかった（#1472 の A 意見 6）
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/scale-agent/scale_agent/agent.py"])))
        self.assertEqual(result["scale_agent"], "true")
        self.assertEqual(result["backend"], "false")
        self.assertEqual(result["frontend"], "false")

    def test_camera_agent_change_runs_its_python_check_only(self):
        # 監視カメラ代理（#1503 の A 意見 2）。秤の代理と同じく自分の Python 試験だけ回す
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/camera-agent/camera_agent/server.py"])))
        self.assertEqual(result["camera_agent"], "true")
        self.assertEqual(result["scale_agent"], "false")
        self.assertEqual(result["backend"], "false")

    def test_multi_module_change_runs_both_checks(self):
        self.assertEqual(
            select_jobs([
                "excel/scrap-metal-system/backend/pom.xml",
                "excel/scrap-metal-system/scanner-agent/package.json",
            ]),
            {"backend", "scanner-agent"},
        )

    def test_field_change_runs_its_own_check(self):
        for path in (
            "excel/scrap-metal-system/field-frontend/src/main.jsx",
            "excel/scrap-metal-system/field-frontend/package-lock.json",
            "excel/scrap-metal-system/field-frontend/tests/field-build.test.mjs",
        ):
            with self.subTest(path=path):
                selected = select_jobs([path])
                self.assertEqual(selected, {"field-frontend"})
                result = parse(outputs(selected))
                self.assertEqual(result["field_frontend"], "true")
                # 外場の解码器が変わったら、後端の回包がそれを通るかを確かめる連接点試験だけは走らせる
                self.assertEqual(result["backend"], "true")
                self.assertEqual(result["backend_tests"].split(","), sorted(BACKEND_GUARDS_READING["field-frontend"]))
                self.assertEqual(result["frontend"], "false")

    def test_field_and_order_ui_changes_keep_both_checks_and_backend_guards(self):
        selected = select_jobs([
            "excel/scrap-metal-system/field-frontend/src/main.jsx",
            "excel/scrap-metal-system/frontend/src/App.tsx",
        ])
        self.assertEqual(selected, {"field-frontend", "frontend", "excel-addin"})
        result = parse(outputs(selected))
        self.assertEqual(result["field_frontend"], "true")
        self.assertEqual(result["frontend"], "true")
        self.assertEqual(result["backend"], "true")
        self.assertEqual(result["backend_tests"].split(","), sorted(
            set(BACKEND_GUARDS_READING["frontend"]) | set(BACKEND_GUARDS_READING["field-frontend"])))

    def test_unrelated_or_docs_only_changes_do_not_silently_select_field(self):
        for paths in (
            ["CLAUDE.md"],
            ["excel/scrap-metal-system/frontend/src/App.tsx"],
        ):
            with self.subTest(paths=paths):
                self.assertEqual(parse(outputs(select_jobs(paths)))["field_frontend"], "false")

    def test_unknown_path_fails_open_to_all_checks(self):
        for paths in (
            [],
            [".github/workflows/ci.yml"],
            ["excel/scrap-metal-system/docs/fixtures/invoice-registration-normalization.json"],
            ["excel/scrap-metal-system/docs/ux-findings/LEDGER.md"],
            ["excel/scrap-metal-system/package.json"],
            ["excel/scrap-metal-system/frontend/src/App.tsx", "PROJECT-JOURNAL.md"],
            ["excel/scrap-metal-system/field-frontend-old/package.json"],
        ):
            with self.subTest(paths=paths):
                self.assertEqual(select_jobs(paths), set(JOBS))

    def test_root_files_known_not_to_be_read_by_tests_need_no_module(self):
        self.assertEqual(select_jobs(["CLAUDE.md", "README.md", ".gitignore"]), set())
        self.assertEqual(select_jobs([".claude/settings.local.json"]), set())
        self.assertEqual(
            select_jobs(["CLAUDE.md", "excel/scrap-metal-system/frontend/src/App.tsx"]),
            {"frontend", "excel-addin"},
        )

    def test_similar_directory_name_does_not_match(self):
        self.assertEqual(
            select_jobs(["excel/scrap-metal-system/backend-old/README.md"]),
            set(JOBS),
        )



class FieldCopiesOfPcFilesTest(unittest.TestCase):
    def test_pc_plate_file_change_also_runs_the_field_check(self):
        for path in FIELD_READS_PC:
            self.assertEqual(select_jobs([path]), {"frontend", "field-frontend", "excel-addin"}, path)

    def test_list_matches_the_field_sync_script(self):
        sync = Path(__file__).resolve().parents[2] / ROOT / "field-frontend/scripts/sync-pc-shared.mjs"
        names = re.findall(r"'([^']+\.ts)'", re.search(r"PC_SHARED = \[([^\]]*)\]", sync.read_text(encoding="utf-8")).group(1))
        self.assertTrue(names)
        self.assertEqual(sorted(FIELD_READS_PC), sorted(f"{ROOT}frontend/src/utils/{n}" for n in names))


class BackendGuardsTest(unittest.TestCase):
    def test_excel_addin_change_runs_only_its_check(self):
        result = parse(outputs(select_jobs([f"{ROOT}excel-addin/src/dialog.ts"])))
        self.assertEqual(result["excel_addin"], "true")
        self.assertEqual(result["frontend"], "false")
        self.assertEqual(result["backend"], "false")

    def test_pc_calc_file_change_also_runs_the_addin_check(self):
        # 加載項は Web の計算・品名検索を別名（@calc/@search）で直接読む。片方だけ変えても加載項の試験を回す
        for path in ADDIN_READS_PC:
            with self.subTest(path=path):
                self.assertEqual(select_jobs([path]), {"frontend", "excel-addin"})

    def test_any_frontend_change_also_runs_the_addin_check(self):
        # 商品選択（Web の ProductSelector そのもの）と frontend の锁文件で組むため
        for path in (
            f"{ROOT}frontend/src/components/ProductSelector.tsx",
            f"{ROOT}frontend/src/stores/authStore.ts",
            f"{ROOT}frontend/package-lock.json",
            f"{ROOT}frontend/tailwind.config.js",
        ):
            with self.subTest(path=path):
                self.assertIn("excel-addin", select_jobs([path]))

    def test_addin_list_matches_its_aliases_and_their_imports(self):
        tsconfig = (REPO / ROOT / "excel-addin" / "tsconfig.json").read_text(encoding="utf-8")
        aliased = re.findall(r'"@\w+":\s*\["\.\./([^"]+)"\]', tsconfig)
        self.assertTrue(aliased)  # 空だと下の比較が恒真になる
        want, todo = set(), [REPO / ROOT / a for a in aliased]
        while todo:
            f = todo.pop()
            rel = f.relative_to(REPO).as_posix()
            if rel in want:
                continue
            want.add(rel)
            for imp in re.findall(r"from '(\./[^']+)'", f.read_text(encoding="utf-8")):
                todo.append((f.parent / imp).with_suffix(".ts"))
        self.assertEqual(sorted(ADDIN_READS_PC), sorted(want))

    def test_frontend_only_change_still_runs_backend_guards(self):
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/frontend/src/App.tsx"])))
        self.assertEqual(result["frontend"], "true")
        self.assertEqual(result["backend"], "true")
        self.assertEqual(
            result["backend_tests"].split(","),
            sorted(BACKEND_GUARDS_READING["frontend"]),
        )

    def test_backend_change_runs_full_verify(self):
        for paths in (
            ["excel/scrap-metal-system/backend/pom.xml"],
            [
                "excel/scrap-metal-system/backend/pom.xml",
                "excel/scrap-metal-system/frontend/src/App.tsx",
            ],
            [".github/workflows/ci.yml"],
        ):
            with self.subTest(paths=paths):
                result = parse(outputs(select_jobs(paths)))
                self.assertEqual(result["backend"], "true")
                self.assertEqual(result["backend_tests"], "")

    def test_module_nobody_reads_skips_backend(self):
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/scanner-agent/package.json"])))
        self.assertEqual(result["backend"], "false")
        self.assertEqual(result["backend_tests"], "")
        result = parse(outputs(select_jobs(["CLAUDE.md"])))
        self.assertEqual(result["backend"], "false")

    def test_guard_list_matches_backend_tests_that_read_each_module(self):
        # 母数: the scan must see the backend test tree at all.
        self.assertGreater(len(list(BACKEND_TESTS.rglob("*Test.java"))), 100)
        for module in JOBS:
            if module == "backend":
                continue
            with self.subTest(module=module):
                self.assertEqual(
                    backend_tests_reading(module),
                    set(BACKEND_GUARDS_READING.get(module, ())),
                    "Update BACKEND_GUARDS_READING in ci_changed_jobs.py",
                )

    def test_docs_only_change_runs_doc_guards_not_full_verify(self):
        for paths in (
            ["excel/scrap-metal-system/docs/requirements/README.md"],
            ["excel/scrap-metal-system/CLAUDE.md", "excel/scrap-metal-system/skills/SKILL-database.md"],
            ["excel/scrap-metal-system/DEPLOY.md"],
            ["excel/scrap-metal-system/docs/REQ-customer-info-completion-店頭告知-A4.html"],
        ):
            with self.subTest(paths=paths):
                result = parse(outputs(select_jobs(paths)))
                self.assertEqual(result["backend"], "true")
                self.assertEqual(result["backend_tests"].split(","), sorted(DOC_GUARDS["docs"]))
                for job in JOBS:
                    if job != "backend":
                        self.assertEqual(result[job.replace("-", "_")], "false", job)

    def test_must_run_full_backend_never_downgraded_to_guards(self):
        # 漏判方向：这些改动只跑守卫＝该跑没跑
        for path in (
            "excel/scrap-metal-system/docs/schema-candidates/x.sql",
            "excel/scrap-metal-system/docs/integrations/price-sync/catalog.json",
            "excel/scrap-metal-system/backend/pom.xml",
            "excel/scrap-metal-system/backend/src/main/resources/db/migration/V236__x.sql",
            ".github/workflows/ci.yml",
            ".github/scripts/ci_changed_jobs.py",
        ):
            with self.subTest(path=path):
                result = parse(outputs(select_jobs([path, "excel/scrap-metal-system/docs/RELEASES.md"])))
                self.assertEqual((result["backend"], result["backend_tests"]), ("true", ""))

    def test_docs_with_backend_change_still_runs_full_verify(self):
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/docs/RELEASES.md",
                                            "excel/scrap-metal-system/backend/pom.xml"])))
        self.assertEqual((result["backend"], result["backend_tests"]), ("true", ""))

    def test_docs_with_frontend_change_runs_both_guard_sets(self):
        result = parse(outputs(select_jobs(["excel/scrap-metal-system/docs/RELEASES.md",
                                            "excel/scrap-metal-system/frontend/src/App.tsx"])))
        self.assertEqual(result["frontend"], "true")
        self.assertEqual(set(result["backend_tests"].split(",")),
                         set(DOC_GUARDS["docs"]) | set(BACKEND_GUARDS_READING["frontend"]))

    def test_repo_root_rule_files_need_no_check(self):
        for path in ("AGENTS.md", "docs/RULINGS.md", "docs/rulings/350.md", ".agents/x", ".codex/y"):
            with self.subTest(path=path):
                result = parse(outputs(select_jobs([path])))
                self.assertEqual({k for k, v in result.items() if v == "true"}, set())

    def test_doc_guard_list_matches_backend_tests_that_read_docs(self):
        pattern = re.compile(
            r'DOC_ROOT\.resolve\(|resolve\("\.\./docs"\)|"\.\./docs/|"\.\./DEPLOY\.md"'
            r'|getParent\(\)\.resolve\("docs/|Path\.of\(checkout, "docs/'
        )
        readers = {path.stem for path in BACKEND_TESTS.rglob("*Test.java")
                   if pattern.search(path.read_text(encoding="utf-8"))}
        self.assertGreater(len(readers), 5)  # 母数: the scan must find the known readers
        listed = {t for tests in DOC_GUARDS.values() for t in tests} | set(DOCS_RUN_FULL_BACKEND.values())
        self.assertEqual(readers, listed, "Update DOC_GUARDS in ci_changed_jobs.py")


class UiTestsReadBackendTest(unittest.TestCase):
    """方向相反的洞（2026-12-07・方案 v2 的 1-1 补洞）：前端的测试读后端的文件。
    只改那个后端文件时，后端照常全跑，但读它的前端测试也必须跑。"""

    def test_backend_file_read_by_frontend_test_also_runs_frontend(self):
        self.assertTrue(UI_TESTS_READ_BACKEND)
        for path, jobs in UI_TESTS_READ_BACKEND.items():
            selected = select_jobs([path])
            self.assertIn("backend", selected, path)
            for job in jobs:
                self.assertIn(job, selected, path)

    def test_other_backend_change_runs_backend_only(self):
        self.assertEqual(
            select_jobs([f"{ROOT}backend/src/main/java/com/scrapmetalrecycling/Application.java"]),
            {"backend"},
        )

    def test_list_matches_files_ui_tests_actually_read(self):
        found = ui_files_reading_backend()
        self.assertTrue(found, "扫描一件都没找到：扫描本身坏了")
        self.assertEqual({k: tuple(sorted(v)) for k, v in found.items()}, UI_TESTS_READ_BACKEND,
                         "Update UI_TESTS_READ_BACKEND in ci_changed_jobs.py")
        for path in found:
            self.assertTrue((REPO / path).is_file(), f"被读的文件不存在：{path}")


class GreenPrRunTest(unittest.TestCase):
    """main への push：同じ提交が PR で全緑のときだけ回し直しを省く。少しでも怪しければ普通に回す。"""

    ENV = {"GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/main", "GITHUB_REPOSITORY": "o/r",
           "GITHUB_SHA": "abc", "GITHUB_API_URL": "https://api.example", "GH_TOKEN": "t"}
    RUN = {"id": 7, "head_sha": "abc", "event": "pull_request", "conclusion": "success",
           "head_branch": "integ/1", "head_repository": {"full_name": "o/r"}}

    PULL = {"number": 5, "head": {"sha": "abc"}, "base": {"ref": "main"}}

    def ask(self, run=None, env=None, runs=None, pulls=None, events=("mentioned", "merged")):
        runs = runs if runs is not None else [] if run is None else [{**self.RUN, **run}]

        def fetch(url, token):
            if "/runs?" in url:
                return {"workflow_runs": runs}
            if url.endswith("/repos/o/r/pulls?state=all&head=o%3Ainteg%2F1"):
                return [self.PULL] if pulls is None else pulls
            self.assertIn("/issues/5/events", url)
            return [{"event": e} for e in events]
        return green_pr_run({**self.ENV, **(env or {})}, fetch)

    def test_same_commit_green_on_pr_is_not_run_again(self):
        self.assertEqual(self.ask({}), 7)
        self.assertNotIn("true", parse(outputs(set())).values())

    def test_anything_else_runs_normally(self):
        self.assertIsNone(self.ask())
        for run in ({"conclusion": "failure"}, {"conclusion": None}, {"head_sha": "def"}, {"event": "push"},
                    {"head_repository": {"full_name": "fork/r"}}, {"head_repository": None}):
            self.assertIsNone(self.ask(run), run)

    def test_checks_selected_against_another_branch_do_not_count(self):
        """別の枝に重ねた PR は、その枝との差分だけでテストが選ばれている。"""
        for event in ("base_ref_changed", "automatic_base_change_succeeded"):
            self.assertIsNone(self.ask({}, events=("mentioned", event)), event)
        self.assertIsNone(self.ask({}, events=("mentioned",) * 100))
        self.assertIsNone(self.ask(runs=[self.RUN, {**self.RUN, "id": 8}]))
        self.assertIsNone(self.ask({}, pulls=[]))
        self.assertIsNone(self.ask({}, pulls=[{**self.PULL, "base": {"ref": "x"}}]))
        self.assertIsNone(self.ask({}, pulls=[self.PULL, {**self.PULL, "number": 6}]))
        # 同じ名前の枝で前に出した PR（頭は別の提交）は数えない
        self.assertEqual(self.ask({}, pulls=[self.PULL, {"number": 6, "head": {"sha": "def"}, "base": {"ref": "x"}}]), 7)

    def test_workflow_hands_over_token_and_permissions(self):
        """渡し忘れると黙って毎回回し直すだけになり、上の試験では気付けない。"""
        ci = (REPO / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        changes = ci.split("\n  changes:\n", 1)[1].split("\n  backend-test:\n", 1)[0]
        self.assertIn("GH_TOKEN: ${{ github.token }}", changes)
        nightly = (REPO / ".github/workflows/nightly-full.yml").read_text(encoding="utf-8")
        caller = nightly.split("\n  ci:\n", 1)[1].split("\n  report:\n", 1)[0]
        for scope in ("contents: read", "actions: read", "pull-requests: read"):
            self.assertIn(f"      {scope}\n", changes)
            self.assertIn(f"      {scope}\n", caller)

    def test_only_pushes_to_main_may_skip(self):
        for env in ({"GITHUB_EVENT_NAME": "pull_request"}, {"GITHUB_REF": "refs/heads/x"}):
            self.assertIsNone(self.ask({}, env), env)

    def test_unreadable_github_runs_normally(self):
        def broken(url, token):
            raise OSError("down")
        self.assertIsNone(green_pr_run(self.ENV, broken))
        self.assertIsNone(green_pr_run(self.ENV, lambda url, token: {}))
        self.assertIsNone(green_pr_run({k: v for k, v in self.ENV.items() if k != "GH_TOKEN"}, None))


class FullRunTest(unittest.TestCase):
    """每天定时全量（2026-12-07・方案 v2 的 1-8）：不看差分，全部都跑。"""

    def test_nightly_call_dispatch_and_schedule_run_everything(self):
        for env in ({"GITHUB_EVENT_NAME": "schedule", "CI_FULL_RUN": "true"},
                    {"GITHUB_EVENT_NAME": "push", "CI_FULL_RUN": "true"},
                    {"GITHUB_EVENT_NAME": "workflow_dispatch"},
                    {"GITHUB_EVENT_NAME": "schedule"}):
            self.assertTrue(full_run_requested(env), env)

    def test_push_and_pr_still_select_by_diff(self):
        for env in ({"GITHUB_EVENT_NAME": "push", "CI_FULL_RUN": ""},
                    {"GITHUB_EVENT_NAME": "pull_request", "CI_FULL_RUN": ""},
                    {"GITHUB_EVENT_NAME": "pull_request"}):
            self.assertFalse(full_run_requested(env), env)


if __name__ == "__main__":
    unittest.main()
