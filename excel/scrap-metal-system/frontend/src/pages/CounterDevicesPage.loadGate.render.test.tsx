// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';

const list = vi.hoisted(() => vi.fn());
const revoke = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', () => ({
  listCounterDevices: (...args: unknown[]) => list(...args),
  deleteCounterDevice: (...args: unknown[]) => del(...args),
  updateCounterIdleMinutes: vi.fn(),
  revokeCounterDevice: (...args: unknown[]) => revoke(...args),
}));
vi.mock('../components/counter/StrandedIntakePanel', () => ({ default: () => null }));
vi.mock('../components/counter/CounterDeviceOccupancy', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import CounterDevicesPage from './CounterDevicesPage';

function deferred<T>() {
  let resolve!: (v: T) => void; let reject!: (e?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const page = () => render(<MemoryRouter><CounterDevicesPage /></MemoryRouter>);

beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/** 最高指示 111 ④: 設定の欠けの横幅は、一覧と一緒に一度で画く（先に一覧の枠を画いて後から上に差し込まない） */
describe('受付端末の頁は要求が返るまで骨架', () => {
  it('返る前は骨架だけ、返ったら横幅と一覧が同時に出る', async () => {
    const pending = deferred<{ devices: never[]; pepperConfigured: boolean }>();
    list.mockReturnValue(pending.promise);
    page();
    expect(screen.getByTestId('counter-devices-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('counter-pepper-missing')).toBeNull();
    expect(screen.queryByTestId('counter-device-empty')).toBeNull();
    await act(async () => { pending.resolve({ devices: [], pepperConfigured: false }); });
    expect(screen.queryByTestId('counter-devices-skeleton')).toBeNull();
    expect(screen.getByTestId('counter-pepper-missing')).toBeTruthy();
    expect(screen.getByTestId('counter-device-empty')).toBeTruthy();
  });

  it('取得の失敗は横幅の場所に再確認つきで出し、「端末なし」とは言わない', async () => {
    list.mockRejectedValue(new Error('offline'));
    page();
    expect(await screen.findByTestId('counter-devices-load-failed')).toBeTruthy();
    expect(screen.getByTestId('counter-device-load-failed')).toBeTruthy();
    expect(screen.queryByTestId('counter-device-empty')).toBeNull();
  });

  it('画いた後の再読込の失敗は toast だけで、横幅を流れへ差し込まない（A 査読 #1058）', async () => {
    list.mockResolvedValueOnce({ devices: [{ id: 'd1', deviceName: '受付1', status: 'ACTIVE' }], pepperConfigured: true });
    revoke.mockResolvedValue(undefined);
    page();
    const btn = await screen.findByRole('button', { name: '無効にする' });
    list.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(btn);
    // 素の window.confirm ではなく画面の確認窓（/evolve v1 F1）。押すまで何も送らない
    expect(revoke).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '無効にする' })); });
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('counter-devices-load-failed')).toBeNull();
  });
});

/** 削除は取り消せない —— 確認窓で押すまで送らない・送っている間はキャンセルで閉じない（A 査読 #1292 ②） */
describe('受付端末の削除は確認窓を通す', () => {
  const revoked = { id: 'd9', deviceName: '受付9', status: 'REVOKED' };

  it('削除釦は確認窓を開くだけで、確認するまで送らない・キャンセルなら送らない', async () => {
    list.mockResolvedValue({ devices: [revoked], pepperConfigured: true });
    del.mockResolvedValue('DELETED');
    page();
    fireEvent.click(await screen.findByTestId('counter-device-delete-d9'));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(del).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('counter-device-delete-d9'));
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '削除' })); });
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith('d9');
  });

  it('送っている間はキャンセルで閉じず、返ったら閉じる', async () => {
    list.mockResolvedValue({ devices: [revoked], pepperConfigured: true });
    const pending = deferred<string>();
    del.mockReturnValue(pending.promise);
    page();
    fireEvent.click(await screen.findByTestId('counter-device-delete-d9'));
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '削除' })); });
    const cancel = within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' });
    expect((cancel as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () => { pending.resolve('DELETED'); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
