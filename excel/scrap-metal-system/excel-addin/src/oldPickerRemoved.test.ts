import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 第 4 批: 旧い簡略版の商品選択は消した。F2・▼ で出るのは Web の ProductSelector（picker.html の iframe）だけ。
// 残骸があると「どちらが出るか」が二通りになるので、形で守る。
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('旧い簡略版の商品選択が残っていない', () => {
  const html = read('../dialog.html');
  const ts = read('dialog.ts');
  const css = read('dialog.css');

  it('dialog.html に #ps の窓が無い', () => {
    expect(html).not.toMatch(/id="ps(-[a-z]+)?"/);
    expect(html).toMatch(/class="row-dd"|F2/); // 読めている証拠（空読みで緑にしない）
  });
  it('dialog.ts に旧い関数・状態・import が無い', () => {
    for (const s of ['openOldPicker', 'closePicker', 'paintPicker', 'paintPickNow', 'choosePicked', 'pickerKey', "from './productPick'", "$('ps"]) {
      expect(ts, s).not.toContain(s);
    }
    expect(ts).toContain('webPicker.open(row)'); // 新しい道は残っている
    expect(ts).not.toMatch(/\blet ps\b/);
    expect(ts).not.toMatch(/\bps\)/);
  });
  it('dialog.css に .ps-* / .pchip が無い', () => {
    expect(css).not.toMatch(/\.ps(-[a-z]+)?[{ ,:.]/);
    expect(css).not.toMatch(/\.pchip/);
    expect(css).toMatch(/\.acts\{/); // 読めている証拠
  });
  it('productPick.ts（旧い並べ方）は消えている', () => {
    expect(existsSync(resolve(__dirname, 'productPick.ts'))).toBe(false);
  });
});
