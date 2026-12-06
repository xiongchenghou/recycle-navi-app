// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcTraceBatch } from '../utils/pcTrace/pcTraceTypes';

const sent: { batch: PcTraceBatch; keepalive: boolean }[] = [];
let failSend = false;
let settings: () => Promise<{ enabled: boolean }> = async () => ({ enabled: true });
vi.mock('../api/pcTrace', () => ({
  sendPcTrace: async (batch: PcTraceBatch, keepalive: boolean) => {
    if (failSend) throw new Error('500');
    sent.push({ batch, keepalive });
  },
  getPcTraceSettings: () => settings(),
}));

// recordFor を投げさせる切り替え（記録器の故障が開単へ漏れないことの番人）。それ以外は本物の tracker
let recordForThrows = false;
vi.mock('../utils/pcTrace/pcTraceTracker', async (orig) => {
  const actual = await orig<typeof import('../utils/pcTrace/pcTraceTracker')>();
  return {
    ...actual,
    createPcTraceTracker: (...args: Parameters<typeof actual.createPcTraceTracker>) => {
      const t = actual.createPcTraceTracker(...args);
      const real = t.recordFor.bind(t);
      t.recordFor = (k, e) => { if (recordForThrows) throw new Error('boom'); real(k, e); };
      return t;
    },
  };
});

// 長い仕事の知らせ（printBreadcrumbs の観測を共有）。jsdom に longtask は無いので、聞き手を捕まえて手で鳴らす
const longTaskListeners: ((ms: number) => void)[] = [];
vi.mock('../utils/printBreadcrumbs', async (orig) => {
  const actual = await orig<typeof import('../utils/printBreadcrumbs')>();
  return {
    ...actual,
    onLongTask: (fn: (ms: number) => void) => {
      longTaskListeners.push(fn);
      return () => { const i = longTaskListeners.indexOf(fn); if (i >= 0) longTaskListeners.splice(i, 1); };
    },
  };
});

import client from '../api/client';
const { usePcTrace, resetPcTraceForTest, getPcTrace, pcTraceKey } = await import('./usePcTrace');

function Page({ tab = 't1', round }: { tab?: string; round?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  usePcTrace(ref, { pcTabKey: tab, isTest: false, round });
  return (
    <div ref={ref}>
      <input data-testid="memo" defaultValue="" />
      <input data-testid="pw" type="password" />
      <input data-testid="otp" autoComplete="one-time-code" />
      <button data-testid="go">go</button>
      <div data-testid="dead">text</div>
    </div>
  );
}

/** 浮き層（createPortal で body 直下）・明細の行・記録名つきの欄を持つ頁。根の外（菜单など）の釦も置く */
function LayerPage({ tab = 't1', round, open, skin }: { tab?: string; round?: number; open?: string[]; skin?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  usePcTrace(ref, { pcTabKey: tab, isTest: false, round, openTabKeys: open });
  return (
    <>
      <button data-testid="menu">menu</button>
      <div ref={ref}>
        <form className="entry-form" data-entry-skin={skin}>
          <input data-testid="plate" data-trace-field="plateNo" data-tour="plate-no" defaultValue="" />
          <input data-entry-row="2" data-entry-field="grossWeight" defaultValue="" />
          <div role="button" tabIndex={0} data-trace-name="candidate-row" aria-label="山田 太郎 を選ぶ"><span>山田 太郎</span></div>
        </form>
      </div>
      {createPortal(<div data-testid="cand-layer"><button data-testid="cand-pick">pick</button><input data-testid="kana" defaultValue="" /></div>, document.body)}
    </>
  );
}

/** 開単頁の根だけを差し替える頁（☰ で元⇄新を切り替えると、根の form が替わる） */
function EntryPage({ rail }: { rail: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  usePcTrace(ref, { pcTabKey: 't1', isTest: false });
  return <div ref={ref}>{rail ? <form className="entry-form entry-form--rail"><aside /></form> : <form className="entry-form" />}</div>;
}

const events = () => sent.flatMap((s) => s.batch.events);
const flushAll = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(10_500); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  sent.length = 0;
  failSend = false;
  recordForThrows = false;
  settings = async () => ({ enabled: true });
  resetPcTraceForTest();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('usePcTrace', () => {
  it('入力とクリックを拾い、10 秒ごとに送る', async () => {
    const { getByTestId } = render(<Page />);
    const memo = getByTestId('memo') as HTMLInputElement;
    fireEvent.focusIn(memo);
    memo.value = 'abc';
    fireEvent.input(memo, { inputType: 'insertText' });
    fireEvent.focusOut(memo);
    fireEvent.click(getByTestId('go'));
    fireEvent.click(getByTestId('dead'));
    await flushAll();
    const ev = events();
    expect(ev.find((e) => e.type === 'FIELD')).toMatchObject({ field: 'memo', valueAfter: 'abc', valueSource: 'TYPED' });
    expect(ev.filter((e) => e.type === 'CLICK').map((e) => [e.target, (e.meta as { interactive: boolean }).interactive]))
      .toEqual([['go', true], ['dead', false]]);
    expect(ev.some((e) => e.type === 'LAYOUT')).toBe(true);
  });

  it('配置を元⇄新で切り替えた瞬間に LAYOUT を 1 件ずつ残す（entryLayout で新旧を比べる・大王 11-18 卡答）', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 1800, bottom: 900, width: 1800, height: 900 } as DOMRect);
    const view = render(<EntryPage rail={false} />);
    view.rerender(<EntryPage rail />);
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    view.rerender(<EntryPage rail={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    await flushAll();
    const layouts = events().filter((e) => e.type === 'LAYOUT').map((e) => (e.meta as { entryLayout: string }).entryLayout);
    expect(layouts).toEqual(['classic', 'rail', 'classic']);
    vi.restoreAllMocks();
  });

  it('クリックは押した点の相対位置 rx/ry（%）も持つ・矩形が取れなくても黙って記録は続く', async () => {
    const { getByTestId } = render(<Page />);
    const go = getByTestId('go');
    go.getBoundingClientRect = () => ({ left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40 } as DOMRect);
    const dead = getByTestId('dead');
    dead.getBoundingClientRect = () => { throw new Error('boom'); };
    fireEvent.click(go, { clientX: 90, clientY: 30 });
    fireEvent.click(dead, { clientX: 1, clientY: 1 });
    await flushAll();
    const clicks = events().filter((e) => e.type === 'CLICK');
    expect(clicks.map((e) => e.target)).toEqual(['go', 'dead']);
    expect(clicks[0].meta).toMatchObject({ rx: 80, ry: 25, interactive: true });
    expect(clicks[1].meta).not.toHaveProperty('rx');
    expect(clicks[1].meta).toMatchObject({ interactive: false });
  });

  it('送信が全部 500 でも入力・クリックは普通に動き、未処理の例外が出ない', async () => {
    failSend = true;
    const rejections: unknown[] = [];
    const onRej = (e: PromiseRejectionEvent) => rejections.push(e.reason);
    window.addEventListener('unhandledrejection', onRej);
    const { getByTestId } = render(<Page />);
    const memo = getByTestId('memo') as HTMLInputElement;
    const click = vi.fn();
    getByTestId('go').addEventListener('click', click);
    fireEvent.focusIn(memo);
    memo.value = 'x';
    fireEvent.input(memo, { inputType: 'insertText' });
    fireEvent.focusOut(memo);
    fireEvent.click(getByTestId('go'));
    await flushAll();
    await flushAll();
    expect(click).toHaveBeenCalledTimes(1);
    expect(memo.value).toBe('x');
    expect(rejections).toEqual([]);
    window.removeEventListener('unhandledrejection', onRej);
  });

  it('type=password と one-time-code の入力は 1 件も送られない', async () => {
    const { getByTestId } = render(<Page />);
    for (const id of ['pw', 'otp']) {
      const el = getByTestId(id) as HTMLInputElement;
      fireEvent.focusIn(el);
      el.value = 'SECRET123';
      fireEvent.input(el, { inputType: 'insertText' });
      fireEvent.keyDown(el, { key: 'Enter' });
      fireEvent.click(el);
      fireEvent.focusOut(el);
    }
    await flushAll();
    const json = JSON.stringify(events());
    expect(json).not.toContain('SECRET123');
    expect(events().filter((e) => e.type === 'FIELD' && (e.field === 'pw' || e.field === 'otp'))).toEqual([]);
    expect(events().filter((e) => e.target === 'pw')).toEqual([]);
  });

  it('設定が enabled=false なら何も送らない', async () => {
    settings = async () => ({ enabled: false });
    const { getByTestId } = render(<Page />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(getByTestId('go'));
    await flushAll();
    expect(events()).toEqual([]);
  });

  it('設定の取得に失敗したら記録は開のまま', async () => {
    settings = async () => { throw new Error('down'); };
    const { getByTestId } = render(<Page />);
    fireEvent.click(getByTestId('go'));
    await flushAll();
    expect(events().some((e) => e.type === 'CLICK')).toBe(true);
  });

  it('タブを隠すと keepalive で残りを送る', async () => {
    const { getByTestId } = render(<Page />);
    fireEvent.click(getByTestId('go'));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10);
    });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    const ka = sent.filter((s) => s.keepalive).flatMap((s) => s.batch.events);
    expect(ka.map((e) => e.type)).toEqual(expect.arrayContaining(['CLICK', 'PAGE_HIDE']));
  });

  it('タブ切替で新しい軌跡になり、開いていた欄の値は旧い軌跡に残る', async () => {
    const { getByTestId, rerender } = render(<Page tab="t1" />);
    const memo = getByTestId('memo') as HTMLInputElement;
    memo.focus();
    memo.value = 'old';
    fireEvent.input(memo, { inputType: 'insertText' });
    rerender(<Page tab="t2" />);
    fireEvent.click(getByTestId('go'));
    await flushAll();
    const ev = events();
    const field = ev.find((e) => e.type === 'FIELD')!;
    const click = ev.find((e) => e.type === 'CLICK')!;
    expect(field.pcTabKey).toBe('t1');
    expect(click.pcTabKey).toBe('t2');
    expect(field.traceId).not.toBe(click.traceId);
    expect(ev.some((e) => e.type === 'TAB_SWITCH')).toBe(true);
  });

  it('同じタブで印刷後に次の 1 枚へ進む（round が変わる）と新しい軌跡で記録が続く', async () => {
    const { getByTestId, rerender } = render(<Page tab="t1" round={1} />);
    getPcTrace(pcTraceKey('t1', 1))!.endTrace('PRINTED');
    rerender(<Page tab="t1" round={2} />);
    fireEvent.click(getByTestId('go'));
    await flushAll();
    const ev = events();
    const starts = ev.filter((e) => e.type === 'TRACE_START');
    expect(starts).toHaveLength(2);
    const click = ev.find((e) => e.type === 'CLICK')!;
    expect(click.traceId).toBe(starts[1].traceId);
    expect(click.pcTabKey).toBe('t1');
  });

  it('保存の完了を待つ間に別タブへ移っても、SAVED と伝票 id は始めたタブの軌跡に載る', async () => {
    const { getByTestId, rerender } = render(<Page tab="tA" round={1} />);
    const keyA = pcTraceKey('tA', 1);
    rerender(<Page tab="tB" round={1} />);
    getPcTrace(keyA)!.setContext({ slipId: 9001 });
    getPcTrace(keyA)!.milestone('SAVED');
    fireEvent.click(getByTestId('go'));
    await flushAll();
    const ev = events();
    const saved = ev.find((e) => e.type === 'MILESTONE')!;
    const click = ev.find((e) => e.type === 'CLICK')!;
    expect(saved).toMatchObject({ pcTabKey: 'tA', slipId: 9001 });
    expect(click.pcTabKey).toBe('tB');
    expect(click.slipId).toBeUndefined();
    expect(click.traceId).not.toBe(saved.traceId);
  });

  it('getPcTrace は取り付け中だけ非 null、milestone を送れる', async () => {
    const { unmount } = render(<Page />);
    expect(getPcTrace()).not.toBeNull();
    getPcTrace()!.milestone('SAVED', { slipNo: 1 });
    await flushAll();
    expect(events().find((e) => e.type === 'MILESTONE')).toMatchObject({ target: 'SAVED' });
    unmount();
    expect(getPcTrace()).toBeNull();
  });

  it('成功した速い GET は API として記録しない（POST と失敗した GET は記録する）', async () => {
    const ok = async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
    const fail = async (config: unknown) => { throw Object.assign(new Error('x'), { config, response: { status: 500 } }); };
    render(<Page />);
    await client.get('/poll/quick', { adapter: ok as never });
    await client.post('/poll/post', {}, { adapter: ok as never });
    await client.get('/poll/bad', { adapter: fail as never }).catch(() => undefined);
    await flushAll();
    const paths = events().filter((e) => e.type === 'API').map((e) => (e.meta as { path: string }).path);
    expect(paths).toContain('/poll/post');
    expect(paths).toContain('/poll/bad');
    expect(paths).not.toContain('/poll/quick');
  });

  it('隠れて戻ったとき、焦点のある欄を開き直して以後の入力を記録する', async () => {
    const { getByTestId } = render(<Page />);
    const memo = getByTestId('memo') as HTMLInputElement;
    memo.focus();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(10); });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(10); });
    expect(document.activeElement).toBe(memo);
    memo.value = 'after';
    fireEvent.input(memo, { inputType: 'insertText' });
    fireEvent.focusOut(memo);
    await flushAll();
    expect(events().find((e) => e.type === 'FIELD' && e.valueAfter === 'after')).toMatchObject({ field: 'memo', valueSource: 'TYPED' });
  });

  it('200 件溜まったら 10 秒を待たずに送る', async () => {
    const { getByTestId } = render(<Page />);
    for (let i = 0; i < 205; i++) fireEvent.click(getByTestId('go'));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(events().length).toBeGreaterThanOrEqual(200);
  });

  it('焦点のある欄が DOM から外れた後にタブが変わっても、その欄の FIELD は旧い軌跡に残る', async () => {
    const { getByTestId, rerender } = render(<Page tab="t1" />);
    const memo = getByTestId('memo') as HTMLInputElement;
    fireEvent.focusIn(memo);
    memo.value = 'gone';
    fireEvent.input(memo, { inputType: 'insertText' });
    memo.remove(); // 先に消える（activeElement は body に戻る）
    expect(document.activeElement).toBe(document.body);
    rerender(<Page tab="t2" />);
    await flushAll();
    const field = events().find((e) => e.type === 'FIELD');
    expect(field).toMatchObject({ field: 'memo', valueAfter: 'gone', pcTabKey: 't1' });
  });

  it('外れた後は軌跡を閉じ、他頁の axios 通信を記録しない。付け直せばまた記録する', async () => {
    const adapter = async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
    const { unmount } = render(<Page />);
    await client.put('/slips/12', {}, { adapter: adapter as never });
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const afterUnmount = events().length;
    expect(events().some((e) => e.type === 'API' && (e.meta as { path: string }).path === '/slips/{id}')).toBe(true);
    expect(events().some((e) => e.type === 'TRACE_END')).toBe(true);
    await client.put('/customers/5', {}, { adapter: adapter as never });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(events().length).toBe(afterUnmount);

    render(<Page />);
    await client.put('/customers/5', {}, { adapter: adapter as never });
    await flushAll();
    expect(events().some((e) => e.type === 'API' && (e.meta as { path: string }).path === '/customers/{id}')).toBe(true);
  });
  it('block: 保存・印刷が止められたことを VALIDATION_BLOCK 1 件だけ（値なし）で残す', async () => {
    let h: ReturnType<typeof usePcTrace> | null = null;
    function Grab() { const ref = useRef<HTMLDivElement>(null); h = usePcTrace(ref, { pcTabKey: 't1', isTest: false }); return <div ref={ref} />; }
    render(<Grab />);
    h!.block('SAVE', 'x.y');
    await flushAll();
    const b = events().filter((e) => e.type === 'VALIDATION_BLOCK');
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ type: 'VALIDATION_BLOCK', target: 'SAVE', field: 'x.y' });
    expect(b[0].valueBefore).toBeUndefined();
    expect(b[0].valueAfter).toBeUndefined();
    expect(b[0].meta).toBeUndefined();
  });

  it('block: getPcTrace(鍵) はその鍵の軌跡へ書く', async () => {
    render(<Page tab="t1" />);
    getPcTrace(pcTraceKey('t1', undefined))?.block('PRINT', 'a.b');
    await flushAll();
    expect(events().find((e) => e.type === 'VALIDATION_BLOCK')).toMatchObject({ target: 'PRINT', field: 'a.b', pcTabKey: 't1' });
  });

  it('block: getPcTrace(鍵) は recordFor が投げても外へ投げない（開単を止めない）', async () => {
    render(<Page tab="t1" />);
    recordForThrows = true;
    const h = getPcTrace(pcTraceKey('t1', undefined));
    expect(h).not.toBeNull();
    expect(() => h!.block('SAVE', 'x.y')).not.toThrow();
    expect(() => h!.milestone('SAVED')).not.toThrow();
    recordForThrows = false;
    await flushAll();
    expect(events().some((e) => e.type === 'VALIDATION_BLOCK')).toBe(false);
  });

  it('block: 取り付け前（未マウント）は何もせず例外も出さない', async () => {
    let h: ReturnType<typeof usePcTrace> | null = null;
    function Grab() { const ref = useRef<HTMLDivElement>(null); h = usePcTrace(ref, { pcTabKey: 't1', isTest: false }); return <div ref={ref} />; }
    const { unmount } = render(<Grab />);
    unmount();
    expect(() => h!.block('SAVE', 'x.y')).not.toThrow();
    expect(getPcTrace()).toBeNull();
    expect(() => getPcTrace('t1#0')?.block('SAVE', 'x.y')).not.toThrow();
    await flushAll();
    expect(events().some((e) => e.type === 'VALIDATION_BLOCK')).toBe(false);
  });

  describe('記録の盲区を埋める（11-20 無感監視 第 3 歩）', () => {
    const rect = { left: 0, top: 0, right: 1800, bottom: 900, width: 1800, height: 900 } as DOMRect;

    it('🔴 body 直下の浮き層（候補一覧・選択器）の押下と入力も拾い layer 印を付ける。根の外のアプリ（菜单）は今までどおり拾わない', async () => {
      const { getByTestId } = render(<LayerPage />);
      fireEvent.click(getByTestId('cand-pick'));
      const kana = getByTestId('kana') as HTMLInputElement;
      fireEvent.focusIn(kana);
      kana.value = 'ア';
      fireEvent.input(kana, { inputType: 'insertText' });
      fireEvent.focusOut(kana);
      fireEvent.click(getByTestId('menu'));
      await flushAll();
      const clicks = events().filter((e) => e.type === 'CLICK');
      expect(clicks.map((e) => e.target)).toEqual(['cand-pick']);
      expect(clicks[0].meta).toMatchObject({ layer: true });
      expect(events().find((e) => e.type === 'FIELD' && e.field === 'kana')).toMatchObject({ valueSource: 'TYPED', meta: { layer: true } });
    });

    it('明細の欄は何行目か（row）を持つ・押下も同じ。車号は data-trace-field の名前で残る', async () => {
      const { getByTestId, container } = render(<LayerPage />);
      const gross = container.querySelector('[data-entry-field="grossWeight"]') as HTMLInputElement;
      fireEvent.click(gross);
      fireEvent.focusIn(gross);
      gross.value = '120';
      fireEvent.input(gross, { inputType: 'insertText' });
      fireEvent.focusOut(gross);
      const plate = getByTestId('plate') as HTMLInputElement;
      fireEvent.focusIn(plate);
      plate.value = '12';
      fireEvent.input(plate, { inputType: 'insertText' });
      fireEvent.focusOut(plate);
      await flushAll();
      const fields = events().filter((e) => e.type === 'FIELD');
      expect(fields.map((e) => [e.field, (e.meta as { row?: number }).row])).toEqual([['grossWeight', 2], ['plateNo', undefined]]);
      expect(events().find((e) => e.type === 'CLICK')?.meta).toMatchObject({ row: 2 });
    });

    it('data-trace-name は aria-label（客の名前入り）より先に名乗る', async () => {
      const { getByText } = render(<LayerPage />);
      fireEvent.click(getByText('山田 太郎'));
      await flushAll();
      const click = events().find((e) => e.type === 'CLICK');
      expect(click?.target).toBe('candidate-row');
      expect(JSON.stringify(events())).not.toContain('山田');
    });

    it('markFilled: 候補から入った欄は PICKED・秤は AUTO の印だけ（値なし・行番号は meta）', async () => {
      render(<LayerPage />);
      getPcTrace()?.markFilled('customerName', 'PICKED');
      getPcTrace('t1#0')?.markFilled('grossWeight', 'AUTO', { row: 1 });
      await flushAll();
      const marks = events().filter((e) => e.type === 'FIELD');
      expect(marks.map((e) => [e.field, e.valueSource, e.meta ?? null])).toEqual([['customerName', 'PICKED', null], ['grossWeight', 'AUTO', { row: 1 }]]);
      expect(marks.every((e) => e.valueBefore === undefined && e.valueAfter === undefined)).toBe(true);
    });

    it('🔴 印刷で閉じた 1 枚へ戻ると、伝票 id を引き継いだ軌跡が前の軌跡を名乗る（再印刷・作廃が伝票なしにならない）', async () => {
      const { rerender } = render(<LayerPage tab="t1" round={1} />);
      getPcTrace()?.setContext({ slipId: 501 });
      getPcTrace()?.endTrace('PRINTED');
      rerender(<LayerPage tab="t2" round={1} />);
      rerender(<LayerPage tab="t1" round={1} />);
      getPcTrace()?.milestone('VOIDED');
      await flushAll();
      const starts = events().filter((e) => e.type === 'TRACE_START' && e.pcTabKey === 't1');
      expect(starts).toHaveLength(2);
      expect(starts[1].meta).toEqual({ resumedFrom: starts[0].traceId, after: 'PRINTED' });
      expect(starts[1].slipId).toBe(501);
      expect(events().find((e) => e.target === 'VOIDED')).toMatchObject({ slipId: 501, traceId: starts[1].traceId });
    });

    it('タブを閉じると、その軌跡に TRACE_END（TAB_CLOSED）が 1 件。開いているタブは閉じない', async () => {
      const { rerender } = render(<LayerPage tab="t1" open={['t1', 't2']} />);
      rerender(<LayerPage tab="t2" open={['t1', 't2']} />);
      rerender(<LayerPage tab="t2" open={['t2']} />);
      rerender(<LayerPage tab="t2" open={['t2']} />);
      await flushAll();
      const ends = events().filter((e) => e.type === 'TRACE_END');
      expect(ends.map((e) => [e.pcTabKey, (e.meta as { reason: string }).reason])).toEqual([['t1', 'TAB_CLOSED']]);
    });

    it('1 枚ごとに頭の LAYOUT を 1 件（見た目 entrySkin つき）・見た目を替えたらその時点で 1 件', async () => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect);
      const view = render(<LayerPage tab="t1" round={1} />);
      view.rerender(<LayerPage tab="t1" round={2} />);
      view.rerender(<LayerPage tab="t1" round={2} skin="v7" />);
      await act(async () => { await vi.advanceTimersByTimeAsync(150); });
      await flushAll();
      const layouts = events().filter((e) => e.type === 'LAYOUT');
      expect(layouts.map((e) => (e.meta as { entrySkin: string }).entrySkin)).toEqual(['classic', 'classic', 'v7']);
      const traceIds = new Set(layouts.map((e) => e.traceId));
      expect(traceIds.size).toBe(2); // 2 枚目の軌跡にも頭の 1 件
      vi.restoreAllMocks();
    });

    it('知らせ（sonner）が出たら MILESTONE TOAST 1 件・種類だけ（文言は残さない）', async () => {
      render(<LayerPage />);
      const li = document.createElement('li');
      li.setAttribute('data-sonner-toast', '');
      li.setAttribute('data-type', 'error');
      li.textContent = '山田さんの伝票は保存できません';
      document.body.appendChild(li);
      await act(async () => { await vi.advanceTimersByTimeAsync(150); });
      await flushAll();
      const toasts = events().filter((e) => e.target === 'TOAST');
      expect(toasts.map((e) => e.meta)).toEqual([{ kind: 'error' }]);
      expect(JSON.stringify(events())).not.toContain('山田');
      li.remove();
    });
  });

  describe('サーバー時間と要求番号（無感監視 第 4 歩）', () => {
    const asToken = () => vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'auth_token' ? 'tok' : null), setItem: () => undefined, removeItem: () => undefined });

    it('認証つきの要求に X-Request-Id を付け、API 事象へ rid と後端の srvMs を書く', async () => {
      asToken();
      let seen: Record<string, unknown> = {};
      const adapter = async (config: { headers: { toJSON(): Record<string, unknown> } }) => {
        seen = config.headers.toJSON();
        return { data: {}, status: 200, statusText: 'OK', headers: { 'x-server-ms': '37' }, config };
      };
      render(<Page />);
      await client.post('/slips', {}, { adapter: adapter as never });
      await flushAll();
      const rid = seen['X-Request-Id'];
      expect(rid).toMatch(/^[0-9a-f]{12}$/);
      const api = events().find((e) => e.type === 'API')!;
      expect(api.meta).toMatchObject({ method: 'POST', path: '/slips', rid, srvMs: 37 });
    });

    it('認証の無い要求には番号を付けない（公開頁の GET に事前確認の往復を増やさない）', async () => {
      let seen: Record<string, unknown> = {};
      const adapter = async (config: { headers: { toJSON(): Record<string, unknown> } }) => {
        seen = config.headers.toJSON();
        return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
      };
      render(<Page />);
      await client.post('/slips', {}, { adapter: adapter as never });
      await flushAll();
      expect(seen['X-Request-Id']).toBeUndefined();
      const api = events().find((e) => e.type === 'API')!;
      expect(api.meta).not.toHaveProperty('rid');
      expect(api.meta).not.toHaveProperty('srvMs');
    });

    it('応答を待つ間に別タブへ移っても、API は出した時のタブの軌跡へ書く', async () => {
      asToken();
      let release: (() => void) | null = null;
      const adapter = (config: unknown) => new Promise((resolve) => {
        release = () => resolve({ data: {}, status: 200, statusText: 'OK', headers: { 'x-server-ms': '900' }, config });
      });
      const { rerender } = render(<Page tab="tA" />);
      const p = client.post('/slips/print', {}, { adapter: adapter as never });
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      rerender(<Page tab="tB" />);
      await act(async () => { release!(); await p; });
      await flushAll();
      const api = events().find((e) => e.type === 'API')!;
      expect(api.pcTabKey).toBe('tA');
      expect(api.meta).toMatchObject({ srvMs: 900 });
    });

    it('1 秒を超えて固まった長さを LONG_TASK として送る（長さだけ）。外れたら聞かない', async () => {
      const { unmount } = render(<Page />);
      expect(longTaskListeners.length).toBeGreaterThan(0);
      for (const fn of [...longTaskListeners]) fn(1234.4);
      await flushAll();
      const lt = events().filter((e) => e.type === 'MILESTONE' && e.target === 'LONG_TASK');
      expect(lt).toHaveLength(1);
      expect(lt[0].meta).toEqual({ ms: 1234 });
      unmount();
      expect(longTaskListeners).toHaveLength(0);
    });
  });
});
