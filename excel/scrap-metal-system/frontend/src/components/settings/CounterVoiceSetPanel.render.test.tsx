// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import * as api from '../../api/counterVoiceCues';
import CounterVoiceSetPanel from './CounterVoiceSetPanel';
import { pickSelectMenu, selectMenuValues } from '../ui/selectMenuTesting';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { VoiceOption, VoiceSetState } from '../../utils/counterVoiceSet';

const OPTIONS: VoiceOption[] = [
  { key: 'bp_bonnie', lang: 'ja', labelJa: 'Bonnie', engine: 'BYTEPLUS', credit: null },
  { key: 'bp_poppy', lang: 'ja', labelJa: 'Poppy', engine: 'BYTEPLUS', credit: null },
  { key: 'vv_metan', lang: 'ja', labelJa: '四国めたん', engine: 'VOICEVOX', credit: 'VOICEVOX:四国めたん' },
  { key: 'vv_sora', lang: 'ja', labelJa: '九州そら', engine: 'VOICEVOX', credit: 'VOICEVOX:九州そら' },
  { key: 'bp_poppy', lang: 'en', labelJa: 'Poppy', engine: 'BYTEPLUS', credit: null },
  { key: 'en_dacey', lang: 'en', labelJa: 'Dacey', engine: 'BYTEPLUS', credit: null },
];
const STATE: VoiceSetState = { guideVoice: 'bp_bonnie', slotVoice: 'bp_poppy', slotVoiceEn: 'bp_poppy', updatedAt: null, updatedBy: null };

/** 样句は vv_sora だけ無い。ほかは SPA の index.html（200・text/html） */
function stubFetch() {
  const have = new Set(['/voice/bp_bonnie/sample-ja.mp3', '/voice/bp_poppy/sample-ja.mp3', '/voice/bp_poppy/sample-en.mp3', '/voice/vv_metan/sample-ja.mp3']);
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    return new Response(null, { status: 200, headers: { 'content-type': have.has(url) ? 'audio/mpeg' : 'text/html' } });
  });
}

const sel = (f: string) => screen.getByTestId(`ocr-voice-set-select-${f}`) as HTMLButtonElement;
const play = (f: string) => screen.getByTestId(`ocr-voice-set-play-${f}`) as HTMLButtonElement;
const save = () => screen.getByTestId('ocr-voice-set-save') as HTMLButtonElement;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
  vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue(STATE);
  vi.spyOn(api, 'fetchVoiceSetOptions').mockResolvedValue(OPTIONS);
  stubFetch();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('会社設定「OCR の声の人」', () => {
  it('下拉はその言葉の声だけ（案内・スロット日本語＝ja 3 人・スロット英語＝en 2 人）', async () => {
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    expect(selectMenuValues(sel('guideVoice'))).toEqual(['bp_bonnie', 'bp_poppy', 'vv_metan', 'vv_sora']);
    expect(selectMenuValues(sel('slotVoice'))).toEqual(['bp_bonnie', 'bp_poppy', 'vv_metan', 'vv_sora']);
    expect(selectMenuValues(sel('slotVoiceEn'))).toEqual(['bp_poppy', 'en_dacey']);
  });

  it('変えた欄だけ送る・保存後に更新時刻と人を出す', async () => {
    vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue({ ...STATE, guideVoice: 'vv_metan' });
    const put = vi.spyOn(api, 'updateVoiceSet').mockResolvedValue({
      ...STATE, guideVoice: 'bp_bonnie', updatedAt: '2026-10-31T14:05:10', updatedBy: 'qaadmin',
    });
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    expect(save().disabled).toBe(true);
    expect(screen.getByTestId('ocr-voice-set-updated').textContent).toContain('まだ変更されていません');
    pickSelectMenu(sel('guideVoice'), 'bp_bonnie');
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(put).toHaveBeenCalledWith({ guideVoice: 'bp_bonnie' }));
    await waitFor(() => expect(screen.getByTestId('ocr-voice-set-updated').textContent).toBe('最終更新 2026-10-31 14:05（qaadmin）'));
    expect(save().disabled).toBe(true);
  });

  it('VOICEVOX の声が保存されていれば「待機画面の右下に出る署名」を添える', async () => {
    vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue({ ...STATE, slotVoice: 'vv_metan' });
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    expect(screen.getByTestId('ocr-voice-set-note-guideVoice').textContent).toBe('');
    await waitFor(() => expect(screen.getByTestId('ocr-voice-set-note-slotVoice').dataset.probe).toBe('ok'));
    expect(screen.getByTestId('ocr-voice-set-note-slotVoice').textContent).toBe('待機画面の右下に「VOICEVOX:四国めたん」と出ます');
  });

  it('🔴 样句が無ければ試聴は灰で「試聴準備中」（toast は出さない）。在れば押せる', async () => {
    const err = vi.spyOn(toast, 'error');
    vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue({ ...STATE, guideVoice: 'vv_sora' });
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    await waitFor(() => expect(play('slotVoice').disabled).toBe(false));
    await waitFor(() => expect(screen.getByTestId('ocr-voice-set-note-guideVoice').dataset.probe).toBe('missing'));
    expect(play('guideVoice').disabled).toBe(true);
    expect(screen.getByTestId('ocr-voice-set-note-guideVoice').textContent).toBe('試聴準備中');
    // 録音が無いのは「まだ」なだけ —— toast で驚かせない
    expect(err).not.toHaveBeenCalled();
  });

  it('🔴 録音の無い声は一覧に残して「録音準備中」・押しても選べない。録音のある声だけ押せる（大王 11-06）', async () => {
    const put = vi.spyOn(api, 'updateVoiceSet');
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    fireEvent.click(sel('guideVoice'));
    const rows = screen.getAllByRole('option');
    const row = (v: string) => rows.find((o) => o.dataset.value === v) as HTMLElement;
    expect(row('bp_bonnie').getAttribute('aria-disabled')).toBeNull();
    expect(row('bp_bonnie').textContent).not.toContain('録音準備中');
    for (const v of ['bp_poppy', 'vv_metan', 'vv_sora']) {
      expect(row(v).getAttribute('aria-disabled')).toBe('true');
      expect(row(v).textContent).toContain('録音準備中');
    }
    fireEvent.click(row('vv_metan'));
    expect(sel('guideVoice').dataset.value).toBe('bp_bonnie');
    expect(save().disabled).toBe(true);
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(sel('guideVoice'));
    // スロットは Poppy だけ（案内の Bonnie はスロットでは録音が無い）
    fireEvent.click(sel('slotVoice'));
    const slotRows = screen.getAllByRole('option');
    expect(slotRows.find((o) => o.dataset.value === 'bp_poppy')?.getAttribute('aria-disabled')).toBeNull();
    expect(slotRows.find((o) => o.dataset.value === 'bp_bonnie')?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sel('slotVoice'));
    fireEvent.click(sel('slotVoiceEn'));
    const enRows = screen.getAllByRole('option');
    expect(enRows.find((o) => o.dataset.value === 'bp_poppy')?.getAttribute('aria-disabled')).toBeNull();
    expect(enRows.find((o) => o.dataset.value === 'en_dacey')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('🔴 すでに録音の無い声が保存されていても勝手に替えない・名前に「録音準備中」を添えて見せる', async () => {
    vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue({ ...STATE, guideVoice: 'vv_metan' });
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    expect(sel('guideVoice').dataset.value).toBe('vv_metan');
    expect(sel('guideVoice').textContent).toContain('四国めたん');
    expect(sel('guideVoice').textContent).toContain('録音準備中');
    expect(save().disabled).toBe(true);
  });

  it('🔴 操作員は見るだけ（下拉も保存も押せない・読むだけの札）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const put = vi.spyOn(api, 'updateVoiceSet');
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    expect(screen.getByTestId('ocr-voice-set-readonly')).toBeTruthy();
    for (const f of ['guideVoice', 'slotVoice', 'slotVoiceEn']) expect(sel(f).disabled).toBe(true);
    expect(save().disabled).toBe(true);
    await act(async () => { fireEvent.click(save()); });
    expect(put).not.toHaveBeenCalled();
    // 試聴は誰でも
    await waitFor(() => expect(play('guideVoice').disabled).toBe(false));
  });

  it('400（声と言葉が合わない）は画面に出し、選んだ値は残す', async () => {
    const err = Object.assign(new Error('bad'), { isAxiosError: true, response: { status: 400, data: { message: '選べない声です: ja' } } });
    vi.spyOn(api, 'fetchVoiceSet').mockResolvedValue({ ...STATE, guideVoice: 'vv_metan' });
    vi.spyOn(api, 'updateVoiceSet').mockRejectedValue(err);
    render(<CounterVoiceSetPanel />);
    await screen.findByTestId('ocr-voice-set-panel');
    pickSelectMenu(sel('guideVoice'), 'bp_bonnie');
    fireEvent.click(save());
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(sel('guideVoice').dataset.value).toBe('bp_bonnie');
  });
});
