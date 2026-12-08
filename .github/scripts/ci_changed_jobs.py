#!/usr/bin/env python3
"""Select CI jobs from changed paths; uncertainty always selects every job."""

import os
import subprocess
import sys


JOBS = ("backend", "frontend", "kaisha-web", "scanner-agent", "field-frontend", "scale-agent", "camera-agent",
        "store-agent", "excel-addin")
ROOT = "excel/scrap-metal-system/"
# These root files are outside the test document root. The push workflow already
# ignores them because no test reads them; PRs still need required check results.
NO_TEST_FILES = {"CLAUDE.md", "README.md", ".gitignore", "AGENTS.md"}
# Repo-root rule folders (RULINGS 等). No test opens them; tests only cite ruling numbers in comments.
NO_TEST_PREFIXES = (".claude/", ".agents/", ".codex/", "docs/")
# Backend tests that read another module's source files. When only that module
# changed, the backend check still runs these guards (not the whole verify).
# test_ci_changed_jobs.py scans the backend tests so this list cannot drift.
BACKEND_GUARDS_READING = {
    "frontend": (
        "CounterCancelSourceFrontEndParityTest",
        "CounterStepStampGuardTest",
        "CounterUxVocabularyFrontEndParityTest",
        "CyrillicInSourceGuardTest",
        "FieldProtocolVendorParityTest",
        "PcReadingIdPrefixParityTest",
        "PcTraceSecretFieldsParityTest",
        "PdfServiceUnitSnapshotTest",
        "PinRealtimePolicyTest",
        "PlateConstantsFrontEndParityTest",
        "ServerTimingHeaderTest",
        "SlipAuditActionLabelParityTest",
        "StoreAgentModuleFrontEndParityTest",
        "StoredFrontReasonFrontEndParityTest",
        "StrandedReasonLengthGuardTest",
    ),
    # 後端の回包が、現役の外場の解码器（field-frontend/src/fieldCatalogReply.mjs）の厳密な鍵比較を通ること（連接点）
    # 主前端 src/field/protocol/ が field-frontend の通信規約の写しと逐字で同じこと（FieldProtocolVendorParityTest）
    # 外場の協議の番号の既定が素の UUID（pc- を付けない＝内場行の判定の約束・PcReadingIdPrefixParityTest）
    "field-frontend": ("FieldProtocolVendorParityTest", "PcReadingIdPrefixParityTest", "ProductI18nNamesTest"),
}


# Docs under the module root that backend tests read (公开仓库 2026-12-07・1.0 分工 3）。
# A docs-only change runs just these guards instead of the whole verify (~30 min → a few).
# Keys are pseudo-modules returned by select_jobs; test_ci_changed_jobs.py scans the backend
# tests so a new doc-reading test cannot be missed.
DOC_GUARDS = {
    "docs": (
        "ControllerCoverageGuardTest",       # skills/SKILL-backend-api.md, CLAUDE.md
        "MigrationVersionRegistryTest",      # every .md in ROOT, skills/, docs/
        "ProductionVersionFreshnessTest",    # CLAUDE.md, README.md, skills/*.md, docs/RELEASES.md
        "ResetKeepListGuardTest",            # docs/RESET-TABLE-LIST.md
        "ShoumeishoWordingGuardTest",        # docs/*店頭告知*.html
        "V60CashClosingSqlContractTest",     # DEPLOY.md
    ),
}
# Shared contracts / schema proposals: a docs path, but treated as backend code → full verify.
DOCS_RUN_FULL_BACKEND = {
    f"{ROOT}docs/schema-candidates/": "FlywayUpgradePathIntegrationTest",
    f"{ROOT}docs/integrations/price-sync/": "CatalogContractBundleTest",
}
# Docs that non-backend tests read too: keep failing open to every check.
DOCS_READ_BY_UI_TESTS = (f"{ROOT}docs/fixtures/", f"{ROOT}docs/ux-findings/")


def doc_area(path):
    """Pseudo-module for a doc path under ROOT, or None when it is not a plain doc."""
    if not path.startswith(ROOT) or path.startswith(DOCS_READ_BY_UI_TESTS):
        return None
    if path.startswith(tuple(DOCS_RUN_FULL_BACKEND)):
        return "backend"
    rest = path[len(ROOT):]
    if rest.startswith(("docs/", "skills/")) or ("/" not in rest and rest.endswith((".md", ".html"))):
        return "docs"
    return None


# PC files that field-frontend keeps byte copies of (src/pcShared, guarded by src/pcShared.test.mjs).
# A PR touching only these must still run the field check, or the copies drift silently.
# test_ci_changed_jobs.py reads PC_SHARED from field-frontend/scripts/sync-pc-shared.mjs so this cannot drift.
FIELD_READS_PC = tuple(f"{ROOT}frontend/src/utils/{name}" for name in (
    "plateValidation.ts", "kanaTable.ts", "plateSearch.ts", "romajiKana.ts", "pinyinFold.ts",
))

# PC files the Excel add-in imports directly through its @calc/@search/@locales aliases (excel-addin/tsconfig.json),
# plus what those import. test_ci_changed_jobs.py derives this from the aliases so it cannot drift.
ADDIN_READS_PC = tuple(f"{ROOT}frontend/src/{name}" for name in (
    "utils/calculation.ts", "utils/productSearch.ts", "utils/productSearchDict.ts", "utils/productSearchRomaji.ts",
    "i18n/types.ts", "i18n/locales/ja-JP.ts",
))


# 加載項の商品選択は Web の ProductSelector を源码ごと組み込む（picker.html・vite 別名 @/）。
# 取り込む範囲は部品の import をたどった先まで広く、依存も frontend/node_modules（锁文件）で組むので、
# frontend の下が変われば加載項の試験も回す（並行 job なので待ち時間は増えない）。
ADDIN_READS_FRONTEND = f"{ROOT}frontend/"


# 方向相反：backend 以外的模块的测试读 backend 下的文件（前端测试拿后端的 Java 常量、固定样本对照）。
# 只改这些文件时，读它的模块的检查也要跑，否则对照的另一头悄悄漂走（2026-12-07・方案 v2 的 1-1 补洞）。
# test_ci_changed_jobs.py 扫描各模块的源码和测试，名单不会漂移。
UI_TESTS_READ_BACKEND = {
    f"{ROOT}backend/src/main/java/com/scrapmetalrecycling/util/CounterDocumentMatch.java": ("frontend",),
    f"{ROOT}backend/src/test/resources/fixtures/counter-details-revisions.json": ("frontend",),
    f"{ROOT}backend/src/test/java/com/scrapmetalrecycling/util/SlipContinuationPlanTest.java": ("excel-addin",),
}


def select_jobs(paths):
    paths = list(paths)
    if not paths:
        return set(JOBS)

    selected = set()
    for path in paths:
        if path in NO_TEST_FILES or path.startswith(NO_TEST_PREFIXES):
            continue
        area = doc_area(path)
        if area:
            selected.add(area)
            continue
        if path in FIELD_READS_PC:
            selected.add("field-frontend")
        selected.update(UI_TESTS_READ_BACKEND.get(path, ()))
        if path in ADDIN_READS_PC or path.startswith(ADDIN_READS_FRONTEND):
            selected.add("excel-addin")
        matched = False
        for job in JOBS:
            if path.startswith(f"{ROOT}{job}/"):
                selected.add(job)
                matched = True
                break
        if not matched:
            return set(JOBS)
    return selected


def backend_guard_tests(selected):
    """Guards to run when backend itself is not selected; empty means none."""
    if "backend" in selected:
        return ()
    tests = set()
    for job in selected:
        tests.update(BACKEND_GUARDS_READING.get(job, ()))
        tests.update(DOC_GUARDS.get(job, ()))
    return tuple(sorted(tests))


def outputs(selected):
    """GitHub step outputs. backend_tests empty + backend=true means full verify."""
    guards = backend_guard_tests(selected)
    lines = []
    for job in JOBS:
        run = job in selected or (job == "backend" and bool(guards))
        lines.append(f"{job.replace('-', '_')}={'true' if run else 'false'}")
    lines.append(f"backend_tests={','.join(guards)}")
    return "".join(f"{line}\n" for line in lines)


def changed_paths(base, head):
    if not base or set(base) == {"0"}:
        return None
    result = subprocess.run(
        ["git", "diff", "--name-only", "--no-renames", "-z", base, head],
        check=True,
        capture_output=True,
    )
    return [os.fsdecode(path) for path in result.stdout.split(b"\0") if path]


def full_run_requested(env):
    """手动触发、或定时全量（nightly-full.yml 经 workflow_call 传 full=true）时不看差分，全部都跑。"""
    return env.get("GITHUB_EVENT_NAME") in ("workflow_dispatch", "schedule") or env.get("CI_FULL_RUN") == "true"


def main():
    if full_run_requested(os.environ):
        selected = set(JOBS)
    else:
        try:
            paths = changed_paths(os.environ.get("CI_BASE_SHA"), os.environ["GITHUB_SHA"])
            selected = select_jobs(paths) if paths is not None else set(JOBS)
        except (KeyError, subprocess.CalledProcessError) as exc:
            print(f"Change detection unavailable; running all checks: {exc}", file=sys.stderr)
            selected = set(JOBS)

    output = outputs(selected)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        stream.write(output)
    print(output, end="")


if __name__ == "__main__":
    main()
