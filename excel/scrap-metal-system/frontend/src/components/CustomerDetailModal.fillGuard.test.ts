import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 顧客詳細の「証件の内容で補う」: 未保存の選択があるまま閉じる・移動しようとしたら、既存の
 * 「未保存の入力があります」の確認を通す（保存せずに選択を失わない）。判断は requestLeave の 1 か所。
 */
describe('CustomerDetailModal ↔ IdDocumentFillPanel', () => {
  const src = readFileSync(resolve(__dirname, 'CustomerDetailModal.tsx'), 'utf8');

  it('requestLeave の未保存判定に fillDirty が入っている', () => {
    const i = src.indexOf('const requestLeave');
    expect(i).toBeGreaterThan(0);
    expect(src.slice(i, i + 900)).toContain('fillDirty.current');
  });

  it('パネルの dirty を受け取り、書いた後の値を親（一覧）へ渡している', () => {
    expect(src).toContain('onDirtyChange={handleFillDirtyChange}');
    expect(src).toContain('onSaved={handleFilled}');
    expect(src).toContain("tab === 'changes'");
  });
});
