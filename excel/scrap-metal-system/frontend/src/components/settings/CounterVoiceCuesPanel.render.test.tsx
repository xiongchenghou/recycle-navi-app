// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from '../../api/counterVoiceCues';
import CounterVoiceCuesPanel from './CounterVoiceCuesPanel';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { COUNTER_VOICE_SWITCH_CUES } from '../../utils/counterVoiceSwitches';

// 句の数は正本（COUNTER_VOICE_SWITCH_CUES）から数える。句を足すたびにここを書き直さない
const N = COUNTER_VOICE_SWITCH_CUES.length;

const state = (disabled: string[]): api.VoiceCueState => ({ disabled, updatedAt: null, updatedBy: null });
const sw = (cue: string) => screen.getByTestId(`ocr-voice-switch-${cue}`) as HTMLButtonElement;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('会社設定「OCR の音声案内」', () => {
  it('一押しでその句だけ保存し、数が変わる', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state([]));
    const put = vi.spyOn(api, 'updateVoiceCues').mockResolvedValue(state(['p16']));
    render(<CounterVoiceCuesPanel />);
    expect((await screen.findByTestId('ocr-voice-cues-count')).textContent).toContain(`${N} 件中 ${N} 件`);
    expect(sw('p16').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw('p16'));
    await waitFor(() => expect(put).toHaveBeenCalledWith({ p16: false }));
    expect(sw('p16').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('ocr-voice-cues-count').textContent).toContain(`${N} 件中 ${N - 1} 件`);
  });

  it('グループの一押し: 1 つでもオフなら全部オンへ', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state(['s2']));
    const put = vi.spyOn(api, 'updateVoiceCues').mockResolvedValue(state([]));
    render(<CounterVoiceCuesPanel />);
    fireEvent.click(await screen.findByTestId('ocr-voice-group-toggle-sale'));
    await waitFor(() => expect(put).toHaveBeenCalledWith({ s1: true, s2: true }));
  });

  it('すべてオフは全句をまとめて送る', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state([]));
    const put = vi.spyOn(api, 'updateVoiceCues').mockResolvedValue(state([]));
    render(<CounterVoiceCuesPanel />);
    fireEvent.click(await screen.findByTestId('ocr-voice-cues-all-off'));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    const sent = put.mock.calls[0][0];
    expect(N).toBeGreaterThanOrEqual(42); // 母数の空転を防ぐ
    expect(Object.keys(sent).sort()).toEqual([...COUNTER_VOICE_SWITCH_CUES].sort());
    expect(Object.values(sent).every((v) => v === false)).toBe(true);
  });

  it('🔴 保存は 1 本ずつ（送っている間は押せない）', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state([]));
    let finish: (v: api.VoiceCueState) => void = () => {};
    const put = vi.spyOn(api, 'updateVoiceCues').mockImplementation(() => new Promise((r) => { finish = r; }));
    render(<CounterVoiceCuesPanel />);
    await screen.findByTestId('ocr-voice-cues-count');
    fireEvent.click(sw('p03'));
    expect(sw('p04').disabled).toBe(true);
    fireEvent.click(sw('p04'));
    expect(put).toHaveBeenCalledTimes(1);
    finish(state(['p03']));
    await waitFor(() => expect(sw('p04').disabled).toBe(false));
  });

  it('🔴 送っている間は一括・グループも押せず、押しても 2 本目を送らない（#962 follow-up）', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state(['p04']));
    let finish: (v: api.VoiceCueState) => void = () => {};
    const put = vi.spyOn(api, 'updateVoiceCues').mockImplementation(() => new Promise((r) => { finish = r; }));
    render(<CounterVoiceCuesPanel />);
    await screen.findByTestId('ocr-voice-cues-count');
    const allOn = screen.getByTestId('ocr-voice-cues-all-on') as HTMLButtonElement;
    const allOff = screen.getByTestId('ocr-voice-cues-all-off') as HTMLButtonElement;
    const group = screen.getByTestId('ocr-voice-group-toggle-sale') as HTMLButtonElement;
    expect([allOn.disabled, allOff.disabled, group.disabled]).toEqual([false, false, false]);
    fireEvent.click(sw('p03'));
    expect([allOn.disabled, allOff.disabled, group.disabled]).toEqual([true, true, true]);
    fireEvent.click(allOff);
    fireEvent.click(allOn);
    fireEvent.click(group);
    expect(put).toHaveBeenCalledTimes(1);
    finish(state(['p03', 'p04']));
    await waitFor(() => expect(allOff.disabled).toBe(false));
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('🔴 保存に失敗したら元へ戻す', async () => {
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state([]));
    vi.spyOn(api, 'updateVoiceCues').mockRejectedValue(new Error('boom'));
    render(<CounterVoiceCuesPanel />);
    await screen.findByTestId('ocr-voice-cues-count');
    fireEvent.click(sw('p03'));
    await waitFor(() => expect(sw('p03').getAttribute('aria-checked')).toBe('true'));
  });

  it('🔴 管理者でなければ見るだけ（開関も一括も押せない）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    vi.spyOn(api, 'fetchVoiceCueState').mockResolvedValue(state(['p18']));
    const put = vi.spyOn(api, 'updateVoiceCues');
    render(<CounterVoiceCuesPanel />);
    expect(await screen.findByTestId('ocr-voice-cues-readonly')).toBeTruthy();
    expect(sw('p18').disabled).toBe(true);
    expect(sw('p18').getAttribute('aria-checked')).toBe('false');
    expect((screen.getByTestId('ocr-voice-cues-all-on') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(sw('p18'));
    expect(put).not.toHaveBeenCalled();
  });

  it('読めなかったら言って、やり直せる', async () => {
    const get = vi.spyOn(api, 'fetchVoiceCueState').mockRejectedValueOnce(new Error('x')).mockResolvedValue(state([]));
    render(<CounterVoiceCuesPanel />);
    fireEvent.click(await screen.findByText('もう一度'));
    expect(await screen.findByTestId('ocr-voice-cues-panel')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(2);
  });
});
