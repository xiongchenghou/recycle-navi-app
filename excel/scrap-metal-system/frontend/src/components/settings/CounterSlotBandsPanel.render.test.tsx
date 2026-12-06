// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterSlotBandsPanel from './CounterSlotBandsPanel';

/* 明細待ちスロットの金額の段（D 草稿 v1 MiowF8St1Up4MLyw9juCcp） */
const api = vi.hoisted(() => ({ fetchSlotSettings: vi.fn(), saveSlotSettings: vi.fn() }));
vi.mock('../../api/counterSlotSettings', () => api);
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, v?: Record<string, unknown>) => (v ? `${key}${JSON.stringify(v)}` : key) }),
}));

const loaded = { enabled: true, kgPerTruck: 420, bands: [{ fromYen: 0, normalRatePct: 7, colaRatePct: 3 }, { fromYen: 5000, normalRatePct: 0, colaRatePct: 10 }] };
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset());
  api.fetchSlotSettings.mockResolvedValue(loaded);
});
afterEach(cleanup);

const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

describe('明細待ちスロットの金額の段', () => {
  it('🔴 0 円の段は金額も×も押せない・2 段目以降の普通は「0 円の段だけ」・N / 20 段・最後は上限なし', async () => {
    render(<CounterSlotBandsPanel />);
    await screen.findByTestId('slot-bands-panel');
    expect((screen.getByTestId('slot-band-from-0') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('slot-band-del-0') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('slot-band-normal-1')).toBeNull();
    expect(screen.getByTestId('slot-band-normal-off-1')).toBeTruthy();
    expect(screen.getByTestId('slot-bands-count').textContent).toContain('"count":2');
    expect(screen.getByTestId('slot-band-to-1').textContent).toBe('counterSlotBands.toOpen');
    expect(screen.getByTestId('slot-band-msg-0').textContent).toContain('"normal":7,"cola":3,"miss":90');
    expect((screen.getByTestId('slot-bands-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('🔴 誤りは赤・行の文が誤りに差し替わり・保存は押せない（下の行は増えない）', async () => {
    render(<CounterSlotBandsPanel />);
    await screen.findByTestId('slot-bands-panel');
    fireEvent.click(screen.getByTestId('slot-bands-add'));
    expect(screen.getByTestId('slot-band-row-2')).toBeTruthy();
    type('slot-band-from-2', '3,000');
    type('slot-band-cola-2', '120');
    expect(screen.getByTestId('slot-band-from-2').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByTestId('slot-band-msg-2').textContent).toContain('counterSlotBands.err.fromNotAbove');
    expect(screen.getByTestId('slot-bands-status').textContent).toBe('counterSlotBands.status.invalid');
    expect((screen.getByTestId('slot-bands-save') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('slot-bands-grid').querySelectorAll('[data-testid^="slot-band-row-"]')).toHaveLength(3);
  });

  it('🔴 保存は段を丸ごと・開関は画面の値・kgPerTruck は読んだまま送り、結果は保存の左の枠に出す', async () => {
    api.saveSlotSettings.mockImplementation(async (body) => body);
    render(<CounterSlotBandsPanel />);
    await screen.findByTestId('slot-bands-panel');
    fireEvent.click(screen.getByTestId('slot-bands-enabled'));
    fireEvent.click(screen.getByTestId('slot-bands-add'));
    type('slot-band-from-2', '３００００');
    type('slot-band-cola-2', '20');
    expect(screen.getByTestId('slot-bands-status').textContent).toBe('counterSlotBands.status.dirty');
    fireEvent.click(screen.getByTestId('slot-bands-save'));
    await waitFor(() => expect(screen.getByTestId('slot-bands-status').textContent).toContain('counterSlotBands.status.saved'));
    expect(api.saveSlotSettings).toHaveBeenCalledWith({ enabled: false, kgPerTruck: 420, bands: [
      { fromYen: 0, normalRatePct: 7, colaRatePct: 3 }, { fromYen: 5000, normalRatePct: 0, colaRatePct: 10 },
      { fromYen: 30000, normalRatePct: 0, colaRatePct: 20 }] });
    expect(screen.getByTestId('slot-bands-status').textContent).toContain('"count":3');
  });

  it('🔴 サーバが断ったら日本語の文をそのまま枠に出し、打った表は残す', async () => {
    api.saveSlotSettings.mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { message: '段は 20 までです' } } });
    render(<CounterSlotBandsPanel />);
    await screen.findByTestId('slot-bands-panel');
    type('slot-band-cola-1', '15');
    fireEvent.click(screen.getByTestId('slot-bands-save'));
    await waitFor(() => expect(screen.getByTestId('slot-bands-status').textContent).toContain('段は 20 までです'));
    expect((screen.getByTestId('slot-band-cola-1') as HTMLInputElement).value).toBe('15');
  });

  it('変更を取り消すと読んだ値へ戻る・×で段を消せる', async () => {
    render(<CounterSlotBandsPanel />);
    await screen.findByTestId('slot-bands-panel');
    fireEvent.click(screen.getByTestId('slot-band-del-1'));
    expect(screen.queryByTestId('slot-band-row-1')).toBeNull();
    fireEvent.click(screen.getByTestId('slot-bands-undo'));
    expect(screen.getByTestId('slot-band-row-1')).toBeTruthy();
    expect(screen.getByTestId('slot-bands-status').textContent).toBe('');
  });
});
