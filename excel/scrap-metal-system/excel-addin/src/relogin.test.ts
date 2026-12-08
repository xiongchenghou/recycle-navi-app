import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loginRequest } from './relogin';

// 大窓は面板の上に浮いたまま（Office の窓）。期限切れで「右の面板で入り直して」と言っても、面板は大窓の下で触れない
// （11-18 真 Excel: ウィンドウ メニューで本を前にしても大窓が上）。大窓の中で入り直す
describe('大窓の中で入り直す', () => {
  it('ID とパスワードがそろえば面板へ送る便り、欠けていれば一言', () => {
    expect(loginRequest(' xlop2 ', 'p')).toEqual({ t: 'login', code: 'xlop2', pw: 'p' });
    expect(loginRequest('', 'p')).toEqual({ error: 'ログイン ID を入れてください' });
    expect(loginRequest('xlop2', '')).toEqual({ error: 'パスワードを入れてください' });
  });
  it('大窓・商品選択の文言に「右の面板で入り直して」が残っていない（触れない所へ案内しない）', () => {
    for (const f of ['dialog.ts', 'picker/main.tsx']) {
      expect(fs.readFileSync(path.resolve(__dirname, f), 'utf8')).not.toMatch(/面板でログインし直/);
    }
  });
  it('入り直しの窓は商品選択（z-index 1000）より上', () => {
    const css = fs.readFileSync(path.resolve(__dirname, 'dialog.css'), 'utf8');
    const z = Number(/\.pr\.rl\s*\{[^}]*z-index:\s*(\d+)/.exec(css)?.[1]);
    expect(z).toBeGreaterThan(1000);
  });
});
