// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UxBatch } from '../utils/counterUxTracker';

const sent: { batch: UxBatch; keepalive: boolean }[] = [];
let fail = false;
vi.mock('../api/counterUx', () => ({
  sendUxEvents: async (batch: UxBatch, keepalive: boolean) => {
    if (fail) throw new Error('offline');
    sent.push({ batch, keepalive });
  },
}));

const { resetCounterUxForTest, trackCounterUx, useCounterUxFlusher, useCounterUxPage } = await import('./useCounterUx');

function Tablet({ page, inner }: { page: string | null; inner?: string }) {
  useCounterUxFlusher(true);
  useCounterUxPage('outer', page, 's1');
  return <div>
    {inner && <Inner page={inner} />}
    <button type="button" data-testid="counter-profile-ok" onClick={() => {}}>OK</button>
    <button type="button" data-testid="counter-sign-back" onClick={() => {}}>戻る</button>
    <button type="button" data-testid="counter-contact-ok" disabled>進む</button>
    <button type="button" data-testid="slip-save">他の画面</button>
  </div>;
}
function Inner({ page }: { page: string }) {
  useCounterUxPage('inner', page, 's1');
  return null;
}

function hide() {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}
const flushAll = () => new Promise(r => setTimeout(r, 0));
const events = () => sent.flatMap(s => s.batch.events).map(e => `${e.type}:${e.page}${e.control ? ':' + e.control : ''}`);

beforeEach(() => {
  resetCounterUxForTest();
  sent.length = 0;
  fail = false;
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(() => cleanup());

describe('useCounterUx（受付頁の根で拾う）', () => {
  it('testid つきの釦の押下を今の頁に付け、画面が隠れたら頁を閉じて keepalive で送る', async () => {
    render(<Tablet page="p16" />);
    fireEvent.click(document.querySelector('[data-testid="counter-profile-ok"]')!);
    fireEvent.click(document.querySelector('[data-testid="counter-sign-back"]')!);
    fireEvent.click(document.querySelector('[data-testid="slip-save"]')!);
    hide();
    await flushAll();
    expect(events()).toEqual(['PAGE_ENTER:p16', 'TAP:p16:profile-ok', 'BACK:p16:sign-back', 'PAGE_LEAVE:p16']);
    expect(sent[0].keepalive).toBe(true);
  });

  it('trackCounterUx の長さは追跡器へ届く（スロットが画面に出ていた ms）', async () => {
    render(<Tablet page="p17" />);
    trackCounterUx('TAP', 'slot-hidden', 12_345);
    hide();
    await flushAll();
    const tap = sent.flatMap(s => s.batch.events).find(e => e.type === 'TAP');
    expect(tap).toMatchObject({ page: 'p17', control: 'slot-hidden', dwellMs: 12_345 });
  });

  it('灰色の釦に指が触れた＝止められた（pointerdown と touchstart の二重は 1 回）', async () => {
    render(<Tablet page="p10" />);
    const disabled = document.querySelector('[data-testid="counter-contact-ok"]')!;
    document.elementFromPoint = () => disabled;
    fireEvent.pointerDown(disabled, { clientX: 5, clientY: 5 });
    fireEvent.touchStart(disabled, { touches: [{ clientX: 5, clientY: 5 }] });
    hide();
    await flushAll();
    expect(events().filter(e => e.startsWith('VALIDATION_BLOCK'))).toEqual(['VALIDATION_BLOCK:p10:contact-ok']);
  });

  it('内側の持ち場（確認頁）が頁を持ち、外側が null の間も消されない', async () => {
    const { rerender } = render(<Tablet page={null} inner="p09" />);
    trackCounterUx('FIELD_EDIT', 'phone');
    rerender(<Tablet page="p16" />);
    hide();
    await flushAll();
    expect(events()).toEqual(['PAGE_ENTER:p09', 'FIELD_EDIT:p09:phone', 'PAGE_LEAVE:p09', 'PAGE_ENTER:p16', 'PAGE_LEAVE:p16']);
  });

  it('🔴 送れなくても画面は何も起きない（投げない）', async () => {
    fail = true;
    render(<Tablet page="p03" />);
    expect(() => fireEvent.click(document.querySelector('[data-testid="counter-profile-ok"]')!)).not.toThrow();
    hide();
    await flushAll();
    expect(sent).toHaveLength(0);
  });
  it('🔴 平板の接口の待ち（無感監視 第 4 歩）: 今の頁に API として付く・長ポーリングは数えない・外したら数えない', async () => {
    const { counterAgentClient, withCounterAgentTiming } = await import('../api/counterAgent');
    const { AxiosHeaders } = await import('axios');
    const original = counterAgentClient.defaults.adapter;
    counterAgentClient.defaults.adapter = withCounterAgentTiming(async (config) => ({
      data: {}, status: 200, statusText: 'OK', headers: new AxiosHeaders({ 'x-server-ms': '12' }), config,
    }));
    try {
      const view = render(<Tablet page="p09" />);
      await counterAgentClient.post('/counter-agent/confirm', {});
      await counterAgentClient.get('/counter-agent/poll', { params: { wait: 1 } });
      view.unmount();
      // 配線（flusher）を外した後: 頁は在っても数えない
      const pageOnly = render(<Inner page="p10" />);
      await counterAgentClient.post('/counter-agent/confirm', {});
      pageOnly.unmount();
      render(<Tablet page="p11" />);
      hide();
      await flushAll();
      const apis = sent.flatMap(s => s.batch.events).filter(e => e.type === 'API');
      expect(apis.map(e => [e.page, e.control, e.serverMs, e.httpStatus])).toEqual([['p09', 'api:confirm', 12, 200]]);
      expect(apis[0].dwellMs).toBeGreaterThanOrEqual(0);
    } finally {
      counterAgentClient.defaults.adapter = original;
    }
  });
});
