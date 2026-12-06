#!/usr/bin/env python3
"""Select CI jobs from changed paths; uncertainty always selects every job."""

import os
import subprocess
import sys


JOBS = ("backend", "frontend", "kaisha-web", "scanner-agent", "field-frontend", "scale-agent", "camera-agent",
        "store-agent")
ROOT = "excel/scrap-metal-system/"
# These root files are outside the test document root. The push workflow already
# ignores them because no test reads them; PRs still need required check results.
NO_TEST_FILES = {"CLAUDE.md", "README.md", ".gitignore"}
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


# PC files that field-frontend keeps byte copies of (src/pcShared, guarded by src/pcShared.test.mjs).
# A PR touching only these must still run the field check, or the copies drift silently.
# test_ci_changed_jobs.py reads PC_SHARED from field-frontend/scripts/sync-pc-shared.mjs so this cannot drift.
FIELD_READS_PC = tuple(f"{ROOT}frontend/src/utils/{name}" for name in (
    "plateValidation.ts", "kanaTable.ts", "plateSearch.ts", "romajiKana.ts", "pinyinFold.ts",
))


def select_jobs(paths):
    paths = list(paths)
    if not paths:
        return set(JOBS)

    selected = set()
    for path in paths:
        if path in NO_TEST_FILES or path.startswith(".claude/"):
            continue
        if path in FIELD_READS_PC:
            selected.add("field-frontend")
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


def main():
    if os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch":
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
