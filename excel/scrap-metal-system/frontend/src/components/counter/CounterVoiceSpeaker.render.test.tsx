// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CounterVoiceSpeaker from './CounterVoiceSpeaker';

/* 開単の喇叭（大王 10-28 草稿 v10 PcChip）。架空のお客様だけ */
const api = vi.hoisted(() => ({ fetchVoicePerson: vi.fn(), setVoicePerson: vi.fn() }));
const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock('../../api/counterVoiceFamiliar', () => api);
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

beforeEach(() => { api.fetchVoicePerson.mockReset(); api.setVoicePerson.mockReset(); toastMock.mockReset(); });
afterEach(cleanup);
const btn = () => screen.getByTestId('voice-speaker') as HTMLButtonElement;

describe('開単の喇叭', () => {
  it('🔴 自動の灰の叉を一押しで放声（大王 2026-11-08）。もう一押しで固定の無音へ戻る', async () => {
    api.fetchVoicePerson.mockResolvedValue({ recognized: true, muted: true, mode: 'AUTO' });
    api.setVoicePerson.mockResolvedValueOnce({ recognized: true, muted: false, mode: 'ALWAYS_PLAY', source: 'PC' });
    render(<CounterVoiceSpeaker customerId={9001} />);
    await waitFor(() => expect(btn().dataset.icon).toBe('MUTED'));
    expect(btn().disabled).toBe(false);
    expect(api.fetchVoicePerson).toHaveBeenCalledWith(9001, undefined);
    fireEvent.click(btn());
    await waitFor(() => expect(btn().dataset.icon).toBe('PLAYING'));
    expect(api.setVoicePerson).toHaveBeenCalledWith(9001, undefined, false);
    expect(toastMock).toHaveBeenCalledWith('counterVoiceSpeaker.playingSaved');

    api.setVoicePerson.mockResolvedValueOnce({ recognized: true, muted: true, mode: 'ALWAYS_MUTE', source: 'PC' });
    fireEvent.click(btn());
    await waitFor(() => expect(btn().dataset.icon).toBe('MUTED'));
    expect(api.setVoicePerson).toHaveBeenLastCalledWith(9001, undefined, true);
    expect(btn().title).toBe('counterVoiceSpeaker.silentTitle');
    expect(toastMock).toHaveBeenLastCalledWith('counterVoiceSpeaker.silentSaved');
  });

  it('🔴 法人は渡した司機を切り替える（contactId を一緒に送る）', async () => {
    api.fetchVoicePerson.mockResolvedValue({ recognized: true, muted: false, mode: 'AUTO' });
    api.setVoicePerson.mockResolvedValue({ recognized: true, muted: true, mode: 'ALWAYS_MUTE' });
    render(<CounterVoiceSpeaker customerId={9002} contactId={77} />);
    await waitFor(() => expect(btn().disabled).toBe(false));
    fireEvent.click(btn());
    await waitFor(() => expect(btn().dataset.icon).toBe('MUTED'));
    expect(api.setVoicePerson).toHaveBeenCalledWith(9002, 77, true);
  });

  it('🔴 客が決まっていない・証明書で特定できない人は「今回だけ」で切り替える（人には残さない・大王 2026-11-08）。席は残る（裁定 111）', async () => {
    const onOnceChange = vi.fn().mockResolvedValue(undefined);
    const view = render(<CounterVoiceSpeaker customerId={null} onceMuted={false} onOnceChange={onOnceChange} />);
    expect(btn().disabled).toBe(false);
    expect(btn().dataset.icon).toBe('PLAYING');
    expect(btn().dataset.scope).toBe('ONCE');
    expect(api.fetchVoicePerson).not.toHaveBeenCalled();
    fireEvent.click(btn());
    await waitFor(() => expect(onOnceChange).toHaveBeenCalledWith(true));
    expect(toastMock).toHaveBeenCalledWith('counterVoiceSpeaker.onceSilentSaved');
    expect(api.setVoicePerson).not.toHaveBeenCalled();
    view.rerender(<CounterVoiceSpeaker customerId={null} onceMuted onOnceChange={onOnceChange} />);
    expect(btn().dataset.icon).toBe('MUTED');
    cleanup();

    api.fetchVoicePerson.mockResolvedValue({ recognized: false, muted: false, mode: 'AUTO' });
    render(<CounterVoiceSpeaker customerId={9003} onceMuted onOnceChange={onOnceChange} />);
    await waitFor(() => expect(btn().disabled).toBe(false));
    expect(btn().dataset.icon).toBe('MUTED');
    fireEvent.click(btn());
    await waitFor(() => expect(onOnceChange).toHaveBeenLastCalledWith(false));
    expect(toastMock).toHaveBeenLastCalledWith('counterVoiceSpeaker.oncePlayingSaved');
    expect(api.setVoicePerson).not.toHaveBeenCalled();
  });

  it('今回だけの切り替えが失敗したら、向きは変えずに理由を出す', async () => {
    const onOnceChange = vi.fn().mockRejectedValue(new Error('x'));
    render(<CounterVoiceSpeaker customerId={null} onceMuted={false} onOnceChange={onOnceChange} />);
    fireEvent.click(btn());
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(btn().dataset.icon).toBe('PLAYING');
  });

  it('読み込み中・読めなかった客は押せない（向きが分からないまま切り替えない）', async () => {
    api.fetchVoicePerson.mockRejectedValue(new Error('net'));
    render(<CounterVoiceSpeaker customerId={9006} onceMuted={false} onOnceChange={vi.fn()} />);
    await waitFor(() => expect(btn().dataset.status).toBe('FAILED'));
    expect(btn().disabled).toBe(true);
    expect(screen.getByTestId('voice-speaker-label').textContent).toBe('counterVoiceSpeaker.chipFailed');
  });

  it('🔴 札は字つき・幅 82px 固定（大王 2026-11-08 D 草稿）: 状態が変わっても幅のクラスは同じ（裁定 111）。今回だけ黙らせた時だけ「今回」の小字と点線', async () => {
    const onOnceChange = vi.fn().mockResolvedValue(undefined);
    const view = render(<CounterVoiceSpeaker customerId={null} onceMuted={false} onOnceChange={onOnceChange} />);
    const widthOf = () => btn().className.split(/\s+/).filter(c => /^(w-|h-|px-|min-w|max-w)/.test(c)).sort().join(' ');
    const base = widthOf();
    expect(base).toContain('w-[82px]');
    expect(screen.getByTestId('voice-speaker-label').textContent).toBe('counterVoiceSpeaker.chipPlaying');
    expect(screen.queryByTestId('voice-speaker-sub')).toBeNull();
    expect(btn().className).toContain('border-dashed');
    view.rerender(<CounterVoiceSpeaker customerId={null} onceMuted onOnceChange={onOnceChange} />);
    expect(screen.getByTestId('voice-speaker-label').textContent).toBe('counterVoiceSpeaker.chipOff');
    expect(screen.getByTestId('voice-speaker-sub').textContent).toBe('counterVoiceSpeaker.chipOnce');
    expect(widthOf()).toBe(base);
    cleanup();

    api.fetchVoicePerson.mockResolvedValue({ recognized: true, muted: true, mode: 'AUTO' });
    render(<CounterVoiceSpeaker customerId={9007} />);
    expect(btn().dataset.status).toBe('LOADING');
    expect(widthOf()).toBe(base);
    await waitFor(() => expect(btn().dataset.icon).toBe('MUTED'));
    expect(screen.getByTestId('voice-speaker-label').textContent).toBe('counterVoiceSpeaker.chipMuted');
    expect(screen.queryByTestId('voice-speaker-sub')).toBeNull();
    expect(btn().className).not.toContain('border-dashed');
    expect(widthOf()).toBe(base);
  });

  it('別の客へ替えたら、前の客の向きは出さない（読み直すまで押せない）', async () => {
    api.fetchVoicePerson.mockResolvedValueOnce({ recognized: true, muted: true, mode: 'AUTO' });
    const view = render(<CounterVoiceSpeaker customerId={9004} />);
    await waitFor(() => expect(btn().dataset.icon).toBe('MUTED'));
    api.fetchVoicePerson.mockReturnValueOnce(new Promise(() => {}));
    view.rerender(<CounterVoiceSpeaker customerId={9005} />);
    expect(btn().dataset.status).toBe('LOADING');
    expect(btn().disabled).toBe(true);
  });
});
