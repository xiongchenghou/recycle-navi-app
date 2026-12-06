// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterVoiceFamiliarPanel from './CounterVoiceFamiliarPanel';
import { useAuthStore } from '../../stores/useAuthStore';

/* 熟客一覧（大王 10-28 草稿 v10 FamiliarList）。氏名はすべて見本 */
const api = vi.hoisted(() => ({
  fetchVoiceFamiliarSettings: vi.fn(), updateVoiceFamiliarSettings: vi.fn(), fetchAllVoicePeople: vi.fn(), bulkVoicePeople: vi.fn(),
}));
vi.mock('../../api/counterVoiceFamiliar', () => api);
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, v?: Record<string, unknown>) => (v ? `${key}${JSON.stringify(v)}` : key) }),
}));

const people = [
  { personKind: 'CUSTOMER', personId: 1, name: '見本 太郎', visits: 5, mode: 'AUTO', muted: true, lastVisitAt: '2026-10-29T10:00:00', plates: ['1234', '5678'] },
  { personKind: 'CUSTOMER', personId: 2, name: '見本 花子', visits: 1, mode: 'AUTO', muted: false, lastStuck: true },
  { personKind: 'CONTACT', personId: 3, name: '運転 一郎', companyName: '見本金属株式会社', visits: 4, mode: 'ALWAYS_MUTE', muted: true },
];
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset());
  api.fetchVoiceFamiliarSettings.mockResolvedValue({ enabled: true, windowDays: 60, minVisits: 3, idleDays: 90 });
  api.fetchAllVoicePeople.mockResolvedValue(people);
  api.bulkVoicePeople.mockResolvedValue(2);
});
afterEach(cleanup);
const as = (role: 'ADMIN' | 'OPERATOR') => useAuthStore.setState({ role } as never);

describe('熟客一覧', () => {
  it('🔴 札に件数（自動は今の判定で熟練／通常）・札と検索で絞る・列は 8 つ（車号つき）', async () => {
    as('ADMIN');
    render(<CounterVoiceFamiliarPanel />);
    await screen.findByTestId('voice-familiar-panel');
    expect(screen.getByTestId('voice-familiar-pill-ALL').textContent).toContain('3');
    expect(screen.getByTestId('voice-familiar-pill-AUTO_QUIET').textContent).toContain('1');
    expect(screen.getByTestId('voice-familiar-pill-ALWAYS_MUTE').textContent).toContain('1');
    expect(screen.getByTestId('voice-familiar-table').querySelectorAll('thead th')).toHaveLength(8);
    expect(screen.getByTestId('voice-familiar-plates-CUSTOMER:1').textContent).toBe('1234・5678');
    expect(screen.getByTestId('voice-familiar-plates-CUSTOMER:2').textContent).toBe('—');
    fireEvent.change(screen.getByTestId('voice-familiar-search'), { target: { value: '５６' } });
    expect(screen.getByTestId('voice-familiar-table').querySelectorAll('tbody tr')).toHaveLength(1);
    expect(screen.getByTestId('voice-familiar-row-CUSTOMER:1')).toBeTruthy();
    fireEvent.change(screen.getByTestId('voice-familiar-search'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('voice-familiar-pill-AUTO_NORMAL'));
    expect(screen.getByTestId('voice-familiar-table').querySelectorAll('tbody tr')).toHaveLength(1);
    expect(screen.getByTestId('voice-familiar-row-CUSTOMER:2')).toBeTruthy();
    fireEvent.click(screen.getByTestId('voice-familiar-pill-ALL'));
    fireEvent.change(screen.getByTestId('voice-familiar-search'), { target: { value: '見本金属' } });
    expect(screen.getByTestId('voice-familiar-table').querySelectorAll('tbody tr')).toHaveLength(1);
    expect(within(screen.getByTestId('voice-familiar-row-CONTACT:3')).getByText('counterVoiceFamiliar.kind.contact{"company":"見本金属株式会社"}')).toBeTruthy();
  });

  it('🔴 管理者: 全選択は見えている行だけ・「N 件を選択中」・一括で選んだ人だけ送る', async () => {
    as('ADMIN');
    render(<CounterVoiceFamiliarPanel />);
    await screen.findByTestId('voice-familiar-panel');
    fireEvent.click(screen.getByTestId('voice-familiar-pill-AUTO_QUIET'));
    fireEvent.click(screen.getByTestId('voice-familiar-pill-ALL'));
    fireEvent.change(screen.getByTestId('voice-familiar-search'), { target: { value: '見本' } });
    fireEvent.click(screen.getByTestId('voice-familiar-select-all'));
    expect(screen.getByTestId('voice-familiar-picked').textContent).toBe('counterVoiceFamiliar.picked{"count":3}');
    fireEvent.change(screen.getByTestId('voice-familiar-search'), { target: { value: '花子' } });
    expect(screen.getByTestId('voice-familiar-picked').textContent).toBe('counterVoiceFamiliar.picked{"count":1}');
    fireEvent.click(screen.getByTestId('voice-familiar-bulk-AUTO'));
    await waitFor(() => expect(api.bulkVoicePeople).toHaveBeenCalledWith([{ personKind: 'CUSTOMER', personId: 2 }], 'AUTO'));
  });

  it('🔴 操作員は見るだけ: 一括・全選択・保存の釦が無く、勾選も設定も押せない', async () => {
    as('OPERATOR');
    render(<CounterVoiceFamiliarPanel />);
    await screen.findByTestId('voice-familiar-panel');
    expect(screen.queryByTestId('voice-familiar-bulk-ALWAYS_MUTE')).toBeNull();
    expect(screen.queryByTestId('voice-familiar-select-all')).toBeNull();
    expect(screen.queryByTestId('voice-familiar-save')).toBeNull();
    expect((screen.getByTestId('voice-familiar-enabled') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('voice-familiar-window') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('voice-familiar-idle') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('voice-familiar-idle') as HTMLInputElement).value).toBe('90');
    const box = screen.getByTestId('voice-familiar-row-CUSTOMER:1').querySelector('input') as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(screen.getByTestId('voice-familiar-footer')).toBeTruthy();
  });

  it('設定: 範囲外（期間 1〜365・回数 1〜100・あいた日数 1〜365）は保存できない。直して保存すると送る', async () => {
    as('ADMIN');
    api.updateVoiceFamiliarSettings.mockResolvedValue({ enabled: true, windowDays: 90, minVisits: 3, idleDays: 30 });
    render(<CounterVoiceFamiliarPanel />);
    await screen.findByTestId('voice-familiar-panel');
    const save = () => screen.getByTestId('voice-familiar-save') as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByTestId('voice-familiar-window'), { target: { value: '400' } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByTestId('voice-familiar-window'), { target: { value: '90' } });
    expect(save().disabled).toBe(false);
    fireEvent.change(screen.getByTestId('voice-familiar-idle'), { target: { value: '0' } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByTestId('voice-familiar-idle'), { target: { value: '30' } });
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(api.updateVoiceFamiliarSettings).toHaveBeenCalledWith({ enabled: true, windowDays: 90, minVisits: 3, idleDays: 30 }));
  });

  it('🔴 あいた日数だけ変えても保存できる（dirty に入っている）', async () => {
    as('ADMIN');
    api.updateVoiceFamiliarSettings.mockResolvedValue({ enabled: true, windowDays: 60, minVisits: 3, idleDays: 120 });
    render(<CounterVoiceFamiliarPanel />);
    await screen.findByTestId('voice-familiar-panel');
    fireEvent.change(screen.getByTestId('voice-familiar-idle'), { target: { value: '120' } });
    const save = screen.getByTestId('voice-familiar-save') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(api.updateVoiceFamiliarSettings).toHaveBeenCalledWith({ enabled: true, windowDays: 60, minVisits: 3, idleDays: 120 }));
  });
});
