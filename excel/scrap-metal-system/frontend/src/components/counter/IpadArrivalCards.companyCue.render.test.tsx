// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';
import type { CounterCompanyCheckCue } from '../../api/counter';
import type { SlipTabState } from '../../types';

const chime = vi.hoisted(() => vi.fn(() => 'played'));
const api = vi.hoisted(() => ({ resolve: vi.fn(), ack: vi.fn() }));
vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: chime }));
vi.mock('../../api/counter', async (original) => ({ ...await original<object>(), resolveCounterCompanyCheck: api.resolve, ackCounterCompanyCheck: api.ack }));
vi.mock('../../stores/useCounterDeviceStore', async (original) => ({ ...await original<object>(), refreshCounterDispatch: () => Promise.resolve() }));
import IpadArrivalCards from './IpadArrivalCards';

/** 🔴 PC 側の会社名の確認（大王 2026-10-18 草稿 v2）: 琥珀＝客の「違います」・青＝客が直した（知らせだけ・閉じる 1 つ） */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, name: string, extra: Partial<SlipTabState> = {}): SlipTabState => ({ ...emptyTab, id, customerName: name, ...extra });
const disputed: CounterCompanyCheckCue = { sessionId: 's1', pcTabKey: 't1', plateNo: '1234', state: 'DISPUTED', companyId: 7, name: '株式会社青本', at: '2026-10-19T10:00:00' };
const edited: CounterCompanyCheckCue = { sessionId: 's2', pcTabKey: 't2', plateNo: '5678', state: 'CONFIRMED', companyId: 8,
  name: '株式会社青木', oldName: '株式会社青本', editedByCustomer: true, acked: false, at: '2026-10-19T10:05:00' };

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear() });
  chime.mockClear(); api.resolve.mockReset().mockResolvedValue(undefined); api.ack.mockReset().mockResolvedValue(undefined);
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useSlipTabStore.setState({ tabs: [tab('t1', '株式会社青本'), tab('t2', '株式会社青本'), tab('t3', '株式会社青本', { savedSlipId: 9 })], activeTabId: 't1', initialized: true });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' } });
  useSignedArrivalStore.setState({ cards: [], dismissed: new Set(), soundLocked: false });
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mount = () => render(<MemoryRouter initialEntries={['/history']}><IpadArrivalCards /></MemoryRouter>);
const poll = (cues: CounterCompanyCheckCue[]) => act(() => { useCounterDeviceStore.setState({ state: { readiness: 'READY', companyChecks: cues } }); });

describe('会社名の確認の札（PC）', () => {
  it('違います→琥珀の札・チン 1 回（同じ札で鳴り直さない）', () => {
    mount(); poll([disputed]);
    expect(screen.getByTestId('company-cue-disputed').textContent).toContain('1234');
    expect((screen.getByTestId('company-cue-disputed-input') as HTMLInputElement).value).toBe('株式会社青本');
    expect(chime).toHaveBeenCalledTimes(1);
    poll([{ ...disputed }]); expect(chime).toHaveBeenCalledTimes(1);
  });
  it('直して戻す: 新しい名前を送り、旧名のままの未保存タブを直す・札を下ろす', async () => {
    mount(); poll([disputed]);
    expect((screen.getByTestId('company-cue-fix') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('company-cue-disputed-input'), { target: { value: '株式会社青木' } });
    fireEvent.click(screen.getByTestId('company-cue-fix'));
    await waitFor(() => expect(screen.queryByTestId('company-cue-disputed')).toBeNull());
    expect(api.resolve).toHaveBeenCalledWith('s1', 't1', '株式会社青木');
    expect(useSlipTabStore.getState().tabs.find((x) => x.id === 't1')?.customerName).toBe('株式会社青木');
  });
  it('このままで OK は名前を送らない・失敗したら札を残して理由を出す', async () => {
    api.resolve.mockRejectedValueOnce(new Error('409'));
    mount(); poll([disputed]);
    fireEvent.click(screen.getByTestId('company-cue-ok'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('company-cue-disputed')).toBeTruthy();
    fireEvent.click(screen.getByTestId('company-cue-ok'));
    await waitFor(() => expect(screen.queryByTestId('company-cue-disputed')).toBeNull());
    expect(api.resolve).toHaveBeenLastCalledWith('s1', 't1', undefined);
  });
  it('客が直した→青の札（旧→新）・鳴らさない・閉じるで ack・旧名のままの未保存タブだけ新名へ', async () => {
    mount(); poll([edited]);
    expect(screen.getByTestId('company-cue-edited-names').textContent).toContain('株式会社青本');
    expect(screen.getByTestId('company-cue-edited-names').textContent).toContain('株式会社青木');
    expect(chime).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs.find((x) => x.id === 't2')?.customerName).toBe('株式会社青木');
    expect(useSlipTabStore.getState().tabs.find((x) => x.id === 't1')?.customerName).toBe('株式会社青本');
    fireEvent.click(screen.getByTestId('company-cue-close'));
    await waitFor(() => expect(screen.queryByTestId('company-cue-edited')).toBeNull());
    expect(api.ack).toHaveBeenCalledWith('s2', 't2');
  });
  it('外場の札: 客が直した名前の反映は PC の手直しに数えない・係員が直した名前は数える（#1117・大王問答卡「PC 没手改就只问一次」）', async () => {
    const fw = { workId: 'w1', shiftId: 'f1', returnedAt: 1000 };
    useSlipTabStore.setState({ tabs: [tab('t1', '株式会社青本', { fieldWork: { ...fw } }), tab('t2', '株式会社青本', { fieldWork: { ...fw, workId: 'w2' } })] });
    const of = (id: string) => useSlipTabStore.getState().tabs.find((x) => x.id === id)!;
    mount(); poll([edited]);
    expect(of('t2').customerName).toBe('株式会社青木');
    expect(of('t2').isDirty).toBe(true);
    expect(of('t2').fieldWork?.pcEditedAt).toBeUndefined();
    poll([edited, disputed]);
    fireEvent.change(screen.getByTestId('company-cue-disputed-input'), { target: { value: '株式会社青木' } });
    fireEvent.click(screen.getByTestId('company-cue-fix'));
    await waitFor(() => expect(of('t1').customerName).toBe('株式会社青木'));
    expect(of('t1').fieldWork?.pcEditedAt).toEqual(expect.any(Number));
  });
  it('保存済みのタブ・閉じた札は触らない／出さない', () => {
    mount(); poll([{ ...edited, pcTabKey: 't3' }, { ...edited, sessionId: 's9', acked: true }]);
    expect(useSlipTabStore.getState().tabs.find((x) => x.id === 't3')?.customerName).toBe('株式会社青本');
    expect(screen.getAllByTestId('company-cue-edited')).toHaveLength(1);
  });
});
