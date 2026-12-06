// @vitest-environment jsdom
//
// ドライバは window.setInterval / localStorage を使うので jsdom が要る。
// ⚠️ プラグマで**この 1 本だけ**を jsdom にする（既定の node 環境は変えない・このリポジトリの作法）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import appSource from '../App.tsx?raw';

vi.mock('../api/counter', () => ({
  getCounterDeviceState: vi.fn(),
  listCounterShifts: vi.fn(),
}));

// 帯の状況（大王 2026-10-20）は本当の通信へ出さない。ここでは送り先と状態だけを見る
vi.mock('../api/counterTerminals', () => ({ getOcrTerminalStatus: vi.fn().mockResolvedValue(null) }));
import { getCounterDeviceState, listCounterShifts } from '../api/counter';

/**
 * 🔴 jsdom の localStorage は<b>使わない</b>（`counterDevices.test.ts` と同じ実装を置く）。
 *
 * <p>jsdom は opaque origin で走るので localStorage が投げ、
 * {@code readDefaultCounterDevice} の try/catch が握り潰して<b>常に「未選択」</b>に化ける ——
 * つまり「端末を選んでいる」側のテストが全部、理由の判らない緑になる。
 * window（setInterval）は要るので環境は jsdom のまま、この 1 つだけ差し替える。</p>
 */
const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => { mem.clear(); },
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() { return mem.size; },
  } as Storage,
});

import { CONFIRMED_DEVICES_KEY, DEFAULT_DEVICE_KEY, DEFAULT_TERMINAL_KEY } from '../utils/counterDevices';
import {
  startCounterDeviceDriver,
  useCounterDeviceStore,
  __resetCounterDeviceDriverForTest,
  answerDispatchPrompt,
  ensureDispatchReady,
  refreshCounterDispatch,
} from './useCounterDeviceStore';

const ask = getCounterDeviceState as unknown as ReturnType<typeof vi.fn>;
const shifts = listCounterShifts as unknown as ReturnType<typeof vi.fn>;
const DEVICE = '11111111-1111-1111-1111-111111111111';
const TEST_DEVICE = '22222222-2222-2222-2222-222222222222';

/** V123: 送り先は今日の回から決まる。「端末が在る」＝営業の回にこの iPad が入っている */
function liveShiftWith(deviceId: string, mode: 'LIVE' | 'TEST' = 'LIVE') {
  return { id: `shift-${mode}`, mode, code: '482913', openedBy: '架空 太郎', openedAt: '2026-09-27T08:00:00',
    devices: [{ id: deviceId, name: '1 台目' }] };
}

beforeEach(() => {
  __resetCounterDeviceDriverForTest();
  localStorage.clear();
  vi.clearAllMocks();
  shifts.mockResolvedValue([]);
});

/** この PC で平板を選んだ状態にする（2026-10-19 から PC は自分では選ばない） */
function chooseOnThisPc(deviceId: string, terminalId?: string) {
  localStorage.setItem(DEFAULT_DEVICE_KEY, deviceId);
  if (terminalId) localStorage.setItem(DEFAULT_TERMINAL_KEY, terminalId);
}

/** 走らせて、最初の tick（回 → 端末の状態の await 連鎖）が終わるまで待つ。 */
async function runOnce(): Promise<() => void> {
  const stop = startCounterDeviceDriver();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  return stop;
}

describe('🔴 常駐ドライバの置き場所（IdScanDriver と同じ理由）', () => {
  it('CounterDeviceDriver は BrowserRouter の外に在る（頁を移っても張り直されない）', () => {
    const driver = appSource.indexOf('<CounterDeviceDriver');
    const router = appSource.indexOf('<BrowserRouter');
    expect(driver, 'App.tsx に CounterDeviceDriver が無い').toBeGreaterThan(-1);
    expect(router, 'App.tsx に BrowserRouter が無い').toBeGreaterThan(-1);
    // BrowserRouter は閉じタグまで含めて上に在るので、driver が後ろ＝外側
    expect(appSource.indexOf('</BrowserRouter>')).toBeLessThan(driver);
  });
});

describe('🔴 判らないことを「駄目」に倒さない（guard-must-offer-an-exit）', () => {
  /**
   * 🔴 <b>「落ちた後も null のまま」では何も守れない</b>（初期値が null なので断言が空転する ——
   * 実際にこの形で一度書いて、変異検査で飾りだと判った。`fixture-equal-to-fallback-kills-assertion`）。
   * 守りたいのは<b>前の答えを引きずらない</b>こと: 一度 OFFLINE を掴んだまま通信が落ちると、
   * iPad をとっくに開いているのに釦が灰色のまま固まる。
   */
  it('前の答えを引きずらない —— 通信が落ちたら「まだ判らない」へ戻す', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'OFFLINE' });

    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().state?.readiness, '前提').toBe('OFFLINE');
    stop();   // 輪詢だけ止める（掴んだ答えは残る）

    // 次の巡回で通信が落ちる
    ask.mockRejectedValue(new Error('offline'));
    const stop2 = await runOnce();

    expect(useCounterDeviceStore.getState().state).toBeNull();
    stop2();
  });

  it('🔴 陽性対照: 答えが返れば、その答えをそのまま持つ（常に null にする実装では上が意味を失う）',
    async () => {
      chooseOnThisPc(DEVICE);
      shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
      ask.mockResolvedValue({ readiness: 'OFFLINE', deviceName: '受付①' });

      const stop = await runOnce();
      expect(useCounterDeviceStore.getState().state?.readiness).toBe('OFFLINE');
      stop();
    });
});

describe('今日の受付がまだ始まっていない PC（回が無い）', () => {
  it('後端へ訊きに行かない（答えは手元で判る）', async () => {
    const stop = await runOnce();
    expect(ask).not.toHaveBeenCalled();
    expect(useCounterDeviceStore.getState().state?.readiness).toBe('UNKNOWN');
    stop();
  });

  it('🔴 選ばれていれば訊きに行く（陽性対照 —— 常に短絡する実装では上が意味を失う）', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });

    const stop = await runOnce();
    expect(ask).toHaveBeenCalledWith(DEVICE);
    stop();
  });
});

describe('輪詢は 1 本だけ', () => {
  it('二重に張らない —— 伝票タブは全部同時に DOM に居る', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });

    const stop1 = await runOnce();
    const callsAfterFirst = ask.mock.calls.length;
    const stop2 = startCounterDeviceDriver();   // 2 枚目のタブが呼んだつもり
    await Promise.resolve();
    await Promise.resolve();

    // 2 本目は即座に何もしない（最初の tick すら走らない）
    expect(ask.mock.calls.length).toBe(callsAfterFirst);
    stop2();
    stop1();
  });
});

describe('🔴 巡回が答え待ちの間は次の巡回を積まない（UX-029・夜中に期限切れ→朝の一斉送信）', () => {
  it('回の問い合わせが返らないまま 10 秒が何度来ても、問い合わせは 1 本・返った後の連鎖も 1 本', async () => {
    vi.useFakeTimers();
    try {
      chooseOnThisPc(DEVICE);
      let release: (v: unknown) => void = () => {};
      shifts.mockImplementationOnce(() => new Promise(r => { release = r; }));
      shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
      ask.mockResolvedValue({ readiness: 'READY' });
      const stop = startCounterDeviceDriver();
      // 一晩：1 分おき（隠れた標签）に巡回が来る —— 全部最初の答え待ちの後ろ
      await vi.advanceTimersByTimeAsync(10_000 * 60);
      expect(shifts).toHaveBeenCalledTimes(1);
      release([liveShiftWith(DEVICE)]);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(ask).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('「今日の受付」を押した直後の訊き直しは、走っている巡回の後にもう 1 回だけ訊く（古い答えで終わらせない）', async () => {
    chooseOnThisPc(DEVICE);
    let release: (v: unknown) => void = () => {};
    shifts.mockImplementationOnce(() => new Promise(r => { release = r; }));
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const first = refreshCounterDispatch();
    const a = refreshCounterDispatch();
    const b = refreshCounterDispatch();
    release([]);
    await Promise.all([first, a, b]);
    expect(shifts).toHaveBeenCalledTimes(2);
    expect(useCounterDeviceStore.getState().liveOpen).toBe(true);
  });
});

describe('🔴 送り先は今日の回から決まる（V123・BOARD #66）', () => {
  it('自分のテストの回に iPad が居れば、そちらへ（テスト中に本物の iPad へ送らない）', async () => {
    chooseOnThisPc(TEST_DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE), liveShiftWith(TEST_DEVICE, 'TEST')]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().dispatch).toEqual({ deviceId: TEST_DEVICE, testMode: true, terminalId: null });
    expect(ask).toHaveBeenCalledWith(TEST_DEVICE);
    stop();
  });

  it('この PC で選んだ iPad が今日の回に居ればそれを使う', async () => {
    localStorage.setItem(DEFAULT_DEVICE_KEY, TEST_DEVICE);
    shifts.mockResolvedValue([{ ...liveShiftWith(DEVICE), devices: [{ id: DEVICE, name: '1 台目' }, { id: TEST_DEVICE, name: '2 台目' }] }]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    expect(ask).toHaveBeenCalledWith(TEST_DEVICE);
    stop();
  });

  it('回が引けなかった巡回で、前に判っていた送り先を捨てない', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    stop();
    shifts.mockRejectedValue(new Error('offline'));
    const stop2 = await runOnce();
    expect(useCounterDeviceStore.getState().dispatch?.deviceId).toBe(DEVICE);
    stop2();
  });
});

describe('🔴 PC は平板を自分では選ばない・初めて送る平板は確かめる（大王 2026-10-19 草稿 v1）', () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

  it('まだ選んでいない PC は送り先を持たず、選ぶ枠に並べる平板だけ持つ', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().dispatch).toBeNull();
    expect(useCounterDeviceStore.getState().candidates.map((d) => d.id)).toEqual([DEVICE]);
    expect(ask).not.toHaveBeenCalled();
    stop();
  });

  it('並ぶ平板が無ければ枠を出さずに null（今日の受付がまだ始まっていない）', async () => {
    const stop = await runOnce();
    await expect(ensureDispatchReady()).resolves.toBeNull();
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
    stop();
  });

  it('選んでいなければ「どの端末へ送りますか？」—— 1 台しか居なくても 1 回は押させる。選べばそれが送り先になり、覚える', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    const stop = await runOnce();
    const pending = ensureDispatchReady();
    await flush();
    expect(useCounterDeviceStore.getState().prompt?.kind).toBe('pick');
    answerDispatchPrompt(DEVICE);
    await expect(pending).resolves.toBe(DEVICE);
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
    expect(useCounterDeviceStore.getState().dispatch).toEqual({ deviceId: DEVICE, testMode: false, terminalId: null });
    expect(localStorage.getItem(DEFAULT_DEVICE_KEY)).toBe(DEVICE);
    // 選んだことが初めの確かめを兼ねる —— 次からは枠を出さない
    expect(JSON.parse(localStorage.getItem(CONFIRMED_DEVICES_KEY) ?? '[]')).toEqual([DEVICE]);
    await expect(ensureDispatchReady()).resolves.toBe(DEVICE);
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
    stop();
  });

  it('選んであっても、この PC から初めて送る平板は 1 回確かめる。確かめたら次からは出さない', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    const pending = ensureDispatchReady();
    await flush();
    const prompt = useCounterDeviceStore.getState().prompt;
    expect(prompt?.kind).toBe('confirm');
    expect(prompt?.kind === 'confirm' ? prompt.device.id : null).toBe(DEVICE);
    answerDispatchPrompt(DEVICE);
    await expect(pending).resolves.toBe(DEVICE);
    await expect(ensureDispatchReady()).resolves.toBe(DEVICE);
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
    stop();
  });

  it('やめたら送らない・覚えない', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    const stop = await runOnce();
    const pending = ensureDispatchReady();
    await flush();
    answerDispatchPrompt(null);
    await expect(pending).resolves.toBeNull();
    expect(localStorage.getItem(DEFAULT_DEVICE_KEY)).toBeNull();
    expect(localStorage.getItem(CONFIRMED_DEVICES_KEY)).toBeNull();
    stop();
  });

  it('2 か所から同時に呼ばれても枠は 1 つ・答えは両方へ', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    const stop = await runOnce();
    const a = ensureDispatchReady();
    const b = ensureDispatchReady();
    await flush();
    answerDispatchPrompt(DEVICE);
    await expect(a).resolves.toBe(DEVICE);
    await expect(b).resolves.toBe(DEVICE);
    stop();
  });

  it('🔴 翌日（行が変わった）でも同じ登録端末なら見つけて、確かめ直さない（大王 10-19「PC は送り先を覚える・初めてだけ確認」）', async () => {
    chooseOnThisPc('yesterday-row', 'term-a');
    localStorage.setItem(CONFIRMED_DEVICES_KEY, JSON.stringify(['term-a']));
    shifts.mockResolvedValue([{ ...liveShiftWith(DEVICE), devices: [{ id: DEVICE, name: 'OCR iPad（受付）', registeredTerminalId: 'term-a' }] }]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().dispatch?.deviceId).toBe(DEVICE);
    expect(localStorage.getItem(DEFAULT_DEVICE_KEY)).toBe(DEVICE);
    await expect(ensureDispatchReady()).resolves.toBe(DEVICE);
    expect(useCounterDeviceStore.getState().prompt).toBeNull();
    stop();
  });

  it('🔴 陽性対照: 登録端末でも、この PC がまだ確かめていなければ 1 回確かめ、端末の id で覚える', async () => {
    chooseOnThisPc('yesterday-row', 'term-a');
    shifts.mockResolvedValue([{ ...liveShiftWith(DEVICE), devices: [{ id: DEVICE, name: 'OCR iPad（受付）', registeredTerminalId: 'term-a' }] }]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    const pending = ensureDispatchReady();
    await flush();
    expect(useCounterDeviceStore.getState().prompt?.kind).toBe('confirm');
    answerDispatchPrompt(DEVICE);
    await expect(pending).resolves.toBe(DEVICE);
    expect(JSON.parse(localStorage.getItem(CONFIRMED_DEVICES_KEY) ?? '[]')).toEqual(['term-a']);
    expect(localStorage.getItem(DEFAULT_TERMINAL_KEY)).toBe('term-a');
    stop();
  });
});

describe('liveOpen — 開単頁の青い帯「営業開始」（大王 2026-10-19 草稿 v2 ③）', () => {
  it('営業の回が無ければ false（帯を出す）・テストの回だけでも false', async () => {
    shifts.mockResolvedValue([liveShiftWith(TEST_DEVICE, 'TEST')]);
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().liveOpen).toBe(false);
    stop();
  });

  it('営業の回が開いていれば true（帯を出さない）', async () => {
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().liveOpen).toBe(true);
    stop();
  });

  it('🔴 回に載って来たスロットの開関を持つ（切れていれば false・PC の当たりの札が聞かなくなる）', async () => {
    shifts.mockResolvedValue([{ ...liveShiftWith(DEVICE), perkLotteryOn: false }]);
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().slotOn).toBe(false);
    stop();
    shifts.mockResolvedValue([{ ...liveShiftWith(DEVICE), perkLotteryOn: true }]);
    const stop2 = await runOnce();
    expect(useCounterDeviceStore.getState().slotOn).toBe(true);
    stop2();
  });

  it('回が読めなければ null のまま（判らないうちは操作員を急かさない）', async () => {
    shifts.mockRejectedValue(new Error('403'));
    const stop = await runOnce();
    expect(useCounterDeviceStore.getState().liveOpen).toBeNull();
    stop();
  });
});

describe('🔴 10 秒ごとの巡回で何も変わっていなければ store を書かない（性能体検：静置で描き直さない）', () => {
  async function settle() { for (let i = 0; i < 8; i++) await Promise.resolve(); }

  it('回が無い PC：2 回目の巡回で購読者へ 1 度も知らせない', async () => {
    const stop = await runOnce();
    await settle();
    const before = useCounterDeviceStore.getState();
    let notified = 0;
    const unsub = useCounterDeviceStore.subscribe(() => { notified++; });
    await refreshCounterDispatch();
    await settle();
    unsub();
    const after = useCounterDeviceStore.getState();
    expect(after.state).toBe(before.state);
    expect(after.candidates).toBe(before.candidates);
    expect(after.confirmed).toBe(before.confirmed);
    expect(notified).toBe(0);
    stop();
  });

  it('営業中で平板を選んでいる PC：同じ答えなら state・dispatch・candidates の参照を変えない', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY', companyChecks: { a: 1 } });
    const stop = await runOnce();
    await settle();
    const before = useCounterDeviceStore.getState();
    expect(before.dispatch?.deviceId).toBe(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY', companyChecks: { a: 1 } });
    let notified = 0;
    const unsub = useCounterDeviceStore.subscribe(() => { notified++; });
    await refreshCounterDispatch();
    await settle();
    unsub();
    const after = useCounterDeviceStore.getState();
    expect(after.state).toBe(before.state);
    expect(after.dispatch).toBe(before.dispatch);
    expect(after.candidates).toBe(before.candidates);
    expect(notified).toBe(0);
    stop();
  });

  it('陽性対照：答えが変われば書く', async () => {
    chooseOnThisPc(DEVICE);
    shifts.mockResolvedValue([liveShiftWith(DEVICE)]);
    ask.mockResolvedValue({ readiness: 'READY' });
    const stop = await runOnce();
    await settle();
    ask.mockResolvedValue({ readiness: 'OFFLINE' });
    await refreshCounterDispatch();
    await settle();
    expect(useCounterDeviceStore.getState().state?.readiness).toBe('OFFLINE');
    stop();
  });
});
