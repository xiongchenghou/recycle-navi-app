// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import IpadArrivalCards from './IpadArrivalCards';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';
import { usePrintCueStore } from '../../stores/usePrintCueStore';
import type { CounterIdExitRequest } from '../../api/counter';
import type { SlipTabState } from '../../types';

const chime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: chime }));

/**
 * 🔴「証明書がないお客様です」の札（大王 2026-10-17 草稿 v2）。署名の札と同じ作法 ——
 * チン 1 回・焦点を奪わない・勝手に跳ばない・勝手に消えない。道を押したらそのタブへ跳んで頼みを置く。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, name: string): SlipTabState => ({ ...emptyTab, id, customerName: name });
const request = (sessionId: string, pcTabKey: string, extra: Partial<CounterIdExitRequest> = {}): CounterIdExitRequest =>
  ({ sessionId, pcTabKey, plateNo: pcTabKey.slice(1), requestedAt: '2026-10-17T10:42:00', recommended: 'CUSTOMER_INPUT', storedCopy: false, ...extra });

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  chime.mockClear();
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.setState({ tabs: [tab('t54', '小林 一郎'), tab('t60', ''), tab('t87', '')], activeTabId: 't87' });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' } });
  useSignedArrivalStore.setState({ cards: [], dismissed: new Set(), soundLocked: false });
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
  usePrintCueStore.setState({ byTab: {}, chimed: new Set() });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <input data-testid="typing" />
      <div data-order-tab-id="t60"><button data-tour="btn-execute">印刷 60</button></div>
      <IpadArrivalCards />
    </MemoryRouter>,
  );
}

function poll(requests: CounterIdExitRequest[], extra: Record<string, unknown> = {}) {
  act(() => { useCounterDeviceStore.setState({ state: { readiness: 'READY', idExitRequests: requests, ...extra } }); });
}

describe('「証明書がない」の札', () => {
  it('札が出てチンが 1 回。焦点を奪わず、勝手に跳ばない。おすすめに印', () => {
    mount();
    const typing = screen.getByTestId('typing');
    typing.focus();

    poll([request('s1', 't54', { recommended: 'STORED_COPY', storedCopy: true })]);

    const card = screen.getByTestId('no-id-cue-card');
    expect(card.textContent).toContain('証明書がないお客様です');
    expect(screen.getByTestId('no-id-cue-who').textContent).toBe('車番 54 · 小林 一郎様');
    expect(screen.getByTestId('no-id-cue-stored-copy').getAttribute('data-recommended')).toBe('true');
    expect(screen.getByTestId('no-id-cue-ledger').textContent).toContain('既往写し・本日提示なし');
    expect(chime).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(typing);
    expect(useSlipTabStore.getState().activeTabId).toBe('t87');

    // 同じ知らせが続いても鳴らし直さない・消えない
    poll([request('s1', 't54', { recommended: 'STORED_COPY', storedCopy: true })]);
    expect(chime).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('no-id-cue-card')).toHaveLength(1);
  });

  it('写しの無い客には「前回の写しを使う」を出さず、台帳は「証明書なし」', () => {
    mount();
    poll([request('s1', 't60', { recommended: 'OPERATOR_INPUT' })]);
    expect(screen.queryByTestId('no-id-cue-stored-copy')).toBeNull();
    expect(screen.getByTestId('no-id-cue-operator').getAttribute('data-recommended')).toBe('true');
    expect(screen.getByTestId('no-id-cue-ledger').textContent).toContain('「証明書なし」');
  });

  it('道を押すとそのタブへ跳び、札を下ろして頼みを置く', () => {
    mount();
    poll([request('s1', 't54')]);

    fireEvent.click(screen.getByTestId('no-id-cue-customer'));

    expect(useSlipTabStore.getState().activeTabId).toBe('t54');
    expect(screen.queryByTestId('no-id-cue-card')).toBeNull();
    expect(useNoIdCueStore.getState().pending).toMatchObject({ sessionId: 's1', action: 'CUSTOMER_INPUT' });
  });

  it('読み直すは跳ばずに札を下ろすだけ', () => {
    mount();
    poll([request('s1', 't54')]);
    fireEvent.click(screen.getByTestId('no-id-cue-retry'));
    expect(useSlipTabStore.getState().activeTabId).toBe('t87');
    expect(screen.queryByTestId('no-id-cue-card')).toBeNull();
    expect(useNoIdCueStore.getState().pending).toBeNull();
  });

  it('「あとで」で下ろした札は次の輪詢でも戻らない。道が選ばれて後端が出さなくなれば消える', () => {
    mount();
    poll([request('s1', 't54'), request('s2', 't60')]);
    fireEvent.click(screen.getAllByTestId('no-id-cue-later')[0]);
    poll([request('s1', 't54'), request('s2', 't60')]);
    expect(screen.getAllByTestId('no-id-cue-card').map((c) => c.getAttribute('data-session-id'))).toEqual(['s2']);
    poll([]);
    expect(screen.queryByTestId('no-id-cue-card')).toBeNull();
  });
});

describe('F8 の順: 署名 → 証明書がない → 印刷待ち', () => {
  it('署名が届いていれば署名が先', () => {
    mount();
    poll([request('s1', 't54')], { arrivals: [{ sessionId: 's9', pcTabKey: 't60', plateNo: '60', submittedAt: '2026-10-17T10:40:00' }] });
    fireEvent.keyDown(window, { key: 'F8' });
    expect(useSlipTabStore.getState().activeTabId).toBe('t60');
  });

  it('証明書がないタブが印刷待ちより先。札は跳んでも残る（道を選ぶまで）', () => {
    mount();
    usePrintCueStore.setState({ byTab: { t60: 'waiting' } });
    poll([request('s1', 't54')]);
    fireEvent.keyDown(window, { key: 'F8' });
    expect(useSlipTabStore.getState().activeTabId).toBe('t54');
    expect(screen.getAllByTestId('no-id-cue-card')).toHaveLength(1);
  });
});
