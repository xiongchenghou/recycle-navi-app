import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { TestRunner, type RunnerTask, type RunnerTestCase } from 'vitest';

const plan: Record<string, [part: number, parts: number]> = JSON.parse(readFileSync(process.env.FRONTEND_SHARD_PLAN!, 'utf8'));
const flatten = (tasks: RunnerTask[]): RunnerTask[] => tasks.flatMap(t => t.type === 'suite' ? flatten(t.tasks) : [t]);

/** 割ったファイルでは「用例の番号 % 割り数」が自分の番のものだけを回す。他の片の分は印を付けて飛ばし、門がその印で突き合わせる。 */
export default class ShardRunner extends TestRunner {
  async onBeforeRunTask(test: RunnerTestCase) {
    await super.onBeforeRunTask(test);
    const [part, parts] = plan[relative(process.cwd(), test.file.filepath)];
    if (parts > 1 && flatten(test.file.tasks).indexOf(test) % parts !== part - 1) {
      test.mode = 'skip';
      (test.meta as { otherShard?: boolean }).otherShard = true;
    }
  }
}
