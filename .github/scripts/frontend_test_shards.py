#!/usr/bin/env python3
"""前端テスト（vitest）を N 片へ確定的に分け、全用例がちょうど 1 回ずつ回ったことを門で確かめる。

使い方（ci.yml の frontend-test / frontend から呼ぶ）:
  plan    --shard I --total N --files F [--weights F] --out DIR
          この片が回すファイルを plan.json に書く。frontend/vitest.ci.config.ts がそれを読む。
  collect --report report.json --root DIR --out DIR
          vitest の JSON 報告から、この片が実際に回したものを ran.json に書く。
  gate    --shards DIR [--weights-out F]
          全片を足し合わせ、漏れ・重複があれば赤にする。通ったら次の耗時表を書く。

分け方（同じ提交なら毎回同じ・人手の登記は要らない）:
  - 前回の耗時（--weights）が重い順に、その時点で一番軽い片へ入れる（LPT）。記録の無いファイルは中央値として扱う。
  - SPLIT_SECONDS を超えるファイルは用例の番号で割り、別々の片へ入れる（番号 % 割り数）。1 ファイルは 1 核しか
    使えず、最重の 1 本（209 例・422 秒）が全体の長さを決めていた（2026-12-10 実測 run 48476275685）。
  - 耗時表が古くても偏るだけで、漏れも重複も起きない。
"""

import argparse
import json
import math
import os
import statistics
import sys

from backend_test_shards import load_weights, read_lines, write_lines

SPLIT_SECONDS = 90.0
# 1 ファイルごとの起動（隔離環境・import）。vitest のファイル別の耗時には入っていない
FILE_OVERHEAD = 1.5


def assign(files, weights, total):
    """{片番号: {ファイル: [何番目, 割り数]}}。割らないファイルは [1, 1]。"""
    if total < 1:
        raise ValueError("total must be >= 1")
    known = [weights[f] for f in files if f in weights]
    default = statistics.median(known) if known else 1.0
    units = []
    for f in files:
        seconds = weights.get(f, default)
        parts = min(total, max(1, math.ceil(seconds / SPLIT_SECONDS)))
        units += [(seconds / parts + FILE_OVERHEAD, f, part, parts) for part in range(1, parts + 1)]
    load = [0.0] * total
    shards = {i: {} for i in range(1, total + 1)}
    for seconds, f, part, parts in sorted(units, key=lambda u: (-u[0], u[1], u[2])):
        # 同じファイルの別の部分は必ず別の片へ（1 片の中ではファイルは 1 回しか回せない）
        i = min((k for k in range(total) if f not in shards[k + 1]), key=lambda k: (load[k], k))
        load[i] += seconds
        shards[i + 1][f] = [part, parts]
    return shards


def cmd_plan(args):
    files = sorted(read_lines(args.files))
    if not files:
        sys.exit("no test files")
    if not 1 <= args.shard <= args.total:
        sys.exit(f"shard {args.shard} is outside 1..{args.total}")
    mine = assign(files, load_weights(args.weights), args.total)[args.shard]
    os.makedirs(args.out, exist_ok=True)
    write_lines(os.path.join(args.out, "all-files.txt"), files)
    write_lines(os.path.join(args.out, "index.txt"), [args.shard])
    write_lines(os.path.join(args.out, "total.txt"), [args.total])
    with open(os.path.join(args.out, "plan.json"), "w", encoding="utf-8") as f:
        json.dump(mine, f)
    split = {f: p for f, p in mine.items() if p[1] > 1}
    print(f"shard {args.shard}/{args.total}: {len(mine)} of {len(files)} test files, split: {split}")


def read_report(report, root):
    """{ファイル: {"tests": 用例数, "other": [他の片に任せた用例の番号]}} と、ファイルごとの秒数。"""
    ran, seconds = {}, {}
    for result in report["testResults"]:
        name = os.path.relpath(result["name"], root)
        tests = result["assertionResults"]
        ran[name] = {"tests": len(tests),
                     "other": [i for i, t in enumerate(tests) if (t.get("meta") or {}).get("otherShard")]}
        seconds[name] = sum(t.get("duration") or 0 for t in tests) / 1000
    return ran, seconds


def cmd_collect(args):
    with open(args.report, encoding="utf-8") as f:
        ran, seconds = read_report(json.load(f), os.path.realpath(args.root))
    with open(os.path.join(args.out, "ran.json"), "w", encoding="utf-8") as f:
        json.dump(ran, f)
    write_lines(os.path.join(args.out, "weights.tsv"), [f"{n}\t{seconds[n]:.1f}" for n in sorted(seconds)])
    print(f"ran {len(ran)} test files, {sum(r['tests'] - len(r['other']) for r in ran.values())} tests")


def gate(shard_dirs):
    """(問題の一覧, 用例の合計, ファイル数)。問題が空なら通過。"""
    if not shard_dirs:
        return ["no shard results"], 0, 0
    totals = {read_lines(os.path.join(d, "total.txt"))[0] for d in shard_dirs}
    if len(totals) != 1:
        return [f"shards disagree on the shard count: {sorted(totals)}"], 0, 0
    total = int(totals.pop())
    problems = []
    indexes = sorted(int(read_lines(os.path.join(d, "index.txt"))[0]) for d in shard_dirs)
    if indexes != list(range(1, total + 1)):
        problems.append(f"shard results {indexes} != 1..{total}")
    lists = {tuple(read_lines(os.path.join(d, "all-files.txt"))) for d in shard_dirs}
    if len(lists) != 1:
        problems.append("shards saw different test file lists")
    all_files = set().union(*lists)
    if not all_files:
        problems.append("the test file list is empty")
    runs = {}
    for d in shard_dirs:
        with open(os.path.join(d, "ran.json"), encoding="utf-8") as f:
            for name, r in json.load(f).items():
                runs.setdefault(name, []).append(r)
    if all_files - set(runs):
        problems.append(f"never ran: {sorted(all_files - set(runs))}")
    if set(runs) - all_files:
        problems.append(f"ran but not in the test file list: {sorted(set(runs) - all_files)}")
    tests = 0
    for name, rs in sorted(runs.items()):
        counts = {r["tests"] for r in rs}
        if len(counts) != 1:
            problems.append(f"{name}: shards saw different test counts {sorted(counts)}")
            continue
        count = counts.pop()
        if count == 0:
            # 用例が 0 のファイルは vitest 自身が赤にする。ここへ来るのは報告が欠けたとき
            problems.append(f"{name}: no tests in the report")
        tests += count
        others = [set(r["other"]) for r in rs]
        for i in range(count):
            times = sum(i not in o for o in others)
            if times != 1:
                problems.append(f"{name}: test #{i} ran {times} times")
                break
    return problems, tests, len(all_files)


def merge_weights(shards):
    """割ったファイルの耗時は片ごとに一部ずつなので足し合わせる。"""
    merged = {}
    for weights in shards:
        for name, seconds in weights.items():
            merged[name] = merged.get(name, 0.0) + seconds
    return merged


def cmd_gate(args):
    dirs = sorted(os.path.join(args.shards, d) for d in os.listdir(args.shards)
                  if os.path.isdir(os.path.join(args.shards, d)))
    problems, tests, files = gate(dirs)
    for p in problems:
        print(f"::error::{p}")
    if problems:
        sys.exit(1)
    print(f"OK: {len(dirs)} shards ran all {files} test files / {tests} tests exactly once")
    if args.weights_out:
        merged = merge_weights(load_weights(os.path.join(d, "weights.tsv")) for d in dirs)
        write_lines(args.weights_out, [f"{n}\t{merged[n]:.1f}" for n in sorted(merged)])


def main(argv=None):
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan")
    p.add_argument("--shard", type=int, required=True)
    p.add_argument("--total", type=int, required=True)
    p.add_argument("--files", required=True)
    p.add_argument("--weights")
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_plan)
    p = sub.add_parser("collect")
    p.add_argument("--report", required=True)
    p.add_argument("--root", default=".")
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_collect)
    p = sub.add_parser("gate")
    p.add_argument("--shards", required=True)
    p.add_argument("--weights-out")
    p.set_defaults(func=cmd_gate)
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
