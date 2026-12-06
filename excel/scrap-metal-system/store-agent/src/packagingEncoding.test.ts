import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

// Windows PowerShell 5.1 と Inno Setup は BOM の無い UTF-8 を ANSI として読み、日本語の行で構文が壊れる
// （2026-11-13 CI 実測: build-package.ps1 が「Unexpected token」で止まった）。wscript の .vbs は ASCII だけにする。
const dir = path.join(__dirname, '..', 'packaging');

test('packaging の .ps1・.iss は UTF-8 の BOM 付き・.vbs は ASCII だけ', () => {
  const files = fs.readdirSync(dir);
  const bom = files.filter(f => f.endsWith('.ps1') || f.endsWith('.iss'));
  assert.ok(bom.length >= 3, `数えた: ${bom.join(', ')}`);
  for (const f of bom) {
    const b = fs.readFileSync(path.join(dir, f));
    assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${f} に BOM が無い`);
  }
  const vbs = files.filter(f => f.endsWith('.vbs'));
  assert.ok(vbs.length >= 1);
  for (const f of vbs) {
    assert.ok([...fs.readFileSync(path.join(dir, f))].every(c => c < 0x80), `${f} に ASCII 以外がある`);
  }
});
