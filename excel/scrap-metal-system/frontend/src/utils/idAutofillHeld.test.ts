import { describe, expect, it } from 'vitest';
import type { CounterAutofillHeld } from '../api/counter';
import {
  autofillBirthLabel, autofillDiffs, autofillHeldFor, autofillHeldImageCount, autofillReadAt, autofillThumbIds, autofillVisitLabel,
  nextAutofillHeld, type AutofillHeldState,
} from './idAutofillHeld';

const held = (over: Partial<CounterAutofillHeld> = {}): CounterAutofillHeld => ({
  reason: 'BIRTH_CONFLICT', customerId: 7,
  current: { name: '架空 太郎', address: '東京都架空区1-2', birthDate: '1958-03-02' },
  document: { name: '架空 太郎', address: '東京都架空区 1-2', birthDate: '1991-07-11' },
  documentReadAt: '2026-11-04T09:12:33', candidates: [], moreCandidates: 0, ...over,
});
const state = (over: Partial<AutofillHeldState> = {}): AutofillHeldState => ({ sessionId: 's1', slipId: 1, resetAt: 5, held: held(), folded: false, ...over });
const next = (over = {}) => ({ sessionId: 's1', slipId: 1, resetAt: 5, held: null, transcribed: false, ...over });

describe('nextAutofillHeld', () => {
  it('🔴 同じ受付で空が返っても未決のカードを消さない（B 路の 2 回目の attach）', () => {
    const prev = state();
    expect(nextAutofillHeld(prev, next())).toBe(prev);
    expect(nextAutofillHeld(prev, next({ held: undefined }))).toBe(prev);
  });
  it('同じ受付・同じ理由で返り直してもたたんだままにする。理由や受付が替われば開く', () => {
    expect(nextAutofillHeld(state({ folded: true }), next({ held: held() }))?.folded).toBe(true);
    expect(nextAutofillHeld(state({ folded: true }), next({ held: held({ reason: 'NAME_MISMATCH' }) }))?.folded).toBe(false);
    expect(nextAutofillHeld(state({ folded: true }), next({ sessionId: 's2', held: held() }))?.folded).toBe(false);
  });
  it('その場で揃えた・別の受付の結果なら古いカードを消す', () => {
    expect(nextAutofillHeld(state(), next({ transcribed: true }))).toBeNull();
    expect(nextAutofillHeld(state(), next({ sessionId: 's2' }))).toBeNull();
    expect(nextAutofillHeld(null, next())).toBeNull();
  });
});

describe('autofillHeldFor', () => {
  const tab = { customerId: 7, counterResetAt: 5, savedSlipId: 1 };
  it('同じ客・同じ受付・同じ伝票なら出す。保存の直後で伝票番号がまだ無くても出す', () => {
    const s = state();
    expect(autofillHeldFor(s, tab)).toBe(s);
    expect(autofillHeldFor(s, { ...tab, savedSlipId: null })).toBe(s);
  });
  it('🔴 続き伝票: 2 枚目の結果が来ても出たまま（束のどの枚でも同じ受付・押す先も束の中）。束の外の伝票へ移ったら出さない', () => {
    const first = nextAutofillHeld(null, next({ slipId: 101, held: held() }));
    const second = nextAutofillHeld(first, next({ slipId: 102, held: held() }));
    const group = { customerId: 7, counterResetAt: 5, savedSlipId: 101,
      continuationSlips: [{ slipId: 102, slipNo: 9002, seq: 2 }, { slipId: 103, slipNo: 9003, seq: 3 }] };
    expect(autofillHeldFor(second, group)).toBe(second);
    expect(autofillHeldFor(second, { ...group, savedSlipId: 200, continuationSlips: [] })).toBeNull();
  });

  it('客が替わった・受付を放した・別の伝票へ移ったら出さない', () => {
    expect(autofillHeldFor(state(), { ...tab, customerId: 8 })).toBeNull();
    expect(autofillHeldFor(state(), { ...tab, counterResetAt: 6 })).toBeNull();
    expect(autofillHeldFor(state(), { ...tab, savedSlipId: 2 })).toBeNull();
    expect(autofillHeldFor(null, tab)).toBeNull();
  });
});

describe('autofillDiffs', () => {
  it('生年月日は両方あって違うときだけ・住所は空白を無視して比べる', () => {
    expect(autofillDiffs(held())).toEqual({ name: false, birth: true, address: false });
    expect(autofillDiffs(held({ current: { name: 'x', address: null, birthDate: null } }))).toEqual({ name: false, birth: false, address: false });
    expect(autofillDiffs(held({ document: { name: 'x', address: '別の住所', birthDate: '1958-03-02' } }))).toEqual({ name: false, birth: false, address: true });
  });
  it('氏名は後端の判定に従う（前方一致を違うと言わない）', () => {
    expect(autofillDiffs(held({ reason: 'NAME_MISMATCH' })).name).toBe(true);
    expect(autofillDiffs(held({ current: { name: '架空', address: null, birthDate: null } })).name).toBe(false);
  });
});

describe('候補の数え方', () => {
  const candidates = [
    { customerId: 7, name: '架空', plateNo: '1', lastVisit: null, birthDate: null, hasIdImage: false },
    { customerId: 8, name: '架空 次郎', plateNo: '1', lastVisit: null, birthDate: null, hasIdImage: true },
    { customerId: 9, name: '架空 三郎', plateNo: '1', lastVisit: null, birthDate: null, hasIdImage: true },
  ];
  it('🔴 写しの無い今の客は件数に入れず、小図も聞かない（大王 11-04 第 1 条）', () => {
    const h = held({ reason: 'SAME_PLATE_SURNAME', candidates, moreCandidates: 2 });
    expect(autofillHeldImageCount(h)).toBe(4);
    expect(autofillThumbIds(h)).toEqual([8, 9]);
  });
  it('①②のカードは小図を聞かない', () => {
    expect(autofillThumbIds(held({ candidates }))).toEqual([]);
  });
});

describe('表示の形', () => {
  it('日付', () => {
    expect(autofillBirthLabel('1958-03-02')).toBe('1958/03/02');
    expect(autofillBirthLabel(null)).toBe('—');
    expect(autofillVisitLabel('2026-09-20')).toBe('09/20');
    expect(autofillVisitLabel(null)).toBe('—');
  });
  it('読み取り時刻の「今日」は東京の日付で見る（UTC では前日の朝 0 時台）', () => {
    const now = new Date('2026-11-03T15:30:00Z');   // 東京は 11-04 00:30
    expect(autofillReadAt('2026-11-04T00:12:33.5', now)).toEqual({ today: true, date: '11/04', time: '00:12' });
    expect(autofillReadAt('2026-11-03T23:50:00', now)).toEqual({ today: false, date: '11/03', time: '23:50' });
    expect(autofillReadAt(null, now)).toBeNull();
    expect(autofillReadAt('壊れた値', now)).toBeNull();
  });
});
