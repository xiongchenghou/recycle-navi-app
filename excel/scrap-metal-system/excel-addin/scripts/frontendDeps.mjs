// 守卫: 加载项の商品選択は Web の ProductSelector そのもの（vite 別名で frontend の源码と依存を読む）。
// 別名の無い包（zustand・axios 等）は frontend の源码の位置から上へ探すので、frontend/node_modules が無いと
// 家目录の ~/node_modules を拾ってしまう（手元は緑・CI は赤 の前例あり）。組む前・試す前にここで止める。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PINNED = ['react', 'react-dom'];
const DEFAULT_FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend');

/** 問題の一覧を返す（空＝通る） */
export function checkFrontendDeps(frontendDir = DEFAULT_FRONTEND) {
  const nm = path.join(frontendDir, 'node_modules');
  if (!fs.existsSync(nm)) {
    return [`${nm} がありません。先に frontend で npm ci してください（無いままだと家目录などの別の node_modules を拾います）`];
  }
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(path.join(frontendDir, 'package-lock.json'), 'utf8')).packages ?? {};
  } catch {
    return [`${path.join(frontendDir, 'package-lock.json')} が読めません`];
  }
  const problems = [];
  for (const name of PINNED) {
    const want = lock[`node_modules/${name}`]?.version;
    if (!want) { problems.push(`frontend/package-lock.json に ${name} の版がありません`); continue; }
    let have;
    try { have = JSON.parse(fs.readFileSync(path.join(nm, name, 'package.json'), 'utf8')).version; } catch { have = undefined; }
    if (!have) problems.push(`frontend/node_modules に ${name} が入っていません（锁文件は ${want}）。frontend で npm ci してください`);
    else if (have !== want) problems.push(`frontend/node_modules の ${name} ${have} が锁文件の ${want} と違います。frontend で npm ci してください`);
  }
  return problems;
}

/** vite.config.ts から呼ぶ: 問題があれば投げて止める */
export function assertFrontendDeps(frontendDir) {
  const p = checkFrontendDeps(frontendDir);
  if (p.length) throw new Error('[excel-addin] frontend の依存が揃っていません:\n  - ' + p.join('\n  - '));
}

// CLI（npm run typecheck の先頭）
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = checkFrontendDeps();
  if (p.length) { console.error('[excel-addin] frontend の依存が揃っていません:\n  - ' + p.join('\n  - ')); process.exit(1); }
}
