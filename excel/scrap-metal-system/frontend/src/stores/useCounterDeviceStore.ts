import { create } from 'zustand';
import { keepIfSame } from '../utils/sameContent';
import { getCounterDeviceState, listCounterShifts, type CounterDeviceState } from '../api/counter';
import { perkLotteryOnOf } from '../utils/counterSlot';
import { getOcrTerminalStatus, type OcrTerminalStatus } from '../api/counterTerminals';
import { connectedDispatchCandidate, noConnectedOcrTerminal } from '../utils/counterTerminals';
import { __resetFieldTerminalBannerForTest, refreshFieldTerminalStatus } from './useFieldTerminalBannerStore';
import {
  markCounterDeviceConfirmed,
  readConfirmedCounterDevices,
  readDefaultCounterDevice,
  readDefaultCounterTerminal,
  saveDefaultCounterDevice,
} from '../utils/counterDevices';
import {
  dispatchCandidates,
  dispatchConfirmKey,
  resolveDispatchDevice,
  type DispatchDevice,
  type ShiftForDispatch,
} from '../utils/counterShift';

/** 「どの端末へ送りますか？」に並ぶ平板 1 台 */
export type DispatchCandidate = ShiftForDispatch['devices'][number] & { testMode: boolean };

/**
 * 送る前に操作員へ出す枠（大王 2026-10-19 草稿 v1）。
 * {@code pick} = この PC がまだ平板を選んでいない／{@code confirm} = この PC から初めて送る平板／
 * {@code none} = 営業中なのにつながっている OCR 端末が 0 台（送らない・つなぎ方と今日のコード・大王 2026-10-20 ④）／
 * {@code connected} = {@code none} を出している間に端末がつながった（そのまま渡せる・⑤）
 */
export type DispatchPrompt =
  | { kind: 'pick'; candidates: DispatchCandidate[] }
  | { kind: 'confirm'; device: DispatchCandidate }
  | { kind: 'none' }
  | { kind: 'connected'; device: DispatchCandidate };

/**
 * この PC の既定 iPad が<b>いま送れる状態か</b>を持ち回る帳簿（大王の裁定 2026-09-18・②）。
 *
 * <h2>なぜ要るのか</h2>
 *
 * <p>大王の原話（2026-09-18）:「此时此刻，我并没有在任何网上打开ipad页面，也就是根本
 * 就没有活着的可扫描的进程，为什么还可以点击交给ipad，交给谁呢？」</p>
 *
 * <p>受付端末の登録簿（在る・ACTIVE・期限内）は全部通るのに、その iPad の
 * <b>電源が入っていない</b>ことは誰も見ていなかった。心跳（{@code counter_devices.last_seen_at}）は
 * 列としては最初から在り、iPad が輪詢のたびに書いていた —— <b>読む人が居なかっただけ</b>
 * （`last-hop-never-connected`）。</p>
 *
 * <h2>🔴 なぜ画面（フック）ではなく店に置くのか</h2>
 *
 * <p>伝票タブは<b>全部が同時に DOM に居る</b>（`browser-testing-slipform-quirks`）。
 * フックとして各 `SlipForm` に持たせると、タブを 5 枚開いた人は
 * <b>同じ問いを 5 本の輪詢で</b>投げる。答えは PC ごとに 1 つしか無いので、店に 1 つ置く。</p>
 *
 * <h2>判定そのものは持たない</h2>
 *
 * <p>「何秒音沙汰無しなら離線か」は後端だけが持つ（{@code app.counter.offline-after-seconds}）。
 * ここは<b>後端の答えを運ぶだけ</b> —— 秒数を前端へ配って各自で引き算させると、
 * 釦が灰色になる基準と後端が断る基準が<b>ずれる日が来る</b>
 * （`fix-the-shape-not-the-callsite`）。</p>
 */
interface CounterDeviceStoreState {
  /**
   * 後端の答え。<b>{@code null} =「まだ判らない」</b>（一度も答えが来ていない・通信が落ちた）。
   *
   * <p>🔴 判らないことを「駄目」に倒さない —— 問い合わせが落ちただけで受付が止まると、
   * 「iPad は目の前で動いているのに釦が灰色」という直しようのない状態になる。
   * 最終判断は後端が持っている（離線なら 409 で断る）。</p>
   */
  state: CounterDeviceState | null;
  apply: (state: CounterDeviceState | null) => void;
  /**
   * この PC の「iPad へ渡す」の送り先（V123・BOARD #66）。今日の回から {@link resolveDispatchDevice} が決める。
   * {@code null} = 送り先が決まっていない（回が無い・平板が居ない・🔴 この PC がまだ選んでいない —— 2026-10-19 から自分では選ばない）。
   * 🔴 端末 id は回ごとに変わるので、localStorage の既定 id をそのまま送り先にしない。
   */
  dispatch: DispatchDevice | null;
  setDispatch: (dispatch: DispatchDevice | null) => void;
  /** 選ぶ枠に並べる平板（テストの回に平板が居ればそちらだけ）。空 = 今日の受付がまだ始まっていない */
  candidates: DispatchCandidate[];
  /** この PC が一度でも送った端末（{@code dispatchConfirmKey}・{@code readConfirmedCounterDevices}）。無い端末は「新」 */
  confirmed: string[];
  /** いま出している枠。null = 出していない */
  prompt: DispatchPrompt | null;
  /**
   * 営業の回が開いているか（開単頁の青い帯「営業開始」・大王 2026-10-19 草稿 v2）。
   * {@code null} = まだ判らない（読めない・権限が無い）—— 判らないうちは帯を出さない。
   */
  liveOpen: boolean | null;
  /** この PC の利用者のテストの回が開いているか（開いていれば黄色の帯は出さない・テストは自分のコードを持つ） */
  testOpen: boolean;
  /**
   * 明細待ちスロットの開関（「今日の受付」の問いに載って来る・10 秒ごと）。{@code null} = まだ判らない。
   * {@code SlotPrizeDriver} が、false の間は当たりの問いを打たない（裁定 243・2026-11-18）
   */
  slotOn: boolean | null;
  /**
   * OCR 端末の状況と帯の 6 桁（後端 {@code GET /counter/terminals/ocr-status}・大王 2026-10-20）。
   * 営業中だけ訊く。{@code null} = まだ判らない・読めなかった（帯を出さない）。
   */
  terminalStatus: OcrTerminalStatus | null;
  /** 黄色の帯が出ていた後につながった端末の名前（緑の帯「つながりました」・5 秒で消える） */
  justConnected: string | null;
}

export const useCounterDeviceStore = create<CounterDeviceStoreState>((set, get) => ({
  state: null,
  // 10 秒ごとの巡回で中身が同じなら書かない（購読している開単頁が静置でも描き直されないように）
  apply: (state) => { if (keepIfSame(get().state, state) !== get().state) set({ state }); },
  dispatch: null,
  setDispatch: (dispatch) => { if (keepIfSame(get().dispatch, dispatch) !== get().dispatch) set({ dispatch }); },
  candidates: [],
  confirmed: readConfirmedCounterDevices(),
  prompt: null,
  liveOpen: null,
  testOpen: false,
  slotOn: null,
  terminalStatus: null,
  justConnected: null,
}));

/* ══════════════════ 送る前の確かめ（大王 2026-10-19 草稿 v1） ══════════════════ */

/** 開いている枠の答えを待っている人たち。2 か所から同時に呼ばれても枠は 1 つ */
let waiting: Array<(deviceId: string | null) => void> = [];

/**
 * 「OCR へ渡す」を押した直後に呼ぶ。送ってよい平板の行 id を返す（やめた・並ぶ平板が無ければ null）。
 * 🔴 大王 2026-10-19 ③「PC は送り先を覚え、その端末へ初めて送るときだけ確かめる」。
 *
 * <ul>
 *   <li>この PC が選んでいて、一度でも送った端末 → そのまま（登録端末は翌日もそのまま）</li>
 *   <li>選んでいるが、この PC から初めて送る端末 → 確かめの枠（別のネットワーク・今日だけなら黄色）</li>
 *   <li>選んでいない → 「どの端末へ送りますか？」。🔴 1 台しか居なくても 1 回は押させる。
 *       選んだことが初めの確かめを兼ね、この PC に覚える</li>
 * </ul>
 */
export function ensureDispatchReady(): Promise<string | null> {
  const state = useCounterDeviceStore.getState();
  const { dispatch, candidates, confirmed, prompt } = state;
  // 🔴 営業中なのにつながっている端末が 0 台 → 送らない。つなぎ方と今日のコードの枠（大王 2026-10-20 ④）。
  //    つながれば枠が「つながりました」に変わり、そこで押せば送る
  const noTerminal = noConnectedOcrTerminal(state);
  if (!noTerminal && dispatch && confirmed.includes(dispatchConfirmKey(dispatch))) return Promise.resolve(dispatch.deviceId);
  if (!prompt) {
    if (noTerminal) {
      useCounterDeviceStore.setState({ prompt: { kind: 'none' } });
    } else if (dispatch) {
      const device = candidates.find((d) => d.id === dispatch.deviceId)
        ?? { id: dispatch.deviceId, testMode: dispatch.testMode, registeredTerminalId: dispatch.terminalId ?? null };
      useCounterDeviceStore.setState({ prompt: { kind: 'confirm', device } });
    } else if (candidates.length > 0) {
      useCounterDeviceStore.setState({ prompt: { kind: 'pick', candidates } });
    } else {
      return Promise.resolve(null);
    }
  }
  return new Promise((resolve) => { waiting.push(resolve); });
}

/** 枠の答え。{@code null} = やめた */
export function answerDispatchPrompt(deviceId: string | null): void {
  const { prompt, candidates } = useCounterDeviceStore.getState();
  if (!prompt) return;
  let answer: string | null = null;
  // 「つながりました」で押した平板は、選んだことが初めの確かめを兼ねる（pick と同じ・端末の名前が枠に出ている）
  const picking = prompt.kind === 'pick' || prompt.kind === 'connected';
  if (deviceId && prompt.kind !== 'none') {
    const device = prompt.kind === 'pick'
      ? prompt.candidates.find((d) => d.id === deviceId) ?? candidates.find((d) => d.id === deviceId)
      : prompt.device.id === deviceId ? prompt.device : undefined;
    if (device) {
      if (picking) {
        saveDefaultCounterDevice(device.id, device.registeredTerminalId ?? null);
        useCounterDeviceStore.getState().setDispatch({ deviceId: device.id, testMode: device.testMode,
          terminalId: device.registeredTerminalId ?? null });
      }
      markCounterDeviceConfirmed(dispatchConfirmKey(device));
      answer = device.id;
    }
  }
  useCounterDeviceStore.setState({ prompt: null, confirmed: readConfirmedCounterDevices() });
  const resolvers = waiting;
  waiting = [];
  for (const resolve of resolvers) resolve(answer);
  // 選び直した平板の状態をすぐ訊く（10 秒待たせない）
  if (answer && picking) void tick();
}

/**
 * 「今日の受付」の画面で「この PC から送る」を押した（確かめを兼ねる）。
 * 送り先と既定を替え、初めの確かめも済ませる。
 */
export function chooseDispatchDevice(device: { id: string; registeredTerminalId?: string | null; testMode: boolean }): void {
  saveDefaultCounterDevice(device.id, device.registeredTerminalId ?? null);
  markCounterDeviceConfirmed(dispatchConfirmKey(device));
  useCounterDeviceStore.setState({
    dispatch: { deviceId: device.id, testMode: device.testMode, terminalId: device.registeredTerminalId ?? null },
    confirmed: readConfirmedCounterDevices(),
  });
  void tick();
}

/** いまの送り先の端末 id（callback の中で読む用。購読しない） */
export function currentDispatchDeviceId(): string | null {
  return useCounterDeviceStore.getState().dispatch?.deviceId ?? null;
}

/* ══════════════════════════════════════════════════════════════════
   常駐ドライバ
   ══════════════════════════════════════════════════════════════════ */

/**
 * 輪詢の間隔。
 *
 * <p>離線と見なすまでの秒数（後端の既定 40 秒）より<b>十分短く</b>取る ——
 * 長いと「iPad を開いたのに釦がまだ灰色」の待ち時間になる。逆に短くしても
 * 判定そのものは速くならない（心跳は長ポーリングの待ち始めにしか打たれない）ので、
 * ここを 1〜2 秒まで詰める意味は無い。</p>
 */
const POLL_INTERVAL_MS = 10_000;

/** 走っている輪詢。二重に張らないための番人（モジュール変数 — 再描画を誘発しない） */
let timer: number | null = null;

/**
 * この PC の既定 iPad の状態を追い続ける。<b>App のマウントで 1 回だけ</b>呼ぶ。
 *
 * <p>手本は {@code startIdScanDriver} —— 普通の関数なので {@code PinGate} の手が届かない。</p>
 *
 * @returns 止める関数
 */
export function startCounterDeviceDriver(): () => void {
  if (timer != null) return () => {};

  void tick();
  timer = window.setInterval(() => { void pollTick(); }, POLL_INTERVAL_MS);
  return () => {
    if (timer != null) window.clearInterval(timer);
    timer = null;
  };
}

/** 今すぐ訊き直す（「今日の受付」で開始・終了を押した直後。10 秒待たせない） */
export function refreshCounterDispatch(): Promise<void> {
  return tick();
}

/**
 * 走っている巡回（答え待ちを含む）。<b>同時に 1 本だけ</b>（UX-029・2026-11-23）。
 *
 * <p>夜中に鍵の期限が切れると、回の問い合わせが 401 → 入り直しの小窓待ちで止まる。以前は 10 秒ごと
 * （隠れた標签では 1 分ごと）に新しい巡回を積み、朝入り直した瞬間に数百本の連鎖が一斉に走って、
 * HTTP/1.1 の 6 本の接続を塞いでいた。</p>
 */
let running: Promise<void> | null = null;
/** 走っている最中に「今すぐ訊き直す」が来た —— 終わった後にもう 1 回だけ回す（何回来ても 1 回） */
let rerun: Promise<void> | null = null;

/** 定時の巡回: 前の巡回がまだ走っていれば今回は飛ばす（次の 10 秒で拾う） */
function pollTick(): Promise<void> {
  return running ?? tick();
}

/** 今すぐ訊く: 走っていなければ回す。走っていれば、その後に 1 回だけ回す（押した後の状態を取り逃がさない） */
function tick(): Promise<void> {
  if (!running) {
    running = runTick().finally(() => { running = null; });
    return running;
  }
  if (!rerun) {
    rerun = running.catch(() => {}).then(() => { rerun = null; return tick(); });
  }
  return rerun;
}

async function runTick(): Promise<void> {
  let liveOpen: boolean | null = null;
  try {
    const shifts = await listCounterShifts();
    const savedTerminal = readDefaultCounterTerminal();
    const dispatch = resolveDispatchDevice(shifts, { deviceId: readDefaultCounterDevice(), terminalId: savedTerminal });
    // 登録端末で見つけた（行が変わった）ら、次は行 id で当たるよう覚え直す
    if (dispatch && dispatch.deviceId !== readDefaultCounterDevice()) saveDefaultCounterDevice(dispatch.deviceId, savedTerminal);
    const pool = dispatchCandidates(shifts);
    liveOpen = shifts.some((s) => s.mode === 'LIVE');
    const prev = useCounterDeviceStore.getState();
    const next = {
      candidates: keepIfSame(prev.candidates, pool ? pool.devices.map((d) => ({ ...d, testMode: pool.testMode })) : []),
      confirmed: keepIfSame(prev.confirmed, readConfirmedCounterDevices()),
      liveOpen,
      testOpen: shifts.some((s) => s.mode === 'TEST'),
      slotOn: perkLotteryOnOf(shifts),
    };
    if (next.candidates !== prev.candidates || next.confirmed !== prev.confirmed
      || next.liveOpen !== prev.liveOpen || next.testOpen !== prev.testOpen || next.slotOn !== prev.slotOn) {
      useCounterDeviceStore.setState(next);
    }
    useCounterDeviceStore.getState().setDispatch(dispatch);
  } catch {
    // 回が引けなかった（通信・権限）。前に判っていた送り先を捨てない —— 最終判断は後端（回が閉じていれば断る）
  }
  await refreshReadiness();
  // 帯の状況は送り先の状態の<b>後</b>に訊く（遅い・落ちた問いで「OCR へ渡す」の釦の状態を待たせない）。
  // 回が引けなかったときは前の状況のまま
  if (liveOpen != null) {
    await refreshTerminalStatus(liveOpen);
    // 外場の帯（草稿 v1）は OCR の後。外場の問いが遅れても OCR の帯・送り先を待たせない
    await refreshFieldTerminalStatus(liveOpen, useCounterDeviceStore.getState().testOpen);
  }
}

async function refreshReadiness(): Promise<void> {
  const deviceId = currentDispatchDeviceId();
  if (deviceId == null) {
    // 「今日の受付がまだ始まっていない（送り先が無い）」は<b>手元で判る事実</b>。
    // 端末の状態を訊きに行く意味が無い（答えも同じ UNKNOWN）
    useCounterDeviceStore.getState().apply({ readiness: 'UNKNOWN' });
    return;
  }
  try {
    useCounterDeviceStore.getState().apply(await getCounterDeviceState(deviceId));
  } catch {
    // 🔴 通信が落ちただけで釦を塞がない。「判らない」へ戻す
    //    （`guard-must-offer-an-exit`。後端が最終判断を持っている）
    useCounterDeviceStore.getState().apply(null);
  }
}

/** 緑の帯「つながりました」を出しておく時間（草稿 v2 ⑤） */
export const JUST_CONNECTED_MS = 5_000;
let justConnectedTimer: number | null = null;

/**
 * 営業中だけ OCR 端末の状況を訊く（大王 2026-10-20）。営業前・読めないときは null（帯を出さない）。
 * 黄色の帯が出ていた後につながったら緑の帯を 5 秒、案内の枠が出ていれば「つながりました」に替える。
 */
async function refreshTerminalStatus(liveOpen: boolean): Promise<void> {
  const before = useCounterDeviceStore.getState();
  const wasNone = noConnectedOcrTerminal(before);
  let terminalStatus: OcrTerminalStatus | null = null;
  if (liveOpen) {
    try {
      terminalStatus = await getOcrTerminalStatus();
    } catch {
      terminalStatus = null;
    }
  }
  terminalStatus = keepIfSame(before.terminalStatus, terminalStatus);
  if (terminalStatus !== before.terminalStatus) useCounterDeviceStore.setState({ terminalStatus });
  const after = useCounterDeviceStore.getState();
  if (noConnectedOcrTerminal(after)) {
    clearJustConnected();
    return;
  }
  const first = terminalStatus?.connected[0];
  if (wasNone && first) {
    clearJustConnected();
    useCounterDeviceStore.setState({ justConnected: first.name });
    justConnectedTimer = window.setTimeout(() => {
      justConnectedTimer = null;
      useCounterDeviceStore.setState({ justConnected: null });
    }, JUST_CONNECTED_MS);
  }
  if (after.prompt?.kind === 'none' && terminalStatus) {
    const device = connectedDispatchCandidate(terminalStatus.connected, after.candidates);
    if (device) useCounterDeviceStore.setState({ prompt: { kind: 'connected', device } });
  }
}

function clearJustConnected(): void {
  if (justConnectedTimer != null) window.clearTimeout(justConnectedTimer);
  justConnectedTimer = null;
  if (useCounterDeviceStore.getState().justConnected != null) useCounterDeviceStore.setState({ justConnected: null });
}

/** テスト用。輪詢の二重防止を跨いで張り直せるようにする */
export function __resetCounterDeviceDriverForTest(): void {
  if (timer != null) window.clearInterval(timer);
  timer = null;
  running = null;
  rerun = null;
  for (const resolve of waiting) resolve(null);
  waiting = [];
  if (justConnectedTimer != null) window.clearTimeout(justConnectedTimer);
  justConnectedTimer = null;
  useCounterDeviceStore.setState({ state: null, dispatch: null, candidates: [], confirmed: [], prompt: null, liveOpen: null,
    testOpen: false, slotOn: null, terminalStatus: null, justConnected: null });
  __resetFieldTerminalBannerForTest();
}
