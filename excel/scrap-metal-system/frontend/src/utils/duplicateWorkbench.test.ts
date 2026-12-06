import { describe, it, expect } from 'vitest';
import type { DuplicateGroup, DuplicateMember, DuplicateGroupResult } from '../api/duplicateCustomers';
import {
  MAX_GROUPS_PER_BATCH,
  buildApprovals,
  canRecheck,
  canSelectFromList,
  changeTarget,
  compareRows,
  countOutcomes,
  expectedName,
  groupReasonParts,
  readOnlyReasonKey,
  pruneSelection,
  selectHighConfidence,
  sortResults,
  summarizeSelection,
  togglePick,
  toggleGroup,
  type SelectionMap,
} from './duplicateWorkbench';

function member(id: number, over: Partial<DuplicateMember> = {}): DuplicateMember {
  return {
    id, name: `客${id}`, nameKana: null, plateNo: '1234', plateRegion: null, plateClass: null, plateKana: null,
    phone: null, address: null, invoiceRegistration: null, customerKind: 'INDIVIDUAL', birthDate: null,
    liveSlips: 1, lastTransactionDate: null, idDocuments: 0, contacts: 0, createdAt: null,
    defaultPaymentMethod: 'CASH', closingDay: null, paymentDay: null, prepaidBalance: 0, openPayables: 0, ...over,
  };
}
function group(key: string, members: DuplicateMember[], over: Partial<DuplicateGroup> = {}): DuplicateGroup {
  return {
    groupKey: key, kind: 'SAME_INVOICE', confidence: 'HIGH', reason: '', defaultTargetId: Math.min(...members.map((m) => m.id)),
    members, documentsStayingBehind: 0, ...over,
  };
}

describe('勾選', () => {
  const high = group('h', [member(1), member(2)]);
  const manual = group('m', [member(3), member(4)], { confidence: 'MANUAL' });

  it('一覧の勾選枠は確度：高だけ。要確認は組を開いてから toggleGroup で選ぶ', () => {
    expect(canSelectFromList(high)).toBe(true);
    expect(canSelectFromList(manual)).toBe(false);
    expect(Object.keys(toggleGroup({}, manual).selection)).toEqual(['m']);
  });

  it('確度の高い組をすべて選ぶ: 要確認は入らず、上限 50 で打ち切って capped を立てる', () => {
    const many = Array.from({ length: 60 }, (_, i) => group(`g${i}`, [member(i * 2 + 1), member(i * 2 + 2)]));
    const r = selectHighConfidence([...many, manual], {});
    expect(Object.keys(r.selection)).toHaveLength(MAX_GROUPS_PER_BATCH);
    expect(r.capped).toBe(true);
    expect(r.selection['m']).toBeUndefined();
    const trial = selectHighConfidence(many, {}, 10);
    expect(Object.keys(trial.selection)).toHaveLength(10);
  });

  it('上限に達していれば手で足せない（ok=false）。外すのは常にできる', () => {
    const many = Array.from({ length: 50 }, (_, i) => group(`g${i}`, [member(i * 2 + 1), member(i * 2 + 2)]));
    const full = selectHighConfidence(many, {}).selection;
    expect(toggleGroup(full, high).ok).toBe(false);
    expect(toggleGroup(full, many[0]).ok).toBe(true);
  });

  it('残す档案を換えると、その組の勾選した「使う」は全部消える・成員でない番号は無視', () => {
    const g = group('x', [member(1, { phone: 'a' }), member(2, { phone: 'b' })]);
    let sel: SelectionMap = toggleGroup({}, g).selection;
    sel = togglePick(sel, g, 'phone', 2);
    expect(sel['x'].picks).toEqual({ phone: 2 });
    sel = changeTarget(sel, g, 2);
    expect(sel['x']).toEqual({ targetId: 2, picks: {} });
    expect(changeTarget(sel, g, 99)).toBe(sel);
  });

  it('同じ項目は 1 つの統合元だけ選べる・同じものをもう一度押すと外れる・残す側は選べない', () => {
    const g = group('x', [member(1, { phone: 'a' }), member(2, { phone: 'b' }), member(3, { phone: 'c' })]);
    let sel = toggleGroup({}, g).selection;
    sel = togglePick(sel, g, 'phone', 2);
    sel = togglePick(sel, g, 'phone', 3);
    expect(sel['x'].picks).toEqual({ phone: 3 });
    sel = togglePick(sel, g, 'phone', 3);
    expect(sel['x'].picks).toEqual({});
    expect(togglePick(sel, g, 'phone', 1)).toBe(sel);
  });

  it('数え直しで消えた組の選択は捨てる・承認は groupKey/target/picks をそのまま送る', () => {
    const g = group('x', [member(1), member(2)]);
    const sel: SelectionMap = { x: { targetId: 2, picks: { phone: 1 } }, gone: { targetId: 1, picks: {} } };
    expect(Object.keys(pruneSelection(sel, [g]))).toEqual(['x']);
    expect(buildApprovals([g], sel)).toEqual([{ groupKey: 'x', targetId: 2, picks: { phone: 1 } }]);
  });
});

describe('比較表', () => {
  it('残す側が空・統合元に値 → fill／両方に値で違う → conflict／全員同じ → same', () => {
    const g = group('x', [
      member(1, { phone: '090', address: null, birthDate: '1980-01-01' }),
      member(2, { phone: '080', address: '東京', birthDate: '1980-01-01' }),
    ]);
    const rows = Object.fromEntries(compareRows(g, 1).map((r) => [r.field, r]));
    expect(rows.phone.kind).toBe('conflict');
    expect(rows.phone.pickable).toEqual([2]);
    expect(rows.address.kind).toBe('fill');
    expect(rows.birthDate.kind).toBe('same');
    expect(rows.invoiceRegistration.kind).toBe('same');
    // 残す側を換えると fill と conflict の向きが変わる
    const swapped = Object.fromEntries(compareRows(g, 2).map((r) => [r.field, r]));
    expect(swapped.address.kind).toBe('same');
    expect(swapped.phone.pickable).toEqual([1]);
  });

  it('残す側が空で統合元の値が複数あるときは conflict（既定は番号の小さい方＝後端と同じ）', () => {
    const g = group('x', [member(1), member(2, { phone: 'b' }), member(3, { phone: 'c' })]);
    const phone = compareRows(g, 1).find((r) => r.field === 'phone')!;
    expect(phone.kind).toBe('conflict');
    expect(phone.pickable).toEqual([2, 3]);
    expect(phone.defaultSourceId).toBe(2);
  });

  it('G1 の名前・フリガナ・車牌詳細は勾選させない（fixed）', () => {
    const g = group('g1', [member(1, { name: '山田' }), member(2, { name: '山田 太郎', nameKana: 'ヤマダ タロウ', plateRegion: '品川', plateClass: '300', plateKana: 'さ' })], { kind: 'PLATE_SURNAME' });
    const rows = Object.fromEntries(compareRows(g, 1).map((r) => [r.field, r]));
    expect(rows.name.kind).toBe('fixed');
    expect(rows.name.pickable).toEqual([]);
    expect(rows.plateDetail.kind).toBe('fixed');
    expect(rows.plateDetail.values[2]).toBe('品川 300 さ');
    expect(compareRows(g, 1).find((r) => r.field === 'phone')!.kind).toBe('same');
  });

  it('成員でない targetId なら空', () => {
    expect(compareRows(group('x', [member(1), member(2)]), 9)).toEqual([]);
  });
});

describe('確認框の内訳・結果', () => {
  it('内訳: 組数・種類別・要確認・付け替える伝票・統合元に残る証明書・補う項目・「使う」項目', () => {
    const g1 = group('a', [member(1, { liveSlips: 23 }), member(2, { liveSlips: 2, address: '東京' })], { documentsStayingBehind: 1 });
    const g2 = group('b', [member(3, { phone: 'x' }), member(4, { phone: 'y', liveSlips: 5 })], { confidence: 'MANUAL', kind: 'SAME_DOCUMENT' });
    const sel: SelectionMap = { a: { targetId: 1, picks: {} }, b: { targetId: 3, picks: { phone: 4 } } };
    const s = summarizeSelection([g1, g2], sel);
    expect(s).toMatchObject({ groups: 2, manualGroups: 1, slipsToMove: 7, documentsStaying: 1, documentGroupsStaying: 1, fillCount: 1, pickCount: 1 });
    expect(s.byKind).toEqual({ PLATE_SURNAME: 0, SAME_DOCUMENT: 1, SAME_INVOICE: 1, SAME_NAME_PLATE: 0 });
  });

  it('結果は 要確認 → 失敗 → 見送り → 成功 の順・もう一度確認するは見送りと失敗だけ', () => {
    const r = (key: string, outcome: DuplicateGroupResult['outcome']): DuplicateGroupResult => ({
      groupKey: key, kind: 'SAME_INVOICE', targetId: 1, sourceIds: [2], merged: outcome === 'MERGED', note: '', readback: null, outcome,
    });
    const results = [r('a', 'MERGED'), r('b', 'FAILED'), r('c', 'NEEDS_REVIEW'), r('d', 'SKIPPED')];
    expect(sortResults(results).map((x) => x.groupKey)).toEqual(['c', 'b', 'd', 'a']);
    expect(countOutcomes(results)).toEqual({ MERGED: 1, NEEDS_REVIEW: 1, SKIPPED: 1, FAILED: 1 });
    expect(canRecheck('SKIPPED')).toBe(true);
    expect(canRecheck('FAILED')).toBe(true);
    expect(canRecheck('MERGED')).toBe(false);
    expect(canRecheck('NEEDS_REVIEW')).toBe(false);
  });
});

describe('理由の表示・予定の名前', () => {
  it('理由は種類と確度から画面の言語で組み立てる。要確認は理由の旗（法人混在・生年月日・名前違い・多数）を並べる', () => {
    expect(groupReasonParts(group('a', [member(1), member(2)], { kind: 'PLATE_SURNAME' }))).toEqual([{ key: 'dupWb.reason.g1', params: { plate: '1234' } }]);
    expect(groupReasonParts(group('b', [member(1), member(2)], { kind: 'SAME_DOCUMENT' })).map((p) => p.key)).toEqual(['dupWb.reason.g2.high']);
    const manual = groupReasonParts(group('c', [member(1, { name: 'B工業' }), member(2, { name: 'B工業所', customerKind: 'CORPORATE', birthDate: '1980-01-01' }), member(3, { birthDate: '1990-01-01' })], { confidence: 'MANUAL' }));
    expect(manual.map((p) => p.key)).toEqual(['dupWb.reason.g3', 'dupWb.reason.mixedKind', 'dupWb.reason.birthDiffers', 'dupWb.reason.namesDiffer']);
    const generic = groupReasonParts(group('d', [member(1, { name: 'X' }), member(2, { name: 'X' })], { confidence: 'MANUAL' }));
    expect(generic.map((p) => p.key)).toEqual(['dupWb.reason.g3', 'dupWb.reason.manualGeneric']);
  });

  it('読み取り専用の理由は後端の文を種類で分ける（知らない文は other）', () => {
    expect(readOnlyReasonKey('同じ車号・同じ姓に別々の全名が 2 つある（家族かもしれない）')).toBe('dupWb.ro.family');
    expect(readOnlyReasonKey('生年月日が矛盾する')).toBe('dupWb.ro.birthDiffers');
    expect(readOnlyReasonKey('日本語を含まない名前（会社名・屋号の可能性）')).toBe('dupWb.ro.nonJapanese');
    expect(readOnlyReasonKey('同じ全名の档案が 2 件ある（先に統合が必要）')).toBe('dupWb.ro.sameFull');
    expect(readOnlyReasonKey('???')).toBe('dupWb.ro.other');
  });

  it('予定の名前: 勾選した名前＞G1 のフルネーム＞残す側の名前', () => {
    const g1 = group('a', [member(1, { name: '山田' }), member(2, { name: '山田 太郎' })], { kind: 'PLATE_SURNAME' });
    expect(expectedName(g1, { targetId: 1, picks: {} })).toBe('山田 太郎');
    const g3 = group('b', [member(1, { name: 'A社' }), member(2, { name: 'B社' })]);
    expect(expectedName(g3, { targetId: 1, picks: {} })).toBe('A社');
    // G4: 統一名（サーバが決める）。勾選した名前があればそれが優先
    const g4 = group('g4', [member(1, { name: '斎藤悠平' }), member(2, { name: '斎藤 悠平' })], { kind: 'SAME_NAME_PLATE', unifiedName: '齋藤 悠平' });
    expect(expectedName(g4, { targetId: 1, picks: {} })).toBe('齋藤 悠平');
    expect(expectedName(g4, { targetId: 1, picks: { name: 2 } })).toBe('斎藤 悠平');
    expect(expectedName(g3, { targetId: 1, picks: { name: 2 } })).toBe('B社');
    expect(expectedName(g3, { targetId: 2, picks: {} })).toBe('B社');
  });
});


describe('G4（同車号＋名前違い）の理由表示', () => {
  it('HIGH は「書き方だけ違う」、MANUAL は「前半」の文を出し、登録番号の文（g3）には落ちない', () => {
    const high = group('h', [member(1, { name: '斎藤悠平', plateNo: '698' }), member(2, { name: '斎藤 悠平', plateNo: '698' })], { kind: 'SAME_NAME_PLATE', confidence: 'HIGH' });
    expect(groupReasonParts(high)).toEqual([{ key: 'dupWb.reason.g4.high', params: { plate: '698' } }]);
    const manual = group('m', [member(1, { name: '田中', plateNo: '8604' }), member(2, { name: '田中聡', plateNo: '8604' })], { kind: 'SAME_NAME_PLATE', confidence: 'MANUAL' });
    const parts = groupReasonParts(manual);
    expect(parts[0]).toEqual({ key: 'dupWb.reason.g4.prefix', params: { plate: '8604' } });
    expect(parts.map((x) => x.key)).not.toContain('dupWb.reason.g3');
    expect(parts.map((x) => x.key)).not.toContain('dupWb.reason.manualGeneric');
  });
});
