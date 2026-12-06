import { describe, expect, it } from 'vitest';
import type { CustomerContact, CustomerContactManage } from '../types';
import {
  clearedFields, defaultKeeper, deleteState, dirtyFields, draftOf, driverSections, duplicateGroups, filterCounts,
  matchesDriver, mergePicks, mergePlan, missingFields, sameValue, visitLabel,
} from './driverManage';

const c = (id: number, name: string, over: Partial<CustomerContact> = {}, manage: CustomerContactManage = {}): CustomerContact => ({
  id, customerId: 9, name, primary: false, createdAt: '', updatedAt: '', furigana: 'ヤマダ', birthDate: '1985-04-12', phone: '080',
  ...over, manage: { slipCount: 0, idDocumentCount: 1, deletable: false, duplicateOf: [], ...manage },
});

describe('ドライバーの窓（V12）の判断', () => {
  it('足りない資料は 写し・ふりがな・生年月日・電話 の順', () => {
    expect(missingFields(c(1, 'A', { furigana: ' ', birthDate: null, phone: null }, { idDocumentCount: 0 })))
      .toEqual(['idDocument', 'furigana', 'birthDate', 'phone']);
    expect(missingFields(c(2, 'B'))).toEqual([]);
  });

  it('重複の組は duplicateOf をつないで数える（3 人で 1 組・片側にしか書いてなくても同じ組）', () => {
    const rows = [c(1, '山田', {}, { duplicateOf: [2] }), c(2, '山田', {}, { duplicateOf: [1, 3] }), c(3, '山田', {}, { duplicateOf: [2] }),
      c(4, '佐藤', {}, { duplicateOf: [5] }), c(5, '佐藤', {}, { duplicateOf: [4] }), c(6, '鈴木')];
    const groups = duplicateGroups(rows);
    expect(groups.map(g => g.map(r => r.id).sort())).toEqual([[1, 2, 3], [4, 5]]);
  });

  it('件数: 全部は収起を除く・収起は別に数える・資料不足は収起を除く', () => {
    const rows = [c(1, 'A', { phone: null }), c(2, 'B', {}, { hiddenAt: '2026-10-31T10:00:00' }), c(3, 'C'),
      c(4, 'D', { phone: null }, { hiddenAt: '2026-10-31T10:00:00' })];
    expect(filterCounts(rows)).toEqual({ all: 2, duplicateGroups: 0, missing: 1, hidden: 2 });
  });

  it('「全部」は重複の組を上に、残りを「その他」に。収起した人は出さない', () => {
    const rows = [c(1, '高橋', {}, { lastVisitDate: '2026-10-30' }), c(2, '山田', {}, { duplicateOf: [3], lastVisitDate: '2026-09-27' }),
      c(3, '山田', {}, { duplicateOf: [2], lastVisitDate: '2026-10-29' }), c(4, '鈴木', {}, { hiddenAt: 'x' })];
    const sections = driverSections(rows, 'all', '');
    expect(sections.map(s => [s.kind, s.items.map(r => r.id)])).toEqual([['duplicate', [3, 2]], ['other', [1]]]);
    expect(driverSections(rows, 'hidden', '')[0].items.map(r => r.id)).toEqual([4]);
    expect(driverSections(rows, 'duplicate', '')[0].items.map(r => r.id)).toEqual([3, 2]);
  });

  it('重複が無ければ見出しなしの 1 列', () => {
    expect(driverSections([c(1, 'A')], 'all', '').map(s => s.kind)).toEqual(['plain']);
  });

  it('探す: ひらがなでカタカナのふりがなに当たる・電話は数字だけで当たる', () => {
    const r = c(1, '山田 太郎', { furigana: 'ヤマダ タロウ', phone: '080-1234-5678' });
    expect(matchesDriver(r, 'やまだ')).toBe(true);
    expect(matchesDriver(r, '12345')).toBe(true);
    expect(matchesDriver(r, 'さとう')).toBe(false);
  });

  it('🔴 削除は痕跡の無い人だけ。伝票・写しがある人は理由つきで灰色', () => {
    expect(deleteState(c(1, 'A', {}, { deletable: true, idDocumentCount: 0 }))).toEqual({ enabled: true, reason: null });
    expect(deleteState(c(2, 'B', {}, { slipCount: 3, idDocumentCount: 1 })).reason).toBe('slipsAndDocs');
    expect(deleteState(c(3, 'C', {}, { slipCount: 3, idDocumentCount: 0 })).reason).toBe('slips');
    expect(deleteState(c(4, 'D', {}, { slipCount: 0, idDocumentCount: 2 })).reason).toBe('docs');
    expect(deleteState(c(5, 'E', {}, { slipCount: 0, idDocumentCount: 0 })).reason).toBe('history');
    const old: CustomerContact = { id: 6, customerId: 9, name: 'F', primary: false, createdAt: '', updatedAt: '' };
    expect(deleteState(old)).toEqual({ enabled: false, reason: 'history' });
  });

  it('🔴 同じ値の口径は後端と同じ: 全角空白・半角の違いは同じ、字が違えば違う', () => {
    expect(sameValue('合成 一郎', '合成　一郎')).toBe(true);
    expect(sameValue('０８０', '080')).toBe(true);
    expect(sameValue('高田', '髙田')).toBe(false);
  });

  it('残す方の既定は伝票の多い方 → 最近来た方 → id の小さい方', () => {
    expect(defaultKeeper(c(1, 'A', {}, { slipCount: 0 }), c(2, 'A', {}, { slipCount: 7 })).id).toBe(2);
    expect(defaultKeeper(c(1, 'A', {}, { lastVisitDate: '2026-09-27' }), c(2, 'A', {}, { lastVisitDate: '2026-10-29' })).id).toBe(2);
    expect(defaultKeeper(c(5, 'A'), c(3, 'A')).id).toBe(3);
  });

  it('🔴 合併の欄: 同じ・片方だけ・両方違う を後端 choose() と同じ順で分ける', () => {
    const keep = c(1, '山田 太郎', { furigana: null, birthDate: '1985-04-12', phone: '080-0000-0001' });
    const gone = c(2, '山田　太郎', { furigana: 'やまだ たろう', birthDate: null, phone: '080-0000-9999' });
    const plan = mergePlan(keep, gone);
    expect(plan.map(p => [p.field, p.kind])).toEqual([['name', 'same'], ['furigana', 'fromSource'], ['birthDate', 'keep'], ['phone', 'choose']]);
    expect(mergePicks(plan, {})).toEqual({ phone: 'TARGET' });
    expect(mergePicks(plan, { phone: 'SOURCE', name: 'SOURCE' })).toEqual({ phone: 'SOURCE' });
    expect(mergePlan(c(1, 'A', { phone: null }), c(2, 'A', { phone: '' })).find(p => p.field === 'phone')?.kind).toBe('empty');
  });

  it('未保存の欄: 前後の空白だけは変更にしない・主担当の切替は変更', () => {
    const before = draftOf(c(1, '山田', { phone: '080' }));
    expect(dirtyFields(before, { ...before, phone: ' 080 ' })).toEqual([]);
    expect(dirtyFields(before, { ...before, furigana: 'やまだ', primary: true })).toEqual(['furigana', 'primary']);
  });

  it('日付は今年なら MM/DD、他の年は年つき、無ければ空', () => {
    const today = new Date(2026, 9, 31);
    expect(visitLabel('2026-10-29', today)).toBe('10/29');
    expect(visitLabel('2025-12-01', today)).toBe('2025/12/01');
    expect(visitLabel(null, today)).toBe('');
  });
  it('clearedFields: 値のあった欄を空にしたときだけ名指しする', () => {
    const before = draftOf(c(1, '山田'));
    expect(clearedFields(before, { ...before, furigana: '  ', birthDate: '' })).toEqual(['furigana', 'birthDate']);
    expect(clearedFields(before, { ...before, phone: '' })).toEqual([]);
    const empty = draftOf(c(2, '佐藤', { furigana: null, birthDate: null }));
    expect(clearedFields(empty, empty)).toEqual([]);
  });
});
