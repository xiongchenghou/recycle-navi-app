import { describe, it, expect, vi } from 'vitest';
import { purchaseMatrixPrintTitle, printWithTitle } from './purchaseMatrixPrint';

describe('purchaseMatrixPrintTitle', () => {
  it('期間がファイル名に入る(印刷ダイアログの既定名は document.title から来る)', () => {
    expect(purchaseMatrixPrintTitle('2026-09-01', '2026-09-02'))
      .toBe('仕入記録_2026-09-01_2026-09-02');
  });
});

describe('printWithTitle', () => {
  it('印刷の間だけ title を差し替える', () => {
    const doc = { title: '元のタイトル' };
    let seen = '';
    printWithTitle('仕入記録_2026-09-01_2026-09-02', doc, () => { seen = doc.title; });

    expect(seen).toBe('仕入記録_2026-09-01_2026-09-02');
    expect(doc.title).toBe('元のタイトル');
  });

  it('印刷が例外を投げても title を必ず戻す(タブ名が変わったままにしない)', () => {
    const doc = { title: '元のタイトル' };
    const boom = vi.fn(() => { throw new Error('印刷に失敗'); });

    expect(() => printWithTitle('別名', doc, boom)).toThrow('印刷に失敗');
    expect(doc.title).toBe('元のタイトル');
  });
});
