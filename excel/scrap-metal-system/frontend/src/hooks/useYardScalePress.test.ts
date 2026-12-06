// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { yardArrivalApi } from '../api/yardArrivals';
import { emitYardScalePress } from '../utils/yardScale';
import { useYardArrivalStore } from './useYardArrivals';
import type { YardScaleNow } from '../api/yardArrivals';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { applyScaleAnswer, undoScaleWrite, useYardScalePress, type ScalePressDeps } from './useYardScalePress';
import { useYardPrefillStore } from './useYardPrefill';

// 大秤の F8／F9 の答えを状態へ書く所（判断そのものは utils/yardScale.test.ts）。
// ここで守るのは「書いた・書かなかった」「元に戻す」「反対の格の車を新しい伝票へ持ち越さない」。

type TabLike = { id: string; plateNo?: string; customerId?: number | null; customerName?: string; items?: { grossWeight?: number; emptyWeight?: number }[] };
const setTabs = (tabs: TabLike[]) => useSlipTabStore.setState({ tabs: tabs as never, activeTabId: tabs[0]?.id });

const solid = (plateNo: string): YardScaleNow => ({
  state: 'SOLID', eventId: 11, plateNo, region: '品川', classNo: '300', kana: 'あ', full: true, seenAt: '2026-11-24T10:00:00', cameras: 2,
});
const weak = (plateNo: string): YardScaleNow => ({ state: 'WEAK', eventId: 12, plateNo, full: false, cameras: 1 });

const deps = (over: Partial<ScalePressDeps> = {}): ScalePressDeps => ({ active: true, locked: false, write: vi.fn(() => true), ...over });

beforeEach(() => {
  useYardPrefillStore.setState({ choices: {}, marks: {}, dismissed: [], active: null, scale: {} });
  setTabs([{ id: 't1', plateNo: '', items: [] }]);
});

describe('applyScaleAnswer', () => {
  it('車号が空で 2 台一致・四要素あり → 書く・札を出す・書いた値を覚える', () => {
    const d = deps();
    expect(applyScaleAnswer('t1', 'gross', solid('1234'), d)).toBe(false);
    expect(d.write).toHaveBeenCalledTimes(1);
    const st = useYardPrefillStore.getState().scale.t1;
    expect(st.chip).toBe(true);
    expect(st.cam?.written.key).toBe('1234');
    expect(st.cam?.field).toBe('gross');
    expect(st.weighed?.gross?.plateNo).toBe('1234');
  });

  it('書けなかった（write が false）なら札も印も出さない', () => {
    applyScaleAnswer('t1', 'gross', solid('1234'), deps({ write: () => false }));
    const st = useYardPrefillStore.getState().scale.t1;
    expect(st.cam).toBeUndefined();
    expect(st.chip).toBeUndefined();
  });

  it('読取中は聞き直す（true）・読取中の角標', () => {
    expect(applyScaleAnswer('t1', 'gross', { state: 'READING' }, deps())).toBe(true);
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(true);
  });

  it('写りがまだ無い（NONE）なら読取中にして聞き直す（true）', () => {
    expect(applyScaleAnswer('t1', 'gross', { state: 'NONE' }, deps())).toBe(true);
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(true);
  });

  it('弱い読みは青の未確定だけ（書かない）・揃うのを待って聞き続ける（true）', () => {
    const d = deps();
    expect(applyScaleAnswer('t1', 'gross', weak('1234'), d)).toBe(true);
    expect(d.write).not.toHaveBeenCalled();
    expect(useYardPrefillStore.getState().scale.t1.pending?.plateNo).toBe('1234');
  });

  it('手で打った車号は上書きしない（違えば黄の注意・同じなら一致）', () => {
    setTabs([{ id: 't1', plateNo: '5678', items: [] }]);
    const d = deps();
    applyScaleAnswer('t1', 'gross', solid('1234'), d);
    expect(d.write).not.toHaveBeenCalled();
    expect(useYardPrefillStore.getState().scale.t1.hint).toMatchObject({ kind: 'mismatch', plateAt: '5678' });
    applyScaleAnswer('t1', 'gross', solid('5678'), d);
    expect(useYardPrefillStore.getState().scale.t1.match).toBe('5678');
  });

  it('保存済みなど書けない伝票には何もしない', () => {
    const d = deps({ locked: true });
    applyScaleAnswer('t1', 'gross', solid('1234'), d);
    expect(d.write).not.toHaveBeenCalled();
    expect(useYardPrefillStore.getState().scale.t1.cam).toBeUndefined();
  });

  it('総重量と皮重で秤の上の車が違えば注意（皮重の重さが伝票に残っているときだけ比べる）', () => {
    // 総重量で 1234 を取った
    setTabs([{ id: 't1', plateNo: '', items: [] }]);
    applyScaleAnswer('t1', 'gross', solid('1234'), deps());
    // 1234 が書かれ、総重量が入った状態で皮重を取ったら秤の上は 5678
    setTabs([{ id: 't1', plateNo: '1234', items: [{ grossWeight: 2000 }] }]);
    applyScaleAnswer('t1', 'tare', solid('5678'), deps());
    expect(useYardPrefillStore.getState().scale.t1.hint?.kind).toBe('tareDiff');
  });

  it('新しい伝票（総重量が消えた）には前の車を持ち越さない', () => {
    applyScaleAnswer('t1', 'gross', solid('1234'), deps());
    // 伝票を作り直して重さが空 → 皮重で別の車でも tareDiff にしない
    setTabs([{ id: 't1', plateNo: '', items: [] }]);
    const d = deps();
    applyScaleAnswer('t1', 'tare', solid('5678'), d);
    expect(useYardPrefillStore.getState().scale.t1.hint ?? null).toBeNull();
    expect(d.write).toHaveBeenCalledTimes(1);
  });

  it('別のタブで開いている車は書かない（注意だけ）', () => {
    setTabs([{ id: 't1', plateNo: '', items: [] }, { id: 't2', plateNo: '1234', items: [] }]);
    const d = deps();
    applyScaleAnswer('t1', 'gross', solid('1234'), d);
    expect(d.write).not.toHaveBeenCalled();
    expect(useYardPrefillStore.getState().scale.t1.hint?.kind).toBe('otherTab');
  });
});

describe('applyScaleAnswer ×「看车牌」で入れた伝票（手が勝つ）', () => {
  it('手で入れた後は F8/F9 の読みを書かない・札も注意も出さない・読取中なら聞き続ける', () => {
    setTabs([{ id: 't1', plateNo: '5678', items: [] }]);
    useYardPrefillStore.getState().patchScale('t1', { manual: true });
    const d = deps();
    expect(applyScaleAnswer('t1', 'gross', { state: 'READING' }, d)).toBe(true);
    expect(useYardPrefillStore.getState().scale.t1?.reading).toBeFalsy();
    expect(applyScaleAnswer('t1', 'gross', solid('1234'), d)).toBe(false);
    expect(d.write).not.toHaveBeenCalled();
    const st = useYardPrefillStore.getState().scale.t1;
    expect(st?.hint ?? null).toBeNull();
    expect(st?.chip).toBeFalsy();
    expect(st?.weighed?.gross?.plateNo).toBe('1234');
  });
  it('車号を消したら手の印は効かない（次の読みは普段どおり書く）', () => {
    setTabs([{ id: 't1', plateNo: '', items: [] }]);
    useYardPrefillStore.getState().patchScale('t1', { manual: true });
    const d = deps();
    applyScaleAnswer('t1', 'gross', solid('1234'), d);
    expect(d.write).toHaveBeenCalledTimes(1);
  });
});

describe('undoScaleWrite', () => {
  it('車号を消し・その車はこのタブへもう書かない', () => {
    applyScaleAnswer('t1', 'gross', solid('1234'), deps());
    const clear = vi.fn();
    undoScaleWrite('t1', clear);
    expect(clear).toHaveBeenCalledTimes(1);
    const st = useYardPrefillStore.getState().scale.t1;
    expect(st.cam).toBeNull();
    expect(st.chip).toBe(false);
    expect(st.declined).toEqual(['1234']);
    // もう一度押しても書かない
    const d = deps();
    applyScaleAnswer('t1', 'gross', solid('1234'), d);
    expect(d.write).not.toHaveBeenCalled();
  });

  it('書いていなければ何もしない', () => {
    const clear = vi.fn();
    undoScaleWrite('t1', clear);
    expect(clear).not.toHaveBeenCalled();
  });
});

describe('useYardScalePress: 読み取りが切なら後端へ聞かない（A2 指摘・本番の既定は切）', () => {
  const press = (enabled: boolean | null) => {
    useYardArrivalStore.setState({ snapshot: enabled === null ? null : ({ token: 't', enabled, agentOnline: false, now: '2026-11-24T10:00:00', arrivals: [] } as never) });
    const spy = vi.spyOn(yardArrivalApi, 'scaleNow').mockResolvedValue({ state: 'NONE' });
    const h = renderHook(() => useYardScalePress('t1', deps()));
    emitYardScalePress('t1', 'gross');
    h.unmount();
    const n = spy.mock.calls.length;
    spy.mockRestore();
    return n;
  };
  it('切 → 聞かない', () => { expect(press(false)).toBe(0); });
  it('まだ一覧を取れていない → 聞かない', () => { expect(press(null)).toBe(0); });
  it('入 → 1 回聞く', () => { expect(press(true)).toBe(1); });
});

describe('useYardScalePress: 押した後も最多 40 秒聞き続ける（大王 2026-11-24 問答卡「等最多 40 秒，到了自动填」）', () => {
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const setup = (answers: YardScaleNow[]) => {
    vi.useFakeTimers();
    useYardArrivalStore.setState({ snapshot: { token: 't', enabled: true, agentOnline: false, now: '2026-11-24T10:00:00', arrivals: [] } as never });
    let i = 0;
    const spy = vi.spyOn(yardArrivalApi, 'scaleNow').mockImplementation(async () => answers[Math.min(i++, answers.length - 1)]);
    const d = deps();
    const h = renderHook(() => useYardScalePress('t1', d));
    emitYardScalePress('t1', 'gross');
    return { spy, d, h };
  };
  const tick = async (ms: number) => { await flush(); await vi.advanceTimersByTimeAsync(ms); await flush(); };
  const done = (h: { unmount: () => void }, spy: { mockRestore: () => void }) => { h.unmount(); spy.mockRestore(); vi.useRealTimers(); };

  it('写りが無い → 後から揃った写りが来たら直接書く', async () => {
    const { spy, d, h } = setup([{ state: 'NONE' }, { state: 'NONE' }, solid('1234')]);
    await tick(1500);
    expect(d.write).not.toHaveBeenCalled();
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(true);
    await tick(1500);
    expect(d.write).toHaveBeenCalledTimes(1);
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(false);
    done(h, spy);
  });

  it('聞き直しは初めの答えの乗り降り（trip）を渡す ── 待っている間に次の車が乗っても押したときの車を聞く', async () => {
    const { spy, h } = setup([{ state: 'NONE', trip: 7 }, { state: 'NONE', trip: 8 }, { state: 'NONE' }, solid('1234')]);
    await tick(1500);
    await tick(1500);
    await tick(1500);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([null, 7, 7, 7]);
    // もう一度押せば新しく聞く（前の押下の trip を持ち越さない）
    emitYardScalePress('t1', 'gross');
    await flush();
    expect(spy.mock.calls[spy.mock.calls.length - 1][0]).toBeNull();
    done(h, spy);
  });

  it('秤が止まる前の押下（moving）は後端へそう伝える・止まった押下は伝えない（A 審 #1880 RETURN）', async () => {
    const { spy, h } = setup([{ state: 'NONE' }, solid('1234')]);
    await flush();
    expect(spy.mock.calls[0]).toEqual([null, false]);
    emitYardScalePress('t1', 'gross', true);
    await flush();
    expect(spy.mock.calls[spy.mock.calls.length - 1]).toEqual([null, true]);
    done(h, spy);
  });

  it('弱い読み（青）→ 後から揃えば直接書く', async () => {
    const { spy, d, h } = setup([weak('1234'), solid('1234')]);
    await flush();
    expect(useYardPrefillStore.getState().scale.t1.pending?.plateNo).toBe('1234');
    await tick(1500);
    expect(d.write).toHaveBeenCalledTimes(1);
    expect(useYardPrefillStore.getState().scale.t1.pending ?? null).toBeNull();
    done(h, spy);
  });

  it('40 秒で諦める（読取中を消す・それ以上聞かない）', async () => {
    const { spy, h } = setup([{ state: 'NONE' }]);
    await tick(39_000);
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(true);
    await tick(3_000);
    expect(useYardPrefillStore.getState().scale.t1.reading).toBe(false);
    const n = spy.mock.calls.length;
    await tick(10_000);
    expect(spy.mock.calls.length).toBe(n);
    done(h, spy);
  });

  it('待っている間に操作員が ✕ した → やめる・青を出し直さない', async () => {
    const { spy, d, h } = setup([weak('1234'), weak('1234'), solid('1234')]);
    await flush();
    useYardPrefillStore.getState().skip('t1');
    expect(useYardPrefillStore.getState().scale.t1.pending ?? null).toBeNull();
    await tick(1500);
    await tick(1500);
    expect(useYardPrefillStore.getState().scale.t1.pending ?? null).toBeNull();
    expect(d.write).not.toHaveBeenCalled();
    done(h, spy);
  });

  it('出した青が後から別の番号と割れた（AMBIGUOUS）→ 引っ込める', async () => {
    const { spy, d, h } = setup([weak('1234'), { state: 'AMBIGUOUS' }]);
    await flush();
    expect(useYardPrefillStore.getState().scale.t1.pending?.plateNo).toBe('1234');
    await tick(1500);
    expect(useYardPrefillStore.getState().scale.t1.pending ?? null).toBeNull();
    expect(d.write).not.toHaveBeenCalled();
    done(h, spy);
  });
});
