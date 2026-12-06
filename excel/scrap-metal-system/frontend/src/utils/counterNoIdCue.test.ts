import { describe, expect, it } from 'vitest';
import type { CounterIdExitRequest } from '../api/counter';
import {
  noIdCueChoices, noIdCueEffect, noIdCuePendingFresh, noIdF8Target, syncNoIdCueCards,
  NO_ID_CUE_PENDING_TTL_MS, type NoIdCueCard,
} from './counterNoIdCue';

/** 「証明書がないお客様です」の札（大王 2026-10-17 草稿 v2）の判断 */
const tabs = [{ id: 't1', customerName: '小林 一郎' }, { id: 't2', customerName: '' }];
const req = (sessionId: string, pcTabKey: string | null, extra: Partial<CounterIdExitRequest> = {}): CounterIdExitRequest =>
  ({ sessionId, pcTabKey, plateNo: '1234', requestedAt: '2026-10-17T10:42:00', recommended: 'CUSTOMER_INPUT', storedCopy: false, ...extra });

describe('syncNoIdCueCards', () => {
  it('手元に開いているタブの受付だけ札にする。名前は手元のタブから', () => {
    const { cards, added } = syncNoIdCueCards({
      cards: [], dismissed: new Set(), tabs,
      requests: [req('s1', 't1'), req('s2', 't9'), req('s3', null), req('s4', 't2')],
    });
    expect(added).toBe(2);
    expect(cards.map((c) => [c.sessionId, c.customerName])).toEqual([['s1', '小林 一郎'], ['s4', null]]);
  });

  it('後端が出さなくなった受付（道を選んだ・読めた・署名した）は下ろす', () => {
    const first = syncNoIdCueCards({ cards: [], dismissed: new Set(), tabs, requests: [req('s1', 't1'), req('s4', 't2')] });
    const next = syncNoIdCueCards({ cards: first.cards, dismissed: new Set(), tabs, requests: [req('s4', 't2')] });
    expect(next.cards.map((c) => c.sessionId)).toEqual(['s4']);
    expect(next.added).toBe(0);
  });

  it('「あとで」で下ろしたものは同じ知らせで戻ってこない', () => {
    const { cards, added } = syncNoIdCueCards({ cards: [], dismissed: new Set(['s1']), tabs, requests: [req('s1', 't1')] });
    expect(cards).toEqual([]);
    expect(added).toBe(0);
  });

  it('残す札のおすすめと写しの有無は最新の答えに合わせる（新着として数えない）', () => {
    const first = syncNoIdCueCards({ cards: [], dismissed: new Set(), tabs, requests: [req('s1', 't1')] });
    const next = syncNoIdCueCards({
      cards: first.cards, dismissed: new Set(), tabs,
      requests: [req('s1', 't1', { recommended: 'STORED_COPY', storedCopy: true })],
    });
    expect(next.added).toBe(0);
    expect(next.cards[0]).toMatchObject({ recommended: 'STORED_COPY', storedCopy: true });
  });

  it('知らない値のおすすめは印を付けない', () => {
    const { cards } = syncNoIdCueCards({ cards: [], dismissed: new Set(), tabs, requests: [req('s1', 't1', { recommended: 'SCANNER' })] });
    expect(cards[0].recommended).toBeNull();
  });
});

describe('noIdCueChoices', () => {
  it('老客で写しが使える: 写し → 客が書く → 代わりに打つ → 読み直す、写しにおすすめ', () => {
    const list = noIdCueChoices({ recommended: 'STORED_COPY', storedCopy: true });
    expect(list.map((c) => c.action)).toEqual(['STORED_COPY', 'CUSTOMER_INPUT', 'OPERATOR_INPUT', 'RETRY']);
    expect(list.filter((c) => c.recommended).map((c) => c.action)).toEqual(['STORED_COPY']);
  });

  it('写しが無ければ「前回の写しを使う」を出さない（PC で読むも無い）', () => {
    const list = noIdCueChoices({ recommended: 'OPERATOR_INPUT', storedCopy: false });
    expect(list.map((c) => c.action)).toEqual(['CUSTOMER_INPUT', 'OPERATOR_INPUT', 'RETRY']);
    expect(list.filter((c) => c.recommended).map((c) => c.action)).toEqual(['OPERATOR_INPUT']);
  });

  it('写しが出ていないのに写しを勧める答えが来ても、どれにも印を付けない', () => {
    const list = noIdCueChoices({ recommended: 'STORED_COPY', storedCopy: false });
    expect(list.some((c) => c.recommended)).toBe(false);
  });
});

describe('noIdF8Target', () => {
  const card = (sessionId: string, tabKey: string): NoIdCueCard =>
    ({ sessionId, tabKey, plateNo: null, customerName: null, requestedAt: null, recommended: null, storedCopy: false });

  it('いま居るタブの札は飛ばし、次の札のタブへ', () => {
    expect(noIdF8Target({ cards: [card('s1', 't1'), card('s2', 't2')], openTabIds: ['t1', 't2'], currentTabId: 't1' })).toBe('t2');
  });

  it('跳ぶ先が無ければ null', () => {
    expect(noIdF8Target({ cards: [card('s1', 't1')], openTabIds: ['t1'], currentTabId: 't1' })).toBeNull();
    expect(noIdF8Target({ cards: [card('s1', 't9')], openTabIds: ['t1'], currentTabId: null })).toBeNull();
  });
});

describe('noIdCueEffect', () => {
  it('今までの 2 本の道と旧写しの帯だけ。新しい道は作らない', () => {
    expect(noIdCueEffect('CUSTOMER_INPUT')).toEqual({ route: 'CUSTOMER_INPUT', openOperatorInput: false, storedCopy: false });
    expect(noIdCueEffect('OPERATOR_INPUT')).toEqual({ route: 'OPERATOR_INPUT', openOperatorInput: true, storedCopy: false });
    expect(noIdCueEffect('STORED_COPY')).toEqual({ route: null, openOperatorInput: false, storedCopy: true });
    expect(noIdCueEffect('RETRY')).toEqual({ route: null, openOperatorInput: false, storedCopy: false });
  });
});

describe('noIdCuePendingFresh', () => {
  it('30 秒を過ぎた頼みは捨てる', () => {
    expect(noIdCuePendingFresh(1000, 1000 + NO_ID_CUE_PENDING_TTL_MS)).toBe(true);
    expect(noIdCuePendingFresh(1000, 1001 + NO_ID_CUE_PENDING_TTL_MS)).toBe(false);
  });
});
