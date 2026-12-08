// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// 商品選択の CSS は frontend の Tailwind 設定で組む。content が frontend だけだと、
// 加載項側で足した帯（断網・期限切れ）の z-[2000] などが生成されず、Web の遮罩（z-50）の下に隠れる（11-18 真 Excel で発見）
describe('商品選択の CSS は加載項の picker 源も走査する', () => {
  const cfg = fs.readFileSync(path.resolve(__dirname, '../../postcss.config.js'), 'utf8');
  it('content に src/picker を含む', () => {
    expect(cfg).toMatch(/src\/picker\//); expect(cfg).toMatch(/own \+ '\*\*\/\*\.\{ts,tsx\}'/);
  });
  it('帯の z-[2000] は picker/main.tsx に書いてある（走査されれば生成される）', () => {
    expect(fs.readFileSync(path.resolve(__dirname, 'main.tsx'), 'utf8')).toContain('z-[2000]');
  });
});
