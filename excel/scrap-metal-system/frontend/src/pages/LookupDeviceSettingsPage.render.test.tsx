// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LookupDeviceSettingsPage from './LookupDeviceSettingsPage';
import { lookupDeviceAdminApi } from '../api/lookupDevices';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 設定 → 会社しらべ端末（V98）。
 *
 * <ul>
 *   <li>発行したコードの原文は<b>この画面で 1 回だけ</b>見える。閉じたら DOM から消える
 *       （DB にはハッシュしか無いので、二度と出てこない — 画面もそれに合わせる）</li>
 *   <li>停止は 2 段確認（押した端末はその場で開けなくなる不可逆に近い操作）</li>
 *   <li>通路が閉じていれば警告を出す（発行しても端末が使えないことを黙らない）</li>
 * </ul>
 */
vi.mock('../api/lookupDevices', () => ({
  lookupDeviceAdminApi: {
    overview: vi.fn(),
    issueCode: vi.fn(),
    revoke: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const overview = {
  enabled: true,
  devices: [
    {
      id: 7,
      label: '事務所のパソコン',
      activatedAt: '2026-09-16T10:00:00',
      lastSeenAt: '2026-09-16T13:02:00',
      requestCount: 312,
      revokedAt: null,
      revokedBy: null,
      activatedIp: '203.0.113.5',
      lastSeenIp: '203.0.113.9',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Mobile/15E148 Safari/604.1',
      issuedBy: 'makoto',
    },
  ],
  pendingCodes: [
    { id: 3, deviceLabel: 'iPad', issuedBy: 'makoto', issuedAt: '2026-09-16T13:00:00', expiresAt: '2026-09-16T13:15:00' },
  ],
};

beforeEach(() => {
  vi.mocked(lookupDeviceAdminApi.overview).mockResolvedValue({ data: overview } as never);
  vi.mocked(lookupDeviceAdminApi.revoke).mockResolvedValue({ data: undefined } as never);
  useAuthStore.setState({ operatorId: 1, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  return render(<MemoryRouter><LookupDeviceSettingsPage /></MemoryRouter>);
}

describe('LookupDeviceSettingsPage（設定 → 会社しらべ端末）', () => {
  it('一覧: 誰が・どこから・何で繋いだかが出る（大王の裁定 2026-09-16）。コードの原文はどこにも出ない', async () => {
    renderPage();

    expect(await screen.findByText('事務所のパソコン')).toBeTruthy();
    // 🔴 機種は User-Agent からの推定（MAC アドレスはブラウザから取れない）
    expect(screen.getByText(/iPhone・Safari/)).toBeTruthy();
    // 登録した IP・最後に使った IP・回数・コードを出した人
    expect(screen.getByText(/203\.0\.113\.5/)).toBeTruthy();
    expect(screen.getByText(/203\.0\.113\.9/)).toBeTruthy();
    expect(screen.getByText(/312/)).toBeTruthy();
    expect(screen.getByText('makoto')).toBeTruthy();
    expect(screen.getByText('iPad')).toBeTruthy();   // まだ使えるコードの端末名
    expect(screen.queryByText(/KAISHA-/)).toBeNull();
  });

  it('止める・戻す・消す の 3 つが画面から握れる（発行したら終わり、にしない）', async () => {
    renderPage();

    expect(await screen.findByText('事務所のパソコン')).toBeTruthy();
    // 動いている端末には「停止する」と「削除する」。戻す釦は止まっているときだけ
    expect(screen.getByRole('button', { name: '停止する' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '削除する' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '再開する' })).toBeNull();
    expect(screen.getByRole('button', { name: '履歴' })).toBeTruthy();
  });

  it('発行: 端末名を入れて発行するとコードが 1 回だけ出て、閉じると消え、一覧を読み直す', async () => {
    vi.mocked(lookupDeviceAdminApi.issueCode).mockResolvedValue({
      data: { code: 'KAISHA-ABCD-EFGH', deviceLabel: '家のパソコン', expiresAt: '2026-09-16T13:30:00' },
    } as never);
    renderPage();
    await screen.findByText('事務所のパソコン');

    fireEvent.click(screen.getByRole('button', { name: '＋ 登録コードを発行' }));
    fireEvent.change(screen.getByLabelText('端末名'), { target: { value: '家のパソコン' } });
    fireEvent.click(screen.getByRole('button', { name: '発行する' }));

    expect(await screen.findByText('KAISHA-ABCD-EFGH')).toBeTruthy();
    expect(lookupDeviceAdminApi.issueCode).toHaveBeenCalledWith('家のパソコン');
    // 24 時間・何台でも（大王の裁定 2026-09-16。Safari で開き直すたびに発行し直すのは無理だった）
    expect(screen.getByText(/24 時間のあいだ、何台でも/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(screen.queryByText('KAISHA-ABCD-EFGH')).toBeNull());
    expect(vi.mocked(lookupDeviceAdminApi.overview).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('発行: 端末名が空なら API を呼ばずに止める', async () => {
    renderPage();
    await screen.findByText('事務所のパソコン');

    fireEvent.click(screen.getByRole('button', { name: '＋ 登録コードを発行' }));
    fireEvent.click(screen.getByRole('button', { name: '発行する' }));

    expect(lookupDeviceAdminApi.issueCode).not.toHaveBeenCalled();
  });

  it('停止: 確認してから revoke が呼ばれ、一覧を読み直す', async () => {
    renderPage();
    await screen.findByText('事務所のパソコン');

    fireEvent.click(screen.getByRole('button', { name: '停止する' }));
    // 確認ダイアログの確定ボタン（一覧の「停止する」と文言を分けてある）
    fireEvent.click(await screen.findByRole('button', { name: '停止を確定' }));

    await waitFor(() => expect(lookupDeviceAdminApi.revoke).toHaveBeenCalledWith(7));
    await waitFor(() => expect(vi.mocked(lookupDeviceAdminApi.overview).mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('停止済みの端末には停止ボタンが無く、停止済みと分かる', async () => {
    vi.mocked(lookupDeviceAdminApi.overview).mockResolvedValue({
      data: {
        ...overview,
        devices: [{ ...overview.devices[0], revokedAt: '2026-09-17T09:00:00', revokedBy: 'makoto' }],
      },
    } as never);
    renderPage();

    expect(await screen.findByText(/停止済み/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '停止する' })).toBeNull();
  });

  it('通路が閉じていれば（enabled=false）警告を出す', async () => {
    vi.mocked(lookupDeviceAdminApi.overview).mockResolvedValue({ data: { ...overview, enabled: false } } as never);
    renderPage();

    expect(await screen.findByText(/閉じています/)).toBeTruthy();
  });
});
