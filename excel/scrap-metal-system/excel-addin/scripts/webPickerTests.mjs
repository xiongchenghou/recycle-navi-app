// Web の選品窓まわりのテストを、加載項の scopeStorage を入れた状態で frontend の vitest で走らせる。
// 母数（ファイル数・件数）を最後に出し、0 件で緑にならないよう件数下限も見る。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const fe = path.resolve(here, '../../frontend');
const config = path.resolve(here, '../test-web/vitest.web-picker.config.ts');
const groups = ['src/components/ProductSelector', 'src/utils/productSelector', 'src/utils/productPickLog', 'src/hooks/useProductSelectorTemplates'];
const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xl-scope-')), 'count');
fs.writeFileSync(log, '');
const r = spawnSync('npx', ['vitest', 'run', ...groups, '--config', config], { cwd: fe, encoding: 'utf8', env: { ...process.env, XL_SCOPE_LOG: log } });
// CI では色付きで出る（11-18 CI: 335 件通ったのに件数が読めず赤）。色の符号を外してから数える
const out = ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\x1b\[[0-9;]*m/g, '');
process.stdout.write(out.split('\n').filter((l) => /FAIL|×|Test Files|Tests /.test(l)).join('\n') + '\n');
const m = out.match(/Tests\s+(\d+) passed/);
const scoped = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).reduce((a, x) => a + Number(x), 0);
fs.rmSync(path.dirname(log), { recursive: true, force: true });
console.log(`ブックごとの本機に差し替えた回数: ${scoped}`);
const min = 300;
if (r.status !== 0) process.exit(r.status ?? 1);
if (!m || Number(m[1]) < min) { console.error(`件数が少なすぎる（${m?.[1] ?? 0} < ${min}）: 対象が見つかっていない`); process.exit(1); }
if (scoped < 100) { console.error(`差し替えが少なすぎる（${scoped}）: scope が通っていない`); process.exit(1); }
