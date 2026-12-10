import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { mergeConfig } from 'vite';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import base from './vite.config';

/**
 * CI の分片だけが使う設定（手元の `npm test` は使わない）。どの片が何を回すかは
 * .github/scripts/frontend_test_shards.py が決めて plan.json に書く。ここはそれに従うだけ。
 * 用例の単位で割ったファイルは vitest.ci.runner.ts が自分の番号だけを回す。
 */
const plan: Record<string, [part: number, parts: number]> = JSON.parse(readFileSync(process.env.FRONTEND_SHARD_PLAN!, 'utf8'));

class PlanSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]) {
    return files.filter(f => relative(process.cwd(), f.moduleId) in plan);
  }
  // plan.json は重い順。重いものから始めて、最後に 1 本だけ残る時間を無くす
  async sort(files: TestSpecification[]) {
    const order = Object.keys(plan);
    const at = (f: TestSpecification) => order.indexOf(relative(process.cwd(), f.moduleId));
    return [...files].sort((a, b) => at(a) - at(b));
  }
}

export default mergeConfig(base, { test: { sequence: { sequencer: PlanSequencer }, runner: './vitest.ci.runner.ts' } });
