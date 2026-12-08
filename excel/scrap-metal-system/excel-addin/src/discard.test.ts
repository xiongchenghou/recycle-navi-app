import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasUnsavedInput } from './discard';
import { emptyLine, inLedger, newDraft } from './model';

/** 統括窗 11-18: 「新しい伝票」で入力中の伝票を黙って捨てない（画面の中で「保存しないで新しい伝票／戻る」） */

const blank = () => newDraft('cid-d');

describe('捨てる前に聞く伝票', () => {
  it('何も打っていない伝票は聞かない', () => {
    expect(hasUnsavedInput(blank(), 0)).toBe(false);
  });

  it('車号だけ・備考だけ・大秤の読みだけでも聞く（前は名前と品目しか見ていなかった）', () => {
    expect(hasUnsavedInput({ ...blank(), plateNo: '500' }, 0)).toBe(true);
    expect(hasUnsavedInput({ ...blank(), remarks: 'メモ' }, 0)).toBe(true);
    expect(hasUnsavedInput(blank(), 1)).toBe(true);
    expect(hasUnsavedInput({ ...blank(), customerName: '甲' }, 0)).toBe(true);
    expect(hasUnsavedInput({ ...blank(), lines: [{ ...emptyLine(), gross: 120 }] }, 0)).toBe(true);
  });

  it('台帳に入った伝票（保存済・正式番号・仮番）は聞かない', () => {
    const d = { ...blank(), plateNo: '500' };
    expect(hasUnsavedInput({ ...d, slipNo: 8001 }, 0)).toBe(false);
    expect(hasUnsavedInput({ ...d, provisionalNo: '仮-ABCDEF-001' }, 0)).toBe(false);
  });

  it('仮番の伝票も台帳に入った扱い（直せない・番号を取り直さない）', () => {
    expect(inLedger(blank())).toBe(false);
    expect(inLedger({ ...blank(), provisionalNo: '仮-ABCDEF-001' })).toBe(true);
    expect(inLedger({ ...blank(), slipNo: 1 })).toBe(true);
  });

  it('画面: 2 回押し（confirmTwice）は残っていない・自前の箱も無い', () => {
    const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
    const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
    expect(ts).not.toMatch(/confirmTwice/);
    // 箱は Web の TabCloseDialog（webTabClose.test.ts）
    expect(html).not.toMatch(/id="dc"/);
  });
});
