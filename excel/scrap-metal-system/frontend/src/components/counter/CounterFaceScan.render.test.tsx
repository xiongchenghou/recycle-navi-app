// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CounterFaceLookupFrame, CounterFaceLookupState } from '../../api/counterAgent';
import { I18nContext, type I18nContextValue } from '../../i18n/LanguageProvider';
import { translate, type TranslateParams, type TranslationKey } from '../../i18n';
import type { Locale } from '../../i18n/types';
import CounterFaceScan from './CounterFaceScan';
import CounterFaceScanView, { type CounterFaceScanViewProps } from './CounterFaceScanView';

/**
 * 「顔で探す」iPad の顔読み取りの頁を実際に描いて押す（大王 2026-11-23）。
 * 実機の前面カメラはここでは触れないので、カメラと後端は偽物。守るのは約束のほう:
 * - PC が押したらすぐカメラを開いて読み取りの頁（大王 2026-11-25・318① を改める）。開いている間の「やめる」は断り
 * - 自動で開けない・返事が無いときは「はじめる」へ退く（探索は終わらせない）。押して開けなければ「カメラが使えない」（理由は例外の名前だけ）
 * - 読み取りの頁を離れたらカメラを閉じる
 * - 1 枚ずつ送り、直してほしい所を出し、撮れたら 撮れました → 照らし合わせ → ありがとうございました
 */
const api = vi.hoisted(() => ({
  poll: vi.fn(), signal: vi.fn(), frame: vi.fn(),
}));
vi.mock('../../api/counterAgent', async (orig) => ({
  ...(await orig<typeof import('../../api/counterAgent')>()),
  getCounterCredential: () => 'key',
  agentFaceLookupPoll: api.poll,
  agentFaceLookupSignal: api.signal,
  agentFaceLookupFrame: api.frame,
}));

const hang = () => new Promise<never>(() => {});
const state = (stage: string, id: string | null = 'L1'): CounterFaceLookupState => ({ id, stage, alignSeconds: 20 } as CounterFaceLookupState);

function fakeCamera() {
  const track = { readyState: 'live', stop: vi.fn(() => { track.readyState = 'ended'; }) };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  return { track, stream };
}

function setCamera(getUserMedia: (...args: unknown[]) => Promise<MediaStream>) {
  const spy = vi.fn(getUserMedia);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: spy } });
  return spy;
}

const screenOf = (root: HTMLElement) => root.querySelector('[data-testid="face-scan-page"]')?.getAttribute('data-face-scan-screen') ?? null;
const press = (root: HTMLElement, action: string) => {
  const button = root.querySelector<HTMLButtonElement>(`[data-face-scan-action="${action}"]`);
  if (!button) throw new Error(`釦 ${action} が無い`);
  fireEvent.click(button);
};

beforeEach(() => {
  api.poll.mockReset(); api.signal.mockReset(); api.frame.mockReset();
  // 最初の問い合わせだけ「探索あり・案内の頁」。以後は長い poll が返らない（＝何も変わらない）
  api.poll.mockImplementationOnce(() => Promise.resolve(state('WAITING'))).mockImplementation(hang);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('CounterFaceScan（iPad の顔読み取りの頁）', () => {
  it('探索が無ければ何も描かない', async () => {
    api.poll.mockReset();
    api.poll.mockImplementationOnce(() => Promise.resolve({})).mockImplementation(hang);
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(api.poll).toHaveBeenCalled());
    expect(screenOf(container)).toBeNull();
  });

  const refused = () => Promise.reject(Object.assign(new Error('利用者が断った（この本文は送らない）'), { name: 'NotAllowedError' }));

  it('🔴 自動で開けなければ「はじめる」へ退き、画面で言う。探索は終わらせない（CAMERA_FAILED を送らない）。「使わない」で断れる', async () => {
    const camera = setCamera(refused);
    api.signal.mockResolvedValue(state('DECLINED'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(screenOf(container)).toBe('intro'));
    expect(api.signal).not.toHaveBeenCalled();
    expect((['ja-JP', 'zh-CN', 'en-US'] as Locale[]).map((l) => translate(l, 'counterTablet.faceScan.intro.autoFailed')))
      .toContain(container.querySelector('[data-face-scan-auto-failed]')?.textContent);
    // 同じ探索で二度は自動で試さない
    await new Promise(r => setTimeout(r, 50));
    expect(camera).toHaveBeenCalledTimes(1);

    press(container, 'decline');
    await waitFor(() => expect(screenOf(container)).toBe('declined'));
    expect(api.signal).toHaveBeenCalledTimes(1);
    expect(api.signal).toHaveBeenCalledWith('L1', 'DECLINE', undefined);
    expect(camera).toHaveBeenCalledTimes(1);
  });

  it('押しても開かなければ「始めた」とは言わず、理由の名前だけ送って係員の案内へ', async () => {
    setCamera(refused);
    api.signal.mockResolvedValue(state('CAMERA_FAILED'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(screenOf(container)).toBe('intro'));
    press(container, 'start');
    await waitFor(() => expect(screenOf(container)).toBe('camera'));
    expect(api.signal).toHaveBeenCalledTimes(1);
    expect(api.signal).toHaveBeenCalledWith('L1', 'CAMERA_FAILED', 'NotAllowedError');
  });

  it('自動の返事が無いまま 2 秒たてば「はじめる」が出て、押せば新しく開く。後から開いた方は閉じる', async () => {
    const late = fakeCamera(); const fresh = fakeCamera();
    let answerLate: (s: MediaStream) => void = () => {};
    const camera = setCamera(() => Promise.resolve(fresh.stream));
    camera.mockImplementationOnce(() => new Promise(resolve => { answerLate = resolve; }));
    api.signal.mockResolvedValue(state('ALIGNING'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(camera).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screenOf(container)).toBe('intro'), { timeout: 3_500 });
    press(container, 'start');
    await waitFor(() => expect(api.signal).toHaveBeenCalledWith('L1', 'BEGIN', 'center.none'));
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    expect(camera).toHaveBeenCalledTimes(2);
    answerLate(late.stream);
    await waitFor(() => expect(late.track.stop).toHaveBeenCalled());
    expect(fresh.track.stop).not.toHaveBeenCalled();
  }, 8_000);

  it('🔴 カメラが開く前の「やめる」は断り。後から開いたカメラは閉じ、「始めた」とは言わない', async () => {
    const { track, stream } = fakeCamera();
    let open: (s: MediaStream) => void = () => {};
    setCamera(() => new Promise(resolve => { open = resolve; }));
    api.signal.mockResolvedValue(state('DECLINED'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    press(container, 'quit');
    await waitFor(() => expect(screenOf(container)).toBe('declined'));
    open(stream);
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(api.signal.mock.calls.map(c => c[1])).toEqual(['DECLINE']);
  });

  it('🔴 断りが後端へ届かなくても、後から開いたカメラで勝手に始めない（「はじめる」の頁へ退く）', async () => {
    const { track, stream } = fakeCamera();
    let open: (s: MediaStream) => void = () => {};
    setCamera(() => new Promise(resolve => { open = resolve; }));
    api.signal.mockRejectedValue(new Error('offline'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    press(container, 'quit');
    await waitFor(() => expect(api.signal).toHaveBeenCalledTimes(1));
    await new Promise(r => setTimeout(r, 20));
    open(stream);
    await waitFor(() => expect(screenOf(container)).toBe('intro'));
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(api.signal.mock.calls.map(c => c[1])).toEqual(['DECLINE']);
  });

  it('「始めた」が届かなければカメラを閉じて「はじめる」へ退く', async () => {
    const { track, stream } = fakeCamera();
    setCamera(() => Promise.resolve(stream));
    api.signal.mockRejectedValue(new Error('offline'));
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(screenOf(container)).toBe('intro'));
    expect(track.stop).toHaveBeenCalled();
  });

  it('頁が無くなった後に開いたカメラは閉じる', async () => {
    const { track, stream } = fakeCamera();
    let open: (s: MediaStream) => void = () => {};
    const camera = setCamera(() => new Promise(resolve => { open = resolve; }));
    const { unmount } = render(<CounterFaceScan />);
    await waitFor(() => expect(camera).toHaveBeenCalled());
    unmount();
    open(stream);
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(api.signal).not.toHaveBeenCalled();
  });

  it('🔴 PC が押したら、何も押さなくてもカメラ → 読み取りの頁（案内の頁は一度も出ない）。「やめる」で撮れませんでしたへ行き、カメラを閉じる。「係員を待つ」で頁を閉じる', async () => {
    const { track, stream } = fakeCamera();
    const camera = setCamera(() => Promise.resolve(stream));
    api.signal.mockImplementation((_id: string, action: string) => Promise.resolve(state(action === 'BEGIN' ? 'ALIGNING' : 'NO_SHOT')));
    const { container } = render(<CounterFaceScan />);
    const seen: Array<string | null> = [];
    const watch = new MutationObserver(() => seen.push(screenOf(container)));
    watch.observe(container, { childList: true, subtree: true, attributes: true });
    await waitFor(() => expect(api.signal).toHaveBeenCalled());
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    expect(seen).toContain('scan');
    expect(seen).not.toContain('intro');
    watch.disconnect();
    expect(camera).toHaveBeenCalledTimes(1);
    expect(camera.mock.calls[0][0]).toMatchObject({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } } });
    // 向きが分からない（jsdom）＝真ん中の頁。合図は輪の位置と角度だけ
    expect(api.signal).toHaveBeenCalledWith('L1', 'BEGIN', 'center.none');
    expect(container.querySelector('[data-testid="face-scan-page"]')?.getAttribute('data-face-scan-layout')).toBe('center');
    expect(container.querySelector('video')).not.toBeNull();
    expect(track.stop).not.toHaveBeenCalled();

    press(container, 'quit');
    await waitFor(() => expect(screenOf(container)).toBe('retry'));
    expect(api.signal).toHaveBeenCalledWith('L1', 'GIVE_UP', undefined);
    await waitFor(() => expect(track.stop).toHaveBeenCalled());

    press(container, 'wait');
    await waitFor(() => expect(screenOf(container)).toBeNull());
  });

  it('1 枚ずつ送り、直す所を出し、撮れたら 撮れました → 照らし合わせ → ありがとうございました（探索が PC で閉じられても最後まで）', async () => {
    const { track, stream } = fakeCamera();
    setCamera(() => Promise.resolve(stream));
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 640 });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 480 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,QUJD');
    api.signal.mockResolvedValue(state('ALIGNING'));
    // 1 枚ごとに、こちらが答えるまで後端は黙っている
    const answers: Array<(v: CounterFaceLookupFrame) => void> = [];
    api.frame.mockImplementation(() => new Promise<CounterFaceLookupFrame>(resolve => { answers.push(resolve); }));
    const answer = async (n: number, v: CounterFaceLookupFrame) => {
      await waitFor(() => expect(api.frame).toHaveBeenCalledTimes(n));
      answers[n - 1](v);
    };
    const good = { one: true, distance: true, front: true, light: true, whole: true };
    // 撮れた後、PC が「見つからない」をすぐ閉じる＝次の問い合わせは「探索なし」
    let releasePoll: (v: unknown) => void = () => {};
    api.poll.mockReset();
    api.poll.mockImplementationOnce(() => Promise.resolve(state('WAITING')))
      .mockImplementationOnce(() => new Promise(resolve => { releasePoll = resolve; }))
      .mockImplementation(() => Promise.resolve({}));

    const { container } = render(<CounterFaceScan />);
    const percent = () => container.querySelector('[data-face-scan-percent]')?.getAttribute('data-face-scan-percent') ?? null;
    // 1 枚目: 合格（2 枚続けば撮る → 半分）
    await answer(1, { stage: 'ALIGNING', verdict: 'OK', ...good });
    await waitFor(() => expect(percent()).toBe('50'));
    expect(api.frame.mock.calls[0].slice(0, 2)).toEqual(['L1', 'QUJD']);
    // 2 枚目: 遠い → 直す所を出し、続きは 0 に戻る
    await answer(2, { stage: 'ALIGNING', verdict: 'FAR', ...good, distance: false });
    await waitFor(() => expect(container.querySelector('[data-face-scan-mood="adjust"]')).not.toBeNull());
    expect(container.querySelector('[data-face-scan-check="distance"]')?.getAttribute('data-state')).toBe('bad');
    expect(container.querySelector('[data-face-scan-check="one"]')?.getAttribute('data-state')).toBe('ok');
    expect(percent()).toBeNull();
    // 3 枚目: 合格し直し → また半分から（前の 1 枚を足さない）
    await answer(3, { stage: 'ALIGNING', verdict: 'OK', ...good });
    await waitFor(() => expect(percent()).toBe('50'));
    // 4 枚目: 撮れた
    await answer(4, { stage: 'MATCHING', verdict: 'OK', ...good });
    await waitFor(() => expect(screenOf(container)).toBe('lock'));
    expect(container.querySelector('[data-face-scan-shot]')?.getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    releasePoll({});
    await waitFor(() => expect(screenOf(container)).toBe('match'), { timeout: 3_000 });
    await waitFor(() => expect(screenOf(container)).toBe('done'), { timeout: 5_000 });
    // 撮れた後は 1 枚も送らない
    expect(api.frame).toHaveBeenCalledTimes(4);
  }, 15_000);
});

describe('CounterFaceScan・輪をカメラの側へ（大王 2026-11-24）', () => {
  const setOrientation = (deg: number | undefined) =>
    Object.defineProperty(window, 'orientation', { configurable: true, value: deg });
  afterEach(() => { delete (window as { orientation?: number }).orientation; });
  const layoutOf = (root: HTMLElement) => root.querySelector('[data-testid="face-scan-page"]')?.getAttribute('data-face-scan-layout') ?? null;

  it('自動: iPad を右へ回した向き（-90）なら輪は右・見出しは「右のカメラ」・「はじめる」に右と角度を添える', async () => {
    setOrientation(-90);
    setCamera(() => Promise.resolve(fakeCamera().stream));
    api.poll.mockReset();
    api.poll.mockImplementationOnce(() => Promise.resolve({ ...state('WAITING'), cameraSide: 'AUTO' })).mockImplementation(hang);
    api.signal.mockImplementation(() => Promise.resolve({ ...state('ALIGNING'), cameraSide: 'AUTO' }));
    api.frame.mockImplementation(hang);
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(api.signal).toHaveBeenCalled());
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    expect(api.signal).toHaveBeenCalledWith('L1', 'BEGIN', 'right.o-90');
    expect(layoutOf(container)).toBe('right');
    expect(container.querySelector('[data-face-scan-camera-mark]')?.getAttribute('data-face-scan-camera-mark')).toBe('right');
    // iPad の言語は端末に依る（jsdom では zh）。どの言語でも「右のカメラ」の句であること
    expect((['ja-JP', 'zh-CN', 'en-US'] as Locale[]).map((l) => translate(l, 'counterTablet.faceScan.scan.lookRight')))
      .toContain(container.querySelector('[data-face-scan-head]')?.textContent);
  });

  it('設定が先: 会社設定が「左」なら向きに関係なく左', async () => {
    setOrientation(-90);
    setCamera(() => Promise.resolve(fakeCamera().stream));
    api.poll.mockReset();
    api.poll.mockImplementationOnce(() => Promise.resolve({ ...state('WAITING'), cameraSide: 'LEFT' })).mockImplementation(hang);
    api.signal.mockImplementation(() => Promise.resolve({ ...state('ALIGNING'), cameraSide: 'LEFT' }));
    api.frame.mockImplementation(hang);
    const { container } = render(<CounterFaceScan />);
    await waitFor(() => expect(api.signal).toHaveBeenCalled());
    await waitFor(() => expect(screenOf(container)).toBe('scan'));
    expect(api.signal).toHaveBeenCalledWith('L1', 'BEGIN', 'left.o-90');
    expect(layoutOf(container)).toBe('left');
    // iPad の言語は端末に依る（jsdom では zh）。どの言語でも「左のカメラ」の句であること
    expect((['ja-JP', 'zh-CN', 'en-US'] as Locale[]).map((l) => translate(l, 'counterTablet.faceScan.scan.lookLeft')))
      .toContain(container.querySelector('[data-face-scan-head]')?.textContent);
  });
});

describe('CounterFaceScanView（見た目）', () => {
  const base: CounterFaceScanViewProps = {
    screen: 'intro', companyName: '見本リサイクル', frame: null, streak: 0, shotUrl: null, busy: false,
    onStart: vi.fn(), onDecline: vi.fn(), onQuit: vi.fn(), onRetry: vi.fn(), onWait: vi.fn(),
  };
  const show = (props: Partial<CounterFaceScanViewProps>, locale: Locale = 'ja-JP', setLocale = vi.fn()) => {
    const i18n: I18nContextValue = { locale, setLocale, t: (key: TranslationKey, params?: TranslateParams) => translate(locale, key, params) };
    return { setLocale, ...render(<I18nContext.Provider value={i18n}><CounterFaceScanView {...base} {...props} /></I18nContext.Provider>) };
  };

  it('9 つの頁が全部描け、押せる釦は頁ごとに決まった物だけ', () => {
    const buttons: Record<string, string[]> = {
      intro: ['start', 'decline'], scan: ['quit'], lock: [], match: [], done: [], retry: ['retry', 'wait'], declined: [], camera: [], failed: [],
    };
    for (const [screen, want] of Object.entries(buttons)) {
      const { container, unmount } = show({ screen: screen as CounterFaceScanViewProps['screen'] });
      expect(screenOf(container), screen).toBe(screen);
      expect([...container.querySelectorAll('[data-face-scan-action]')].map(b => b.getAttribute('data-face-scan-action')), screen).toEqual(want);
      expect(container.querySelector('[data-face-scan-head]')?.textContent?.trim().length, screen).toBeGreaterThan(0);
      // 言語の釦は、どの頁にも 3 つ
      expect(container.querySelectorAll('[data-face-scan-lang]').length, screen).toBe(3);
      unmount();
    }
  });

  it('続けて合格した枚数が大きい数字になる。直す所が出たら 0 に戻して数字を隠す', () => {
    const ok = show({ screen: 'scan', frame: { verdict: 'OK', one: true, distance: true, front: true, light: true, whole: true }, streak: 1 });
    expect(ok.container.querySelector('[data-face-scan-percent]')?.getAttribute('data-face-scan-percent')).toBe('50');
    expect(ok.container.querySelector('[data-face-scan-mood]')?.getAttribute('data-face-scan-mood')).toBe('hold');
    ok.unmount();
    const bad = show({ screen: 'scan', frame: { verdict: 'MASK', one: true, distance: true, front: true, light: true, whole: false }, streak: 0 });
    expect(bad.container.querySelector('[data-face-scan-percent]')).toBeNull();
    expect(bad.container.querySelector('[data-face-scan-head]')?.textContent).toBe('マスク・帽子を外してください');
    expect(bad.container.querySelector('[data-face-scan-check="whole"]')?.getAttribute('data-state')).toBe('bad');
  });

  it('応答待ちの間は釦を押せない／言語の釦は押した言語を伝える', () => {
    const busy = show({ screen: 'intro', busy: true });
    expect([...busy.container.querySelectorAll<HTMLButtonElement>('[data-face-scan-action]')].every(b => b.disabled)).toBe(true);
    busy.unmount();
    const { container, setLocale } = show({ screen: 'done' }, 'zh-CN');
    expect(container.querySelector('[data-face-scan-head]')?.textContent).toBe('谢谢您');
    fireEvent.click(container.querySelector('[data-face-scan-lang="en-US"]')!);
    expect(setLocale).toHaveBeenCalledWith('en-US');
  });
});
