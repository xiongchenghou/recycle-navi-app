#!/usr/bin/env python3
"""後端テストを N 片へ確定的に分け、各片が実際に回した結果を門で突き合わせる。

使い方（ci.yml の backend-test / backend から呼ぶ）:
  plan    --shard I --total N --root src/test/java [--weights F] --out DIR
          全テスト類の一覧と、この片が回す類（surefire の includesFile）を書く。
  collect --reports target/surefire-reports --mvn-log F --out DIR
          この片が実際に回した類と耗時を surefire の XML から、件数を mvn 出力の Results 合計から書く。
  gate    --shards DIR --baseline F
          全片の結果を足し合わせ、漏れ・重複・件数の減りがあれば赤にする。

分け方（同じ提交なら毎回同じ・人手の登記は要らない）:
  - 対象は surefire の既定の includes と同じ名前（Test*.java / *Test.java / *Tests.java / *TestCase.java）。
    pom.xml に includes の指定は無い（2026-12-07 確認）ので、これが「分けない時に回る類」と一致する。
  - @Nested の内側の類は外側の類と一緒に回る（JUnit 5）。分けるのは最上位の類＝ファイル単位。
  - failsafe（*IT）は pom.xml に無く、今も回っていない。ここでも扱わない。
  - 前回の耗時（--weights・無くてもよい）が重い順に、その時点で一番軽い片へ入れる（LPT）。
    耗時の記録が無い類（新しく足した類を含む）は既知の耗時の中央値として扱う＝必ずどこかの片に入る。
    同じ耗時は類名の順で決める。耗時表が古くても偏るだけで、漏れも重複も起きない。
"""

import argparse
import os
import re
import statistics
import sys
import xml.etree.ElementTree as ET

# surefire の既定 includes（**/Test*.java, **/*Test.java, **/*Tests.java, **/*TestCase.java）
TEST_FILE = re.compile(r"^(Test[^/]*|[^/]*Test|[^/]*Tests|[^/]*TestCase)\.java$")


def list_test_classes(root):
    """root（src/test/java）配下の最上位テスト類を FQCN の昇順で返す。"""
    classes = []
    for dirpath, _dirs, files in os.walk(root):
        for name in files:
            if TEST_FILE.match(name):
                rel = os.path.relpath(os.path.join(dirpath, name), root)
                classes.append(rel[: -len(".java")].replace(os.sep, "."))
    return sorted(classes)


def load_weights(path):
    weights = {}
    if not path or not os.path.exists(path):
        return weights
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            name, seconds = line.split("\t")
            weights[name] = float(seconds)
    return weights


def assign(classes, weights, total):
    """各類を 1..total のどれか 1 片へ。戻り値は {片番号: [類...]}（類名順）。"""
    if total < 1:
        raise ValueError("total must be >= 1")
    known = [weights[c] for c in classes if c in weights]
    default = statistics.median(known) if known else 1.0
    load = [0.0] * total
    shards = {i: [] for i in range(1, total + 1)}
    for cls in sorted(classes, key=lambda c: (-weights.get(c, default), c)):
        i = min(range(total), key=lambda k: (load[k], k))
        load[i] += weights.get(cls, default)
        shards[i + 1].append(cls)
    return {i: sorted(v) for i, v in shards.items()}


def write_lines(path, lines):
    with open(path, "w", encoding="utf-8") as f:
        for line in lines:
            f.write(f"{line}\n")


def read_lines(path):
    with open(path, encoding="utf-8") as f:
        return [line.rstrip("\n") for line in f if line.strip()]


def cmd_plan(args):
    classes = list_test_classes(args.root)
    if not classes:
        sys.exit(f"no test classes under {args.root}")
    if not 1 <= args.shard <= args.total:
        sys.exit(f"shard {args.shard} is outside 1..{args.total}")
    mine = assign(classes, load_weights(args.weights), args.total)[args.shard]
    os.makedirs(args.out, exist_ok=True)
    write_lines(os.path.join(args.out, "all-classes.txt"), classes)
    write_lines(os.path.join(args.out, "shard-classes.txt"), mine)
    write_lines(os.path.join(args.out, "index.txt"), [args.shard])
    write_lines(os.path.join(args.out, "total.txt"), [args.total])
    # surefire の includesFile: src/test/java からのパス（他の類に誤って当たらない完全な名前）
    write_lines(os.path.join(args.out, "includes.txt"), [c.replace(".", "/") + ".java" for c in mine])
    print(f"shard {args.shard}/{args.total}: {len(mine)} of {len(classes)} test classes")


# surefire の Results 合計行（類ごとの行は「, Time elapsed: ... - in 類名」が続くので当たらない）
SUMMARY = re.compile(r"^\[(?:INFO|WARNING|ERROR)\] Tests run: (\d+), Failures: \d+, Errors: \d+, Skipped: \d+\s*$")


def read_summary(lines):
    """mvn 出力 → surefire が最後に出した Results の件数。基線（分けない時の件数）と同じ数え方。

    TEST-*.xml の tests 属性の合計はこれより少なく出る（2026-12-07 実測 8,769 対 11,284）ので件数には使わない。"""
    total = None
    for line in lines:
        m = SUMMARY.match(line.rstrip("\n"))
        if m:
            total = int(m.group(1))
    if total is None:
        sys.exit("no surefire 'Tests run:' summary in the mvn log")
    return total


def read_reports(reports_dir):
    """surefire の TEST-*.xml → (実際に回した最上位の類, XML 上の件数, 類ごとの秒数)。"""
    ran, seconds, tests = set(), {}, 0
    for name in sorted(os.listdir(reports_dir)):
        if not (name.startswith("TEST-") and name.endswith(".xml")):
            continue
        root = ET.parse(os.path.join(reports_dir, name)).getroot()
        suites = [root] if root.tag == "testsuite" else root.findall("testsuite")
        top = name[len("TEST-"): -len(".xml")].split("$")[0]  # @Nested は外側の類に数える
        ran.add(top)
        for suite in suites:
            tests += int(suite.get("tests", "0"))
            seconds[top] = seconds.get(top, 0.0) + float(suite.get("time", "0").replace(",", ""))
    return ran, tests, seconds


def cmd_collect(args):
    ran, _xml_tests, seconds = read_reports(args.reports)
    with open(args.mvn_log, encoding="utf-8", errors="replace") as f:
        tests = read_summary(f)
    os.makedirs(args.out, exist_ok=True)
    write_lines(os.path.join(args.out, "ran-classes.txt"), sorted(ran))
    write_lines(os.path.join(args.out, "tests.txt"), [tests])
    write_lines(os.path.join(args.out, "weights.tsv"), [f"{c}\t{seconds[c]:.1f}" for c in sorted(seconds)])
    print(f"ran {len(ran)} test classes, {tests} tests")


def gate(shard_dirs, baseline):
    """(問題の一覧, 件数の合計, 類の数) を返す（問題が空なら通過）。shard_dirs は各片の成果物の目録。"""
    problems = []
    if not shard_dirs:
        return ["no shard results"], 0, 0
    totals = {read_lines(os.path.join(d, "total.txt"))[0] for d in shard_dirs}
    if len(totals) != 1:
        return [f"shards disagree on the shard count: {sorted(totals)}"], 0, 0
    total = int(totals.pop())
    indexes = sorted(int(read_lines(os.path.join(d, "index.txt"))[0]) for d in shard_dirs)
    if indexes != list(range(1, total + 1)):
        problems.append(f"shard results {indexes} != 1..{total}")
    lists = {tuple(read_lines(os.path.join(d, "all-classes.txt"))) for d in shard_dirs}
    if len(lists) != 1:
        problems.append("shards saw different test class lists")
    all_classes = sorted(set().union(*lists))
    planned, ran, tests = [], [], 0
    for d in shard_dirs:
        planned += read_lines(os.path.join(d, "shard-classes.txt"))
        ran += read_lines(os.path.join(d, "ran-classes.txt"))
        tests += int(read_lines(os.path.join(d, "tests.txt"))[0])
    for label, got in (("planned", planned), ("ran", ran)):
        dup = sorted({c for c in got if got.count(c) > 1})
        if dup:
            problems.append(f"{label} in more than one shard: {dup}")
        missing = sorted(set(all_classes) - set(got))
        if missing:
            problems.append(f"never {label}: {missing}")
        extra = sorted(set(got) - set(all_classes))
        if extra:
            problems.append(f"{label} but not in the test class list: {extra}")
    if tests < baseline:
        problems.append(f"tests {tests} < baseline {baseline} (a test went missing; if it was deleted on purpose, "
                        f"lower .github/backend-test-baseline.txt in the same PR)")
    return problems, tests, len(all_classes)


def cmd_gate(args):
    dirs = sorted(os.path.join(args.shards, d) for d in os.listdir(args.shards)
                  if os.path.isdir(os.path.join(args.shards, d)))
    baseline = int(read_lines(args.baseline)[0])
    problems, tests, classes = gate(dirs, baseline)
    for d in dirs:
        print(f"{os.path.basename(d)}: {len(read_lines(os.path.join(d, 'ran-classes.txt')))} classes, "
              f"{read_lines(os.path.join(d, 'tests.txt'))[0]} tests")
    for p in problems:
        print(f"::error::{p}")
    if problems:
        sys.exit(1)
    print(f"OK: {len(dirs)} shards ran all {classes} test classes exactly once; {tests} tests (baseline {baseline})")
    if tests > baseline:
        print(f"::notice::tests grew to {tests}; .github/backend-test-baseline.txt may be raised from {baseline}")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("plan")
    a.add_argument("--shard", type=int, required=True)
    a.add_argument("--total", type=int, required=True)
    a.add_argument("--root", required=True)
    a.add_argument("--weights")
    a.add_argument("--out", required=True)
    a.set_defaults(func=cmd_plan)
    a = sub.add_parser("collect")
    a.add_argument("--reports", required=True)
    a.add_argument("--mvn-log", required=True)
    a.add_argument("--out", required=True)
    a.set_defaults(func=cmd_collect)
    a = sub.add_parser("gate")
    a.add_argument("--shards", required=True)
    a.add_argument("--baseline", required=True)
    a.set_defaults(func=cmd_gate)
    args = p.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
