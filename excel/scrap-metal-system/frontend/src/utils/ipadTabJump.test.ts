import { describe, expect, it } from 'vitest';
import type { CounterDeviceState } from '../api/counter';
import { ipadStepPhase, resolveF8Target, resolveIpadStatus, syncArrivalCards } from './ipadTabJump';

const READY: CounterDeviceState = { readiness: 'READY' };

describe('ipadStepPhase —— 状態条の「読み取り中／入力中／署名中」', () => {
  it.each([
    ['IDENTITY', 'reading'], ['PROFILE', 'input'], ['DETAILS', 'input'],
    ['SIGNATURE', 'signing'], [null, 'reading'], ['???', 'reading'],
  ] as const)('%s → %s', (step, phase) => {
    expect(ipadStepPhase(step)).toBe(phase);
  });
});

describe('resolveIpadStatus —— 「iPad へ渡す」の隣に何を出すか', () => {
  const tabs = ['t54', 't87'];

  it('空いていれば何も出さない', () => {
    expect(resolveIpadStatus({ state: READY, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'NONE' });
    expect(resolveIpadStatus({ state: null, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'NONE' });
  });

  it('🔵 この PC の別タブが使っていれば、そのタブと段を返す', () => {
    const state = { ...READY, live: { pcTabKey: 't54', plateNo: '54', step: 'SIGNATURE' } };
    expect(resolveIpadStatus({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'OTHER_TAB', tabKey: 't54', plateNo: '54', phase: 'signing' });
  });

  it('このタブ自身なら SELF（跳ぶ先が無い）', () => {
    const state = { ...READY, live: { pcTabKey: 't87', plateNo: '87' } };
    expect(resolveIpadStatus({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'SELF' });
  });

  it('⚪ 手元に無いタブ（別の PC）なら ELSEWHERE —— 釦を出さない形', () => {
    const state = { ...READY, live: { pcTabKey: 'other-pc', plateNo: '12', operatorName: '事務所' } };
    expect(resolveIpadStatus({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'ELSEWHERE', plateNo: '12', operatorName: '事務所' });
  });

  it('🟢 別タブの署名が届いていれば、接客中より先に出す', () => {
    const state: CounterDeviceState = {
      ...READY,
      live: { pcTabKey: 't99', plateNo: '99', step: 'IDENTITY' },
      arrivals: [{ sessionId: 's1', pcTabKey: 't54', plateNo: '54', submittedAt: '2026-09-26T09:00:00' }],
    };
    expect(resolveIpadStatus({ state, openTabIds: [...tabs, 't99'], currentTabId: 't87' }))
      .toEqual({ kind: 'SIGNED', tabKey: 't54', plateNo: '54' });
  });

  it('このタブ自身の署名は状態条に出さない（受付条に「受け取る」が在る）', () => {
    const state: CounterDeviceState = {
      ...READY,
      arrivals: [{ sessionId: 's1', pcTabKey: 't87', plateNo: '87' }],
    };
    expect(resolveIpadStatus({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'NONE' });
  });

  it('別の PC の署名は出さない（跳べない）', () => {
    const state: CounterDeviceState = {
      ...READY,
      arrivals: [{ sessionId: 's1', pcTabKey: 'other-pc', plateNo: '12' }],
    };
    expect(resolveIpadStatus({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ kind: 'NONE' });
  });
});

describe('resolveF8Target —— F8 の行き先', () => {
  const tabs = ['t54', 't87', 't60'];

  it('署名が届いたものが先。新しい順で、受け取るへ焦点を置く', () => {
    const state: CounterDeviceState = {
      ...READY,
      live: { pcTabKey: 't87', plateNo: '87' },
      arrivals: [
        { sessionId: 'old', pcTabKey: 't60', submittedAt: '2026-09-26T09:00:00' },
        { sessionId: 'new', pcTabKey: 't54', submittedAt: '2026-09-26T09:05:00' },
      ],
    };
    expect(resolveF8Target({ state, openTabIds: tabs, currentTabId: null }))
      .toEqual({ tabKey: 't54', focusCollect: true });
  });

  it('無ければ接客中の別タブへ', () => {
    const state = { ...READY, live: { pcTabKey: 't54' } };
    expect(resolveF8Target({ state, openTabIds: tabs, currentTabId: 't87' }))
      .toEqual({ tabKey: 't54', focusCollect: false });
  });

  it('接客中が自分のタブ・別の PC・誰も居ない → 何もしない', () => {
    expect(resolveF8Target({ state: { ...READY, live: { pcTabKey: 't87' } }, openTabIds: tabs, currentTabId: 't87' })).toBeNull();
    expect(resolveF8Target({ state: { ...READY, live: { pcTabKey: 'x' } }, openTabIds: tabs, currentTabId: 't87' })).toBeNull();
    expect(resolveF8Target({ state: READY, openTabIds: tabs, currentTabId: 't87' })).toBeNull();
    expect(resolveF8Target({ state: null, openTabIds: tabs, currentTabId: 't87' })).toBeNull();
  });
});

describe('syncArrivalCards —— 署名到着の札', () => {
  const tabs = [
    { id: 't54', customerName: '成田' },
    { id: 't60', customerName: '  ' },
  ];

  it('新しく届いた署名は 1 件 1 枚。名前は手元のタブから取る', () => {
    const r = syncArrivalCards({
      cards: [], dismissed: new Set(), tabs,
      arrivals: [
        { sessionId: 'a', pcTabKey: 't54', plateNo: '54', submittedAt: '2026-09-26T09:00:00' },
        { sessionId: 'b', pcTabKey: 't60', plateNo: '60', submittedAt: '2026-09-26T09:01:00' },
      ],
    });
    expect(r.added).toBe(2);
    expect(r.cards.map((c) => [c.sessionId, c.customerName])).toEqual([['a', '成田'], ['b', null]]);
  });

  it('既に出ている札は数え直さない（鳴らすのは新着だけ）', () => {
    const first = syncArrivalCards({
      cards: [], dismissed: new Set(), tabs,
      arrivals: [{ sessionId: 'a', pcTabKey: 't54' }],
    });
    const again = syncArrivalCards({
      cards: first.cards, dismissed: new Set(), tabs,
      arrivals: [{ sessionId: 'a', pcTabKey: 't54' }],
    });
    expect(again.added).toBe(0);
    expect(again.cards).toHaveLength(1);
  });

  it('受け取られた（未受取から消えた）札は下ろす', () => {
    const first = syncArrivalCards({
      cards: [], dismissed: new Set(), tabs,
      arrivals: [{ sessionId: 'a', pcTabKey: 't54' }],
    });
    expect(syncArrivalCards({ cards: first.cards, dismissed: new Set(), tabs, arrivals: [] }).cards)
      .toEqual([]);
  });

  it('「あとで」で下ろした札は同じ署名では二度と出さない', () => {
    const r = syncArrivalCards({
      cards: [], dismissed: new Set(['a']), tabs,
      arrivals: [{ sessionId: 'a', pcTabKey: 't54' }],
    });
    expect(r).toEqual({ cards: [], added: 0 });
  });

  it('手元に無いタブの署名は札にしない', () => {
    const r = syncArrivalCards({
      cards: [], dismissed: new Set(), tabs,
      arrivals: [{ sessionId: 'x', pcTabKey: 'other-pc' }],
    });
    expect(r).toEqual({ cards: [], added: 0 });
  });
});
