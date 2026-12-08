// @vitest-environment node
// 守卫: 商品選択（Web の ProductSelector）は frontend/node_modules の依存で組む。
// それが無い・react の版が frontend の锁文件と違う ときは、家目录の ~/node_modules 等を拾う前に止める。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFrontendDeps } from './frontendDeps.mjs';

function fakeFrontend({ lock = { react: '19.2.8', 'react-dom': '19.2.8' }, installed = { react: '19.2.8', 'react-dom': '19.2.8' }, noModules = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fe-deps-'));
  const packages = { '': { name: 'frontend' } };
  for (const [n, v] of Object.entries(lock)) packages[`node_modules/${n}`] = { version: v };
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  if (!noModules) {
    for (const [n, v] of Object.entries(installed)) {
      fs.mkdirSync(path.join(dir, 'node_modules', n), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', n, 'package.json'), JSON.stringify({ name: n, version: v }));
    }
  }
  return dir;
}

describe('checkFrontendDeps', () => {
  it('揃っていれば通る', () => {
    expect(checkFrontendDeps(fakeFrontend())).toEqual([]);
  });
  it('frontend/node_modules が無いと止める', () => {
    const p = checkFrontendDeps(fakeFrontend({ noModules: true }));
    expect(p.join('\n')).toMatch(/node_modules/);
    expect(p.join('\n')).toMatch(/npm ci/);
  });
  it('react の版が锁文件と違うと止める', () => {
    const p = checkFrontendDeps(fakeFrontend({ installed: { react: '18.3.1', 'react-dom': '19.2.8' } }));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/react 18\.3\.1.*19\.2\.8/);
  });
  it('react-dom が入っていないと止める', () => {
    const p = checkFrontendDeps(fakeFrontend({ installed: { react: '19.2.8' } }));
    expect(p.join('\n')).toMatch(/react-dom/);
  });
  it('锁文件に react が無ければ止める（比べる相手が無いのに通さない）', () => {
    const p = checkFrontendDeps(fakeFrontend({ lock: {} }));
    expect(p.join('\n')).toMatch(/package-lock/);
  });
  it('本物の frontend では通る（この worktree で npm ci 済み）', () => {
    expect(checkFrontendDeps(path.resolve(import.meta.dirname, '../../frontend'))).toEqual([]);
  });
});

describe('守卫がどこで効くか', () => {
  const here = path.resolve(import.meta.dirname, '..');
  it('vite.config.ts が読み込み時に呼ぶ（vite build・dev・vitest 全部に効く）', () => {
    const src = fs.readFileSync(path.join(here, 'vite.config.ts'), 'utf8');
    expect(src).toMatch(/import \{ assertFrontendDeps \} from '\.\/scripts\/frontendDeps\.mjs'/);
    expect(src).toMatch(/^assertFrontendDeps\(/m);
  });
  it('typecheck も先に守卫を通す（tsc は vite を通らない）', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
    expect(pkg.scripts.typecheck).toMatch(/^node scripts\/frontendDeps\.mjs && /);
  });
});
