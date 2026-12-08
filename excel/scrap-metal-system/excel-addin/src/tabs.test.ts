import { describe, expect, it } from 'vitest';
import { emptyLine, newDraft } from './model';
import { MAX_TABS, TAB_FULL, afterNew, keepable, otherTabWithPlate, restorable, restoredNote, slipHeader, tabLabel, tabStatus, type Kept } from './tabs';

/** 統括窗 11-18 C（大王全按推荐）: 未保存の伝票を標签で並べる・本機だけに残す・最多 5 枚 */

const d = (over: Partial<ReturnType<typeof newDraft>> = {}) => ({ ...newDraft(`c-${Math.random()}`), ...over });

describe('窓の頭の伝票番号（11-18 実機: 直している間も「新規伝票」と出た）', () => {
  it('🔴 直し中は「No.○○ を直し中」', () => {
    expect(slipHeader(d({ edit: { slipNo: 38853, baseVersion: 2, date: '2026-11-18' } }))).toBe('No.38853 を直し中');
  });
  it('保存済・仮番はその番号、何もなければ新規伝票', () => {
    expect(slipHeader(d({ slipNo: 38853, edit: { slipNo: 38853, baseVersion: 2, date: '2026-11-18' } }))).toBe('No.38853');
    expect(slipHeader(d({ provisionalNo: '仮-AB-01' }))).toBe('仮-AB-01');
    expect(slipHeader(d())).toBe('新規伝票');
  });
});

describe('標签の名前と状態（Web の getTabLabel と同じ順）', () => {
  it('車号＋名前 → 名前 → 車号 → 新規伝票', () => {
    expect(tabLabel(d({ plateNo: '500', customerName: '甲' }))).toBe('500 甲');
    expect(tabLabel(d({ customerName: '甲' }))).toBe('甲');
    expect(tabLabel(d({ plateNo: '500' }))).toBe('車号 500');
    expect(tabLabel(d())).toBe('新規伝票');
  });
  it('入力中／保存済／未同期（台帳だけ）', () => {
    expect(tabStatus(d())).toBe('入力中');
    expect(tabStatus(d({ slipNo: 1, saved: { id: 1, version: 0, totalAmount: 0, taxAmount: 0, totalNetWeight: 0, mismatch: [], sheets: [] } }))).toBe('保存済');
    expect(tabStatus(d({ provisionalNo: '仮-A-001' }))).toBe('未同期');
    expect(tabStatus(d({ slipNo: 9 }))).toBe('未同期');
  });
});

describe('「新しい伝票」を押したとき', () => {
  it('打ちかけ→標签に残して新しく開く・空→そのまま・台帳に入った→閉じて新しく', () => {
    expect(afterNew([d({ plateNo: '1' })], 0)).toBe('add');
    expect(afterNew([d()], 0)).toBe('stay');
    expect(afterNew([d({ slipNo: 3 })], 0)).toBe('replace');
  });
  it(`${MAX_TABS} 枚あって全部打ちかけなら開かない（先に保存か閉じる）`, () => {
    const full = Array.from({ length: MAX_TABS }, (_, i) => d({ plateNo: String(i) }));
    expect(afterNew(full, 0)).toBe('full');
    expect(TAB_FULL).toContain(String(MAX_TABS));
    // 今の標签が台帳入りなら入れ替えで開ける
    expect(afterNew([...full.slice(1), d({ slipNo: 3 })], MAX_TABS - 1)).toBe('replace');
  });
});

describe('本機に残すもの（今どの画面かは残さない）', () => {
  it('打ちかけで台帳に入っていない伝票だけ・読み値の印は持たない', () => {
    const a = d({ plateNo: '1', lines: [{ ...emptyLine(), gross: 120 }] });
    const kept = keepable([a, d(), d({ slipNo: 5, plateNo: '2' }), d({ provisionalNo: '仮-A-001', plateNo: '3' })], '2026-11-18');
    expect(kept.map((k) => k.draft.clientId)).toEqual([a.clientId]);
    expect(kept[0]).toEqual({ draft: a, day: '2026-11-18' });
    expect(Object.keys(kept[0]).sort()).toEqual(['day', 'draft']);
  });
});

describe('開き直したときに戻すもの', () => {
  const day = '2026-11-18';
  it('台帳に clientId がある伝票は戻さない（保存の返事の前に閉じた・断網で台帳に入った）', () => {
    const a = d({ plateNo: '1' }), b = d({ plateNo: '2' });
    const kept: Kept[] = [{ draft: a, day }, { draft: b, day }];
    expect(restorable(kept, new Set([a.clientId])).map((k) => k.draft.clientId)).toEqual([b.clientId]);
  });
  it('台帳入りの印が付いた伝票・空の伝票・壊れた値は戻さない', () => {
    const kept = [{ draft: d({ slipNo: 4, plateNo: '1' }), day }, { draft: d(), day }, { draft: null, day }, { foo: 1 }] as unknown as Kept[];
    expect(restorable(kept, new Set())).toEqual([]);
    expect(restorable('x' as unknown as Kept[], new Set())).toEqual([]);
  });
  it(`戻すのは ${MAX_TABS} 枚まで（閉じた時に開いていた標签は全部戻す。11-18 実機: 5 枚目の「作廃からコピー」が黙って消えた）`, () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ draft: d({ plateNo: String(i) }), day }));
    expect(restorable(many, new Set())).toHaveLength(MAX_TABS);
    expect(restorable(many.slice(0, MAX_TABS), new Set()).map((k) => k.draft.plateNo)).toEqual(['0', '1', '2', '3', '4']);
  });
  it('日付が変わってから開いた: 保存すると今日の日付で入ると言う・同じ日なら何も言わない', () => {
    expect(restoredNote('2026-11-17', '2026-11-18')).toBe('11/17 に打ちかけた伝票です。保存すると今日（11/18）の日付で入ります');
    expect(restoredNote(day, day)).toBe('');
  });
});

describe('同じ車号が別の標签で打ちかけ', () => {
  it('空白と全角を寄せて比べる・自分と空は数えない', () => {
    const tabs = [d({ plateNo: '５００' }), d({ plateNo: ' 500 ' }), d()];
    expect(otherTabWithPlate(tabs, 1)).toBe(0);
    expect(otherTabWithPlate(tabs, 2)).toBe(-1);
    expect(otherTabWithPlate([d({ plateNo: '500' })], 0)).toBe(-1);
  });
});

describe('この伝票を直す（直し中の標签）', () => {
  const editing = () => ({ ...newDraft('cid-e'), customerName: '架空工業', lines: [{ ...emptyLine(), productName: '雑線', gross: 10, unitPrice: 300 }], edit: { slipNo: 39271, baseVersion: 4, date: '2026-11-17' } });
  it('札は「直し中」', () => {
    expect(tabStatus(editing())).toBe('直し中');
  });
  it('窓を閉じても戻す（clientId は台帳にあるが、直しはまだ台帳に入っていない）', () => {
    expect(restorable([{ draft: editing(), day: '2026-11-18' }], new Set(['cid-e']))).toHaveLength(1);
  });
});
