import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { reserveStrip } from './stripSpace';

// 断網・期限切れの帯は画面の下端に固定で出る。Web の選品窓（.ps-modal）も下端まで伸びるので、
// そのままだと帯が一番下の行（操作説明と件数）を隠す（11-18 真 Excel で発見）。
// 帯が出ている間だけ、帯の高さぶん選品窓の下端を上げる。
describe('帯が出ている間は選品窓の下に帯の高さを空ける', () => {
  afterEach(() => reserveStrip(document, 0));

  it('帯の高さを html に書き、消えたら戻す', () => {
    reserveStrip(document, 38);
    expect(document.documentElement.dataset.xlStrip).toBe('on');
    expect(document.documentElement.style.getPropertyValue('--xl-strip-h')).toBe('38px');
    reserveStrip(document, 0);
    expect(document.documentElement.dataset.xlStrip).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--xl-strip-h')).toBe('');
  });

  it('picker.css が .ps-modal の下端を帯の高さぶん上げる', () => {
    const css = fs.readFileSync(path.resolve(__dirname, 'picker.css'), 'utf8');
    expect(css).toMatch(/html\[data-xl-strip\]\s+\.ps-modal\s*\{[^}]*bottom:\s*calc\(var\(--xl-strip-h\)/);
    expect(fs.readFileSync(path.resolve(__dirname, 'main.tsx'), 'utf8')).toMatch(/import '\.\/picker\.css'/);
  });

  it('Web の選品窓はまだ .ps-modal という名前（変わったらこの空けが効かなくなる）', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/components/ProductSelector.tsx'), 'utf8');
    expect(src).toMatch(/className="ps-modal /);
  });

  it('帯は高さを量って reserveStrip に渡す', () => {
    const main = fs.readFileSync(path.resolve(__dirname, 'main.tsx'), 'utf8');
    expect(main).toMatch(/reserveStrip\(document,/);
  });
});
