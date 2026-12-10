import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { noteDeviceResponse, probeDeviceLockdown } from '../utils/deviceLockdown';
import type { CounterShiftMode } from '../utils/counterShift';
import type { CounterReceptionMode, CounterStep } from './counter';
import { isCorporateQuick, prepareCounterSession } from '../utils/counterReception';
import { serverMsOf } from './requestId';

/**
 * カウンター受付端末（iPad）が使う通路（V93・便 2）。<b>設備資格 `X-Counter-Key` だけ</b>。
 *
 * <h2>🔴 なぜ `client.ts` を使わないか（3 つとも単独で十分な理由）</h2>
 *
 * <ol>
 *   <li><b>401 で `/login` へ飛ばされる。</b> `client.ts` の応答拦截器は 401 を見ると
 *       token を捨てて `window.location.href = '/login'` する。資格が切れた iPad が
 *       <b>客の目の前でログイン画面を出す</b> —— 客は入れるものを持っていないし、
 *       そこは操作員のログイン口なので、出してはいけない画面でもある。</li>
 *   <li><b>操作員の JWT が乗る。</b> `client.ts` は localStorage の `auth_token` を
 *       無条件で付ける。同じ端末で一度でも操作員がログインしていたら、
 *       iPad が操作員の資格で API を叩けてしまう（B-12 の接口最小化が崩れる）。</li>
 *   <li><b>待ち時間が違う。</b> 長ポーリングは 25 秒抱えられる。共有の実例に
 *       長い timeout を入れると、画面側の全 API がその値を貰う。</li>
 * </ol>
 *
 * <p>だから<b>実例ごと分ける</b>。ここに JWT を付ける仕掛けを足さないこと。</p>
 */

/**
 * 客户端の待ち上限。<b>後端が抱える上限より必ず長く</b>（後端 25 秒 + 余裕 10 秒）。
 *
 * <p>🔴 逆転すると、後端がまだ仕事を渡そうとしている最中に iPad が切る ——
 * その受付は渡す先を失い、iPad からは「押したのに何も出ない」に見える。
 * scanner-agent の `POLL_TIMEOUT_MS`（35 秒 ↔ 後端 25 秒）と同じ対の値。</p>
 */
export const COUNTER_POLL_TIMEOUT_MS = 35_000;

/** 設備資格の置き場。1 台に 1 本。 */
const CREDENTIAL_KEY = 'counter_device_key';

/** 端末の表示名（画面の隅に出して、どの端末か人が判るようにする）。 */
const DEVICE_NAME_KEY = 'counter_device_name';

/** 入った回の種類（V123）。TEST なら右上に「テスト」を出し続ける */
const SHIFT_MODE_KEY = 'counter_shift_mode';

const agent = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: COUNTER_POLL_TIMEOUT_MS,
});

agent.interceptors.request.use((config) => {
  const key = getCounterCredential();
  if (key) config.headers['X-Counter-Key'] = key;
  return config;
});
// ⚠️ 応答拦截器は**付けない**。401 は呼び出し側が「未登録へ戻る」で扱う ——
//    画面遷移を副作用で起こすと、客が入力中に突然待機画面へ飛ぶ経路ができる。
// 緊急ロック（裁定 300）の見張りも拦截器でなく adapter で包む（下の withDeviceLockdownObserving）。

/** 接口 1 回の計時（無感監視 第 4 歩・裁定 302）。URL はここでは名前にしない —— 受け手が白名単で名前に変える */
export interface CounterAgentTiming {
  url: string | undefined;
  baseURL: string | undefined;
  /** 平板が待った全体 */
  ms: number;
  /** そのうち後端（応答頭 X-Server-Ms・読めなければ undefined） */
  serverMs: number | undefined;
  /** 応答の状態。応答が無い（通信が切れた・時間切れ）は 0 */
  status: number;
}
export type CounterAgentTimingSink = (t: CounterAgentTiming) => void;

let timingSink: CounterAgentTimingSink | null = null;

/** 計時の受け手を差し替える（null で外す）。統計の配線（`useCounterUxFlusher`）だけが呼ぶ */
export function setCounterAgentTimingSink(fn: CounterAgentTimingSink | null): void {
  timingSink = fn;
}

function report(config: InternalAxiosRequestConfig, t0: number, headers: unknown, status: number): void {
  try {
    const sink = timingSink;
    if (!sink) return;
    sink({
      url: config.url, baseURL: config.baseURL, ms: Math.max(0, performance.now() - t0),
      serverMs: serverMsOf(headers), status,
    });
  } catch { /* 計時は営業を止めない */ }
}

/**
 * 通信そのもの（adapter）を包んで、待った ms と後端の ms を受け手へ渡す。
 *
 * <p>🔴 <b>応答拦截器ではなく adapter で測る</b> —— 上の「応答拦截器は付けない」を守るため。
 * 応答も失敗もそのまま返す／投げ直す（中身に触らない）。取り消した便（axios の cancel）は数えない。
 * 受け手が投げても要求は止まらない。</p>
 */
export function withCounterAgentTiming(base: AxiosAdapter): AxiosAdapter {
  return async (config) => {
    const t0 = performance.now();
    try {
      const res = await base(config);
      report(config, t0, res.headers, res.status);
      return res;
    } catch (err) {
      try {
        if (!axios.isCancel(err)) {
          const r = (err as { response?: { headers?: unknown; status?: number } } | null)?.response;
          report(config, t0, r?.headers, typeof r?.status === 'number' ? r.status : 0);
        }
      } catch { /* 計時は営業を止めない */ }
      throw err;
    }
  };
}

try {
  agent.defaults.adapter = withCounterAgentTiming(axios.getAdapter(agent.defaults.adapter));
} catch { /* adapter が解決できない環境では計時しない（通信は既定のまま） */ }

/** adapter の段では本文はまだ JSON へ直されていない（文字列のまま）。読めなければ null＝緊急ロックではない */
function bodyOf(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try { return JSON.parse(data); } catch { return null; }
}

/**
 * 緊急ロック（裁定 300）の見張り。通信そのもの（adapter）を包み、応答の状態を書き留めるだけ ——
 * 画面も鍵も触らず、応答も失敗もそのまま返す／投げ直す。423 lockdown で停止画面が被さり、
 * 解けた証拠になる応答（5xx 以外）が来たら外れる（下の画面は外さない＝元の画面へ戻る）。
 * 応答の無い失敗（通信が切れた・時間切れ・取り消し）は status が無いので動かさない。
 */
export function withDeviceLockdownObserving(base: AxiosAdapter): AxiosAdapter {
  return async (config) => {
    try {
      const res = await base(config);
      noteDeviceResponse(res.status, null);
      return res;
    } catch (err) {
      const r = (err as { response?: { status?: number; data?: unknown } } | null)?.response;
      noteDeviceResponse(r?.status, bodyOf(r?.data));
      throw err;
    }
  };
}

try {
  agent.defaults.adapter = withDeviceLockdownObserving(axios.getAdapter(agent.defaults.adapter));
} catch { /* adapter が解決できない環境では見張らない（通信は既定のまま） */ }

/**
 * この実例そのもの。<b>設備資格の通路を新しく作らせないために公開する</b>（便4）。
 *
 * <p>住所の選択肢（`api/postal.ts`）のように、iPad から叩く口が増えるたびに
 * `axios.create` を書くと、上の 3 つの理由（401 で /login へ飛ぶ・操作員の JWT が乗る・
 * 待ち時間が違う）を<b>新しい実例が 1 つずつ踏み直す</b>。使うときはこれを import する。</p>
 */
export const counterAgentClient = agent;

export function getCounterCredential(): string | null {
  try {
    return localStorage.getItem(CREDENTIAL_KEY);
  } catch {
    // プライベートブラウズ等で localStorage が投げる。未登録として扱う
    return null;
  }
}

export function getCounterDeviceName(): string | null {
  try {
    return localStorage.getItem(DEVICE_NAME_KEY);
  } catch {
    return null;
  }
}

export function getCounterShiftMode(): CounterShiftMode | null {
  try {
    const v = localStorage.getItem(SHIFT_MODE_KEY);
    return v === 'TEST' || v === 'LIVE' ? v : null;
  } catch {
    return null;
  }
}

/**
 * 固定端末の入口の応答（V166・大王 2026-10-19 草稿 v2）。{@code status}:
 * <ul>
 *   <li>{@code OPEN} … {@code credential} を以後 {@code X-Counter-Key} に載せる（今日の回の資格）</li>
 *   <li>{@code WAITING} … まだ営業開始されていない（誤りではない。10 秒ごとに聞き直す）</li>
 *   <li>{@code CHOOSE} … 登録のコード／今日だけのコードだった。{@code codeKind} を見て「登録する／今日だけ」を選ばせる</li>
 * </ul>
 * {@code terminalKey} は登録・鍵の作り直しのときだけ返る（平文はこの 1 回だけ）。
 */
export interface CounterEnterResult {
  status: 'OPEN' | 'WAITING' | 'CHOOSE' | string;
  credential?: string | null;
  deviceName?: string | null;
  mode?: CounterShiftMode | null;
  terminalKey?: string | null;
  terminalName?: string | null;
  codeKind?: 'REGISTER' | 'TODAY' | string | null;
  todayOnly?: boolean | null;
}

/** 登録した端末の鍵（1 台に 1 本・営業の回へ毎朝これで入る）。今日の回の資格 {@link CREDENTIAL_KEY} とは別物 */
const TERMINAL_KEY = 'counter_terminal_key';
const TERMINAL_NAME_KEY = 'counter_terminal_name';

export function getCounterTerminalKey(): string | null {
  try { return localStorage.getItem(TERMINAL_KEY); } catch { return null; }
}

export function getCounterTerminalName(): string | null {
  try { return localStorage.getItem(TERMINAL_NAME_KEY); } catch { return null; }
}

export function saveCounterTerminalKey(key: string, name?: string | null): void {
  try {
    localStorage.setItem(TERMINAL_KEY, key);
    if (name) localStorage.setItem(TERMINAL_NAME_KEY, name);
  } catch {
    // 保存できない（Safari のプライベート等）—— 今日は動く。明日はまたコードが要る
  }
}

/** 鍵が断られた（作廃・作り直し）。未登録の顔へ戻る */
export function clearCounterTerminalKey(): void {
  try {
    localStorage.removeItem(TERMINAL_KEY);
    localStorage.removeItem(TERMINAL_NAME_KEY);
  } catch { /* 消せなくても次の照合で弾かれる */ }
}

/**
 * 🔴 登録した端末が鍵で入る（{@code POST /counter-agent/enter}）。知らない鍵・作廃された鍵は 401
 * （{@link isCounterTerminalKeyRejected}）。鍵の外れは総当たりの数に入らない。
 */
export async function enterCounterTerminal(terminalKey: string): Promise<CounterEnterResult> {
  return (await agent.post<CounterEnterResult>('/counter-agent/enter', { terminalKey })).data;
}

/** 6 桁を打った（{@code POST /counter-agent/code}）。違うコードは 404、続けば 429 */
export async function submitCounterCode(code: string): Promise<CounterEnterResult> {
  return (await agent.post<CounterEnterResult>('/counter-agent/code', { code })).data;
}

/** 「この端末を登録する／今日だけ使う」＋名前（{@code POST /counter-agent/enroll}）。同じ名前は 409 */
export async function enrollCounterTerminal(code: string, choice: 'REGISTER' | 'TODAY',
                                            name: string): Promise<CounterEnterResult> {
  return (await agent.post<CounterEnterResult>('/counter-agent/enroll', { code, choice, name })).data;
}

/** 鍵が断られたか（401）。通信の揺れ（応答なし）は含めない —— 揺れで鍵を捨てると毎朝コードが要る */
export function isCounterTerminalKeyRejected(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 401;
}

/** 資格を端末へ保存する（回へ入った直後・1 回だけ）。 */
export function saveCounterCredential(code: string, deviceName?: string | null,
                                      mode?: CounterShiftMode | null): void {
  try {
    localStorage.setItem(CREDENTIAL_KEY, code);
    if (deviceName) localStorage.setItem(DEVICE_NAME_KEY, deviceName);
    if (mode) localStorage.setItem(SHIFT_MODE_KEY, mode);
    else localStorage.removeItem(SHIFT_MODE_KEY);
  } catch {
    // 保存できなくてもその場では動く（毎回読ませ直しになるだけ）
  }
}

/** 資格を捨てる（無効化されたと判った・端末を手放す）。 */
export function clearCounterCredential(): void {
  try {
    localStorage.removeItem(CREDENTIAL_KEY);
    localStorage.removeItem(DEVICE_NAME_KEY);
    localStorage.removeItem(SHIFT_MODE_KEY);
  } catch {
    /* 消せなくても次の照合で弾かれる */
  }
}

/** iPad が受け取る 1 件。<b>顧客を引く能力は持たない</b>（裁定 B-12）。 */
export interface ClaimedCounterSession {
  id: string;
  /** This receipt's server-owned domain; older responses may not expose it. */
  testMode?: boolean | null;
  /** 受付が伝票へ結ばれた（印刷済み）。真なら確認頁の修正を押させない（2026-10-15）。古い後端は返さない */
  printed?: boolean | null;
  receptionMode?: CounterReceptionMode;
  step?: CounterStep;
  /** PC が送った、この 1 回の接客で客に見せてよい内容（JSON 文字列） */
  displayJson?: string;
  consentVersion?: string;
  expiresAt?: string;
}

export interface CounterPollResponse {
  /** 仕事が無ければ null（鍵そのものは常に在る＝後端が `ALWAYS` で書いている） */
  session: ClaimedCounterSession | null;
  deviceName?: string;
  /** PC の受付端末頁で「いま更新」を押された依頼の番号（2026-10-27）。無ければ null／欠落 */
  reloadRequestId?: string | null;
}

/**
 * 長ポーリング。仕事が無ければ後端が最大 25 秒抱えてから空で返す。
 *
 * @param agentNote 端末が名乗る近況（画面の向き・電池など。PII は入れない）
 */
export async function pollCounterSession(agentNote?: string): Promise<CounterPollResponse> {
  const res = await agent.post<CounterPollResponse>('/counter-agent/poll', {
    agentNote: agentNote ?? null,
  });
  return { ...res.data, session: res.data.session ? prepareCounterSession(res.data.session) : null };
}

/** 客が「はい」を押した。<b>この 1 回の接客にしか書けない</b>（端末 id で絞る）。 */
export async function confirmCounterSession(
  sessionId: string,
  submittedJson: string,
  step: CounterStep,
  operatorDocumentChoiceVersion?: string,
  /** 客が署名の前に見た明細の修訂（拆単だけ）。今の修訂と違えばサーバが断る */
  seenDetailsRev?: string,
  /** この後すぐ特典の新版の全面が出て、客はまだ選んでいない。後端が確定と同時に控え、選ぶまで印刷で閉じない */
  perkPending?: boolean
): Promise<void> {
  await agent.post('/counter-agent/confirm', { sessionId, submittedJson, step,
    ...(operatorDocumentChoiceVersion !== undefined ? { operatorDocumentChoiceVersion } : {}),
    ...(seenDetailsRev !== undefined ? { seenDetailsRev } : {}),
    ...(perkPending ? { perkPending } : {}) });
}

/** 客が「私ではありません」を押した（裁定 28-2）。PC が候補一覧へ戻る。 */
/** OCR 平板 v3.2 T3b ③: 客の「証明書がない」—— PC へ知らせるだけ（道は操作員が選ぶ） */
/** @param timeoutMs 長ポーリング用の既定（35 秒）を使わず短く切る（送り直しは `utils/counterNoIdNotice.ts`） */
export async function requestCounterIdExit(sessionId: string, timeoutMs?: number): Promise<void> {
  await agent.post('/counter-agent/id-exit-request', { sessionId }, timeoutMs ? { timeout: timeoutMs } : undefined);
}

/** 平板の今の様子（PC のタブの角標・OCR iPad 流程改版 第②便）。失敗しても客を止めない（呼ぶ側が黙る） */
export async function sendCounterTabletNotice(
  sessionId: string,
  body: { page: string; flags: readonly string[]; plateNotMine: boolean },
  timeoutMs?: number,
): Promise<void> {
  await agent.post('/counter-agent/tablet-notice', { sessionId, ...body }, timeoutMs ? { timeout: timeoutMs } : undefined);
}

export async function rejectCounterSession(sessionId: string, timeoutMs?: number): Promise<void> {
  await agent.post('/counter-agent/reject', { sessionId }, timeoutMs ? { timeout: timeoutMs } : undefined);
}

/** どの段まで進んだかを知らせる（PC の受付条が段の名前だけを出す。中身は出さない）。 */
export async function markCounterStep(
  sessionId: string,
  step: CounterStep,
  /**
   * 🔴 <b>途中でも客の申告を載せられる</b>（大王 2026-09-19）。以前は署名の瞬間
   * （`/confirm`）にしか上がらず、PC は顧客名を得られないまま「明細を送る」が押せず、
   * 客は明細を確認できず署名に辿り着けない —— <b>閉じた死鎖</b>だった。
   *
   * ⚠️ {@code /confirm} は受付を<b>終わらせる</b>（status を COMPLETED にする）ので
   * 途中で呼べない。だから段を進めるこちらへ相乗りさせる。
   */
  submittedJson?: string,
  operatorDocumentChoiceVersion?: string
): Promise<void> {
  await agent.post('/counter-agent/step', { sessionId, step, submittedJson,
    ...(operatorDocumentChoiceVersion !== undefined ? { operatorDocumentChoiceVersion } : {}) });
}

/**
 * 便3: <b>段を動かさずに</b>、客がいま打っている申告だけを控える（停筆 1 秒ごと）。
 *
 * <p>これが無いと、客が打った字は<b>頁を離れる時と署名の時</b>までブラウザの中にしか無い ——
 * 操作員には見えず、iPad が落ちれば消え、前端の差し替えも接客が終わるまで待たされる。</p>
 *
 * <p>⚠️ <b>`/step` を使い回さない。</b>あちらの引数は「これから入る段」で
 * <b>一つ前の段の時刻列</b>へ刻む。段を動かさない目的であちらを呼ぶと、
 * `step` が 3 つ目の意味を持つ。</p>
 */
export async function saveCounterDeclared(sessionId: string, declaredJson: string): Promise<void> {
  await agent.post('/counter-agent/declared', { sessionId, declaredJson });
}

/** 資格が通らなかったか（401/403）。呼び出し側は「未登録」画面へ戻す。 */
export function isCounterCredentialRejected(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  return status === 401 || status === 403;
}

/**
 * 署名が伝票に結び付いた後の書き直しを後端が断ったか（大王 2026-09-26「印刷后禁止重签」）。
 *
 * <p>true のとき、iPad は<b>元の署名のまま</b>明細へ進めばよい（紙に刷られた署名が正）。
 * code で見分ける —— code の無い 409 はふつうの競合で、これと混ぜると別の失敗を「署名済み」と扱ってしまう。</p>
 */
export function isSignatureLocked(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  if (err.response?.status !== 409) return false;
  const data = err.response.data as { code?: unknown } | undefined;
  return data?.code === 'SIGNATURE_LOCKED';
}

/** 客が確認した手入力來源が PC で変更された。旧画面では署名を送らない。 */
export function isCounterManualSourceChanged(err: unknown): boolean {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return false;
  return (err.response.data as { code?: unknown } | undefined)?.code === 'COUNTER_MANUAL_SOURCE_CHANGED';
}

/**
 * 長ポーリングが単に空振りしただけか（タイムアウト・接続断）。
 *
 * <p>これは<b>異常ではない</b> —— すぐ繋ぎ直す。画面にエラーを出さないこと
 * （客の目の前で 25 秒ごとに警告が出る）。</p>
 */
export function isCounterPollIdle(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  return err.code === 'ECONNABORTED' || err.code === 'ERR_NETWORK' || err.response == null;
}

/** 受付がどう終わったか（後端の {@code status} の語）。 */
export type CounterSessionOutcome = 'CANCELLED' | 'SUSPENDED' | 'COMPLETED' | 'EXPIRED' | 'GONE' | string;

/**
 * 客がたったいま台に置いた証件の読み取り結果（便6）。
 *
 * <p>証件の氏名と住所、一意に一致した再来店客の電話・車牌だけが来る。
 * 証件番号・生年月日・有効期限は後端が握ったまま
 * 出さない（裁定 22: 年齢は客に見せない / 裁定 23: 客が見るのは 氏名・住所・電話・
 * 明細・合計 の 5 つ）。<b>ここに項目を足したくなったら、まず裁定を読み直すこと。</b></p>
 *
 * <p>フリガナも来ない —— OCR は読まないし、こちらで自動生成する決まり（裁定 21-2）。</p>
 */
export interface CounterIdDocumentReading {
  /**
   * `NONE` まだ置いていない / `PENDING` 読み取り中 / `DONE` / `FAILED` / `SKIPPED`。
   *
   * <p>iPad はこの語だけで段 3（読み取り中）・段 4（確かめる）・段 5（読めなかった）を
   * 切り替える。⚠️ `DONE` でも氏名が空のことは<b>ある</b>（片側だけ読めた）。
   * 「DONE なら値が在る」と決め打たないこと。</p>
   */
  status: 'NONE' | 'PENDING' | 'DONE' | 'FAILED' | 'SKIPPED' | string;
  name: string | null;
  address: string | null;
  /** Identifies this upload attempt so a late result from a previous scan cannot reappear. */
  intakeId?: number | null;
  /** Fingerprint of this server-owned intake, never inferred from profile fields. */
  intakeSha256?: string | null;
  /** Only after one verified document-name + document-birth-date match in this device's live session (ruling 2026-09-25). */
  returning?: {
    phone: string | null;
    companyPhone: string | null;
    plateRegion: string | null;
    plateClass: string | null;
    plateKana: string | null;
    plateNo: string | null;
    /** 前回答えた職業（V118）。個人だけ・無ければ null。Jackson の non_null で鍵ごと消えることがある */
    occupation?: string | null;
    /** 主档の住所（個人・証件で一意に当たった老客だけ。客が直せる・大王 2026-09-26 問答卡） */
    address?: string | null;
    /** 主档に住所がある（平板には出さない場合も頼まない・v3.2 T2b②） */
    addressOnFile?: boolean;
    /** 最新の申告で住所をとばし、今もどこにも無い → 今回は強く頼む（v3.2 T2b②） */
    addressSkippedLastTime?: boolean;
  } | null;
}

export interface CurrentCounterSession {
  /** 接客中の 1 件。無ければ null */
  session: ClaimedCounterSession | null;
  /**
   * 🔴 <b>渡した {@code knownSessionId} がもう接客中でないときだけ語が入る。</b>
   *
   * <p>これが無い版では「無い」としか判らず、iPad は取消（裁定 4-3）と
   * 一時中断（裁定 62-5a）を区別できなかった —— どちらも黙って何も起きなかった。</p>
   */
  ended: CounterSessionOutcome | null;
  /** 便6: いま接客中の受付に結ばれた写しの読み取り結果。無い便は `status: 'NONE'` */
  idDocument: CounterIdDocumentReading;
  /**
   * 便3 後半: いま受け取った中身の<b>版</b>。次の便でそのまま名乗り返すと、
   * 後端は<b>中身が変わるまで返さない</b>（長ポーリング）。
   *
   * <p>版を持たない後端に当たると `null`。そのときは名乗らないので、
   * 今までどおりの巡回へ<b>黙って落ちる</b>のではなく、
   * 呼ぶ側が「長ポーリングが効いていない」と判る形にしてある
   * （`decideCounterSessionPoll` の `why`）。</p>
   */
  version: string | null;
  /** 印刷が出て秒読み中の残り（ms）。秒読みしていなければ null（裁定 253〔仮番〕） */
  autoCloseInMs?: number | null;
  /** 3-10: 以前にも来た客か（確認頁の挨拶だけ）。客が付いていない・古い後端＝null（「初めて」の句） */
  greetReturning?: boolean | null;
  /** 裁定 280〔仮番〕: 口コミのお願い（FULL＝待つ間に大きく／SMALL＝完了の角に小さく／NONE）。確定の後だけ・古い後端＝null */
  reviewAsk?: CounterReviewAsk | null;
  /** 同上のリンク（FULL / SMALL のときだけ）。QR は端末で作る */
  reviewUrl?: string | null;
  /** 裁定 306〔仮番〕第③便: 価格のお知らせ。確定の後だけ・出さない受付と古い後端＝null */
  priceNotify?: CounterPriceNotify | null;
}

export type CounterReviewAsk = 'FULL' | 'SMALL' | 'NONE';

/** 裁定 306〔仮番〕第③便: 価格のお知らせのカード（ASK）／受取中の札（CHIP）。出さない受付は null（判断は後端の 1 か所） */
export type CounterPriceNotifyMode = 'ASK' | 'CHIP';
export interface CounterPriceNotify {
  /** 状態だけを返す口（スイッチ・読み直し）では null */
  mode: CounterPriceNotifyMode | null;
  /** NONE／ON／OFF／REASK */
  state: string | null;
  /** 送り先（伏せ字 090-****-0123）。携帯でなければ null */
  phoneMasked: string | null;
}

function toPriceNotify(raw: unknown): CounterPriceNotify | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { mode?: unknown; state?: unknown; phoneMasked?: unknown };
  return {
    mode: r.mode === 'ASK' || r.mode === 'CHIP' ? r.mode : null,
    state: typeof r.state === 'string' ? r.state : null,
    phoneMasked: typeof r.phoneMasked === 'string' ? r.phoneMasked : null,
  };
}

/** カードが隠れずに 5 秒載った（受付ごとに 1 回だけ数える・失敗しても営業は止めない＝呼ぶ側は握りつぶす） */
export async function markCounterPriceNotifyShown(sessionId: string): Promise<void> {
  await agent.post('/counter-agent/price-notify-shown', { sessionId }, { timeout: 5000 });
}

/** 客本人がスイッチを押した。返るのは今の状態（書けたかどうかは state で見る） */
export async function setCounterPriceNotify(sessionId: string, on: boolean, textVersion: string): Promise<CounterPriceNotify | null> {
  const { data } = await agent.post('/counter-agent/price-notify', { sessionId, on, textVersion }, { timeout: 8000 });
  return toPriceNotify(data);
}

/** 保存の結果が分からなかったときに 1 回だけ読み直す */
export async function fetchCounterPriceNotifyState(sessionId: string): Promise<CounterPriceNotify | null> {
  const { data } = await agent.post('/counter-agent/price-notify-state', { sessionId }, { timeout: 5000 });
  return toPriceNotify(data);
}

/**
 * 口コミのお願いの大きい画面を 3 秒出した（裁定 280〔仮番〕）。後端は受付ごとに一度だけ数える。
 * 失敗しても営業を止めない（呼ぶ側は握りつぶす）。
 */
export async function markCounterReviewShown(sessionId: string): Promise<void> {
  await agent.post('/counter-agent/review-shown', { sessionId }, { timeout: 5000 });
}

/**
 * 接客中の 1 件を読み直す（引き取らない）。
 *
 * <p>長ポーリングは受付を引き取った時点で止まる（同じ受付を 2 回引き取らないため）。
 * だが接客中も PC は明細を送ってくるので、<b>見せる内容が変わったか</b>を
 * 軽く見に来る口が別に要る。こちらは待たないので素早く返る。</p>
 *
 * <p>🔴 <b>{@code knownSessionId} を渡すこと。</b>渡さないと「その受付がどうなったか」を
 * 後端が答えようがなく、PC の「取消」が iPad に永久に届かない
 * （2026-09-16 まで実際にそうなっていた）。</p>
 */
export async function fetchCurrentCounterSession(
  knownSessionId?: string | null,
  knownVersion?: string | null,
): Promise<CurrentCounterSession> {
  /* 便3 後半: 版を名乗ると後端は<b>中身が変わるまで返さない</b>（長ポーリング）。
     名乗らなければ今までどおり即答するので、後端が古くても壊れない。 */
  const body: { sessionId?: string; knownVersion?: string } = {};
  if (knownSessionId) body.sessionId = knownSessionId;
  if (knownVersion) body.knownVersion = knownVersion;
  const { data } = await agent.post<{
    session: ClaimedCounterSession | null;
    ended: string | null;
    idDocument: CounterIdDocumentReading | null;
    version?: string | null;
    autoCloseInMs?: number | null;
    greetReturning?: boolean | null;
    reviewAsk?: string | null;
    reviewUrl?: string | null;
    priceNotify?: unknown;
  }>('/counter-agent/session', body);
  return {
    session: data.session ? prepareCounterSession(data.session) : null,
    ended: data.ended ?? null,
    autoCloseInMs: data.autoCloseInMs ?? null,
    greetReturning: typeof data.greetReturning === 'boolean' ? data.greetReturning : null,
    reviewAsk: data.reviewAsk === 'FULL' || data.reviewAsk === 'SMALL' || data.reviewAsk === 'NONE' ? data.reviewAsk : null,
    reviewUrl: typeof data.reviewUrl === 'string' && data.reviewUrl.startsWith('https://') ? data.reviewUrl : null,
    priceNotify: toPriceNotify(data.priceNotify),
    // ⚠️ 鍵ごと無い後端（便6 より前の版）と繋がっても壊れないように既定を置く。
    //    ここを `data.idDocument!` にすると、配布の順番次第で iPad が白画面になる
    idDocument: isCorporateQuick(data.session) ? { status: 'NONE', name: null, address: null }
      : data.idDocument ?? { status: 'NONE', name: null, address: null },
    /* 🔴 版を持たない後端（便3 より前）に当たったら null のまま。
       次の便で名乗らない＝今までどおりの巡回に落ちる。**黙って壊れない**のが要点。 */
    version: data.version ?? null,
  };
}

/**
 * 客が台に置いた証件を後端へ渡す（便6）。
 *
 * <p>返るのは預かり id と `PENDING` だけ。<b>読み取りの結果はここでは返らない</b> ——
 * 解析は非同期で数秒〜十数秒かかるので、結果は {@link fetchCurrentCounterSession} の
 * `idDocument` を見に行って受け取る。</p>
 *
 * <p>⚠️ 画像は<b>圧縮してから</b>渡す（3MB 上限）。上限を超えると後端が
 * `IMAGE_TOO_LARGE` で断るが、客の目の前で失敗させる意味が無い。</p>
 */
/** Context fixed when this photo starts; zero means no intake had been attached. */
export interface CounterDocumentSourceContext {
  intakeId:number; sourceVersion:string|null; accountSelectionVersion?:string|null; vehicleVersion?:string|null; testMode?:boolean;
}
export async function uploadCounterIdDocument(payload: {
  sessionId: string;
  side: 'FRONT' | 'BACK';
  mime: 'image/jpeg' | 'image/png';
  imageBase64: string;
  docType?: string | null;
  sourceContext?: CounterDocumentSourceContext;
}): Promise<{ intakeId: number; status: string }> {
  const { data } = await agent.post<{ intakeId: number; status: string }>(
    '/counter-agent/id-document', payload
  );
  return { intakeId: data.intakeId, status: data.status };
}

/**
 * 模擬スキャン（テスト用の受付コードで入った受付だけ）。本文に test の申告を持たない —— 営業の回かどうかは
 * サーバーが受付の test_mode で決め、営業の回は 409 で断る。実際のスキャナも OCR も使わず、合成の証件が読み取り済みで預けられる。
 */
export type CounterTestPersona = 'NEW' | 'RETURNING';

/** 模擬スキャンで「前に来たテストの客」が 1 人も居なかった（409）。先に「新しい客」で 1 回通してもらう */
export function isNoReturningTestCustomer(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 409
    && (err.response.data as { code?: string } | undefined)?.code === 'TEST_SCAN_NO_RETURNING';
}

/** @param persona {@code NEW} ＝初めての客（毎回別の架空の人）／{@code RETURNING} ＝前に来たテストの客（大王 2026-11-02） */
export async function postCounterTestScan(sessionId: string, persona: CounterTestPersona = 'NEW'): Promise<{ intakeId: number; status: string }> {
  const { data } = await agent.post<{ intakeId: number; status: string }>('/counter-agent/test-scan', { sessionId, persona });
  return { intakeId: data.intakeId, status: data.status };
}

/** 客が書いた署名（裁定 15: 筆圧つき）。保存だけ —— 段を進めるのは別の口。 */
export interface CounterSignaturePayload {
  sessionId: string;
  imagePngBase64: string;
  strokeJson: string;
  imageWidth: number;
  imageHeight: number;
  pointCount: number;
  strokeCount: number;
  durationMs: number;
  hasPressure: boolean;
  inputKind: string;
  signedTotal?: number | null;
  displayJson?: string | null;
  /**
   * 🔴 「同意して送信」を押したときに<b>この iPad が出していた</b>同意文案の版（大王 2026-09-26・Q-20260924-05 ②）。
   * 後端はこれと時刻を控え、それが在る申告だけを取消・期限切れで残す。送らないと「同意していない」扱い。
   */
  consentVersion?: string | null;
}

export async function postCounterSignature(payload: CounterSignaturePayload): Promise<void> {
  await agent.post('/counter-agent/signature', payload);
}

/**
 * 販売の「確認＋署名」（大王 2026-10-06 Q-20260926-05）。本人確認の署名とは別の口・別の記録。
 * rev/total は<b>客が見た明細</b>（`display.details`）。PC が直していれば後端が 409 で断る（新しい明細で確認し直す）。
 */
export interface SaleConfirmPayload {
  sessionId: string;
  rev: string;
  total: number;
  imagePngBase64: string;
  imageWidth: number;
  imageHeight: number;
  pointCount: number;
  strokeCount: number;
}

/** 確認が通らなかった理由が「明細が更新された」（409）か。客は新しい明細を見て確認し直す */
export function isSaleConfirmStale(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 409;
}

export async function postSaleDetailConfirmation(payload: SaleConfirmPayload): Promise<void> {
  await agent.post('/counter-agent/detail-confirmation', payload);
}

/**
 * 車牌の「よく使う」分類番号・地域（BOARD #45 後半）。<b>店全体の「最近よく使う」順だけ</b>
 * （客の id を送らない・裁定 B-5）。穴埋めは `rankPlateSuggestions` —— PC と同じ 1 本。
 */
export async function getCounterPlateSuggestions(): Promise<{ classes?: string[]; regions?: string[] }> {
  const res = await agent.get<{ classes?: string[]; regions?: string[] }>('/counter-agent/plate-suggestions');
  return res.data;
}

export interface CounterCompanyChoice { id: number; name: string; address?: string; phone?: string }
export interface CounterPartySelection {
  kind: 'INDIVIDUAL' | 'CORPORATE' | 'SOLE_PROPRIETOR';
  personalCustomerId?: number;
  companyId?: number;
  company?: { name: string; address: string; phone?: string };
  confirmed?: boolean;
  returningPerson?: { phone?: string; occupation?: string; customerId?: number; contactId?: number; source?: 'DOCUMENT' | 'PC_ATTACHED' | 'PLATE_ASSIST' | 'COMPANY_CONTACT' };
  companySelectionRequired?: boolean;
  pendingCompanyName?: string;
  pendingCompanyAddress?: string;
  pendingCompanyPhone?: string;
  person?: { name?: string; address?: string; phone?: string; occupation?: string; age?: string };
}
export interface CounterRegistrationState {
  companies: CounterCompanyChoice[];
  selection?: CounterPartySelection;
  declared?: { name?: string; address?: string; phone?: string; occupation?: string; age?: string };
  displayJson: string;
  /** 🔴 署名が生きている（署名済み・印刷前・この確定で無効にしていない）。真なら署名し直さずに明細へ戻る（2026-10-14） */
  signed?: boolean;
}
export async function getCounterRegistration(sessionId: string): Promise<CounterRegistrationState> {
  return (await agent.get<CounterRegistrationState>('/counter-agent/registration', { params: { sessionId } })).data;
}
export async function selectCounterRegistration(sessionId: string, selection: {
  kind: CounterPartySelection['kind']; companyId?: number; name?: string; address?: string; phone?: string;
}, operatorDocumentChoiceVersion?: string): Promise<CounterRegistrationState> {
  return (await agent.post<CounterRegistrationState>('/counter-agent/registration/select', { sessionId, selection,
    ...(operatorDocumentChoiceVersion !== undefined ? { operatorDocumentChoiceVersion } : {}) })).data;
}
export async function confirmCounterRegistration(sessionId: string, declared: unknown, operatorDocumentChoiceVersion?: string): Promise<CounterRegistrationState> {
  return (await agent.post<CounterRegistrationState>('/counter-agent/registration/confirm', { sessionId, declared,
    ...(operatorDocumentChoiceVersion !== undefined ? { operatorDocumentChoiceVersion } : {}) })).data;
}

export interface CounterDocumentResolution {
  state: 'EXISTING' | 'CREATED' | 'VISIT_ONLY' | 'VISIT_PENDING' | 'NEEDS_CHOICE' | 'INCOMPLETE';
  customerId: number | null;
  documentId: number | null;
  intakeId: number;
  intakeSha256: string;
  basis: string | null;
  reason: string;
  candidateIds: number[];
}

export async function resolveCounterDocument(request: {
  sessionId: string; intakeId: number; intakeSha256: string; declared: unknown; operatorDocumentChoiceVersion?: string; currentVisitOnly?: boolean;
}): Promise<CounterDocumentResolution> {
  return (await agent.post<CounterDocumentResolution>('/counter-agent/registration/resolve-document', request)).data;
}

/**
 * 法人の会社名の確認（大王 2026-10-18 問答卡・草稿 v2）。客の「はい」「違います」「直す」をサーバへ。
 * EDIT はサーバが顧客マスタの会社名を直に書き換え、旧名は「以前の名前」へ残す。
 * expectedName は客が見ていた名前 —— PC が先に直していれば 409（客は新しい名前を見直す）。
 */
export type CounterCompanyCheckAction = 'CONFIRM' | 'DISPUTE' | 'EDIT';
export async function postCounterCompanyCheck(sessionId: string, action: CounterCompanyCheckAction, expectedName: string, name?: string): Promise<void> {
  await agent.post('/counter-agent/company-check', { sessionId, action, expectedName, ...(name != null ? { name } : {}) });
}
/** 会社名の確認が「名前が変わった／もう押せない」で断られたか（409） */
export function isCompanyCheckStale(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 409;
}

/** 拆単 B2: 同じ方の頁の「違います（別の方です）」。PC へ知らせるだけ（受付は動かない・大王 11-04 ⑨） */
export async function agentSplitNotSame(sessionId: string): Promise<void> {
  await agent.post('/counter-agent/split-not-same', { sessionId });
}

/**
 * 「顔で探す」頁（大王 2026-11-23）。操作員が PC で始めた探索を、この iPad が出す。
 * 🔴 撮るのは操作員が PC で押した間だけ（お客様は「やめる」で断れる）。
 * iPad へ返るのは段・「どう直すか」・結果の種類と、<b>1 人に絞れた時だけ</b>その方の名字など（大王 2026-12-04）。候補の一覧・似ている度合いは返らない。
 */
export type CounterFaceLookupStage =
  'WAITING' | 'ALIGNING' | 'MATCHING' | 'FOUND' | 'NOT_FOUND' | 'ERROR' | 'NO_SHOT' | 'DECLINED' | 'STOPPED' | 'CAMERA_FAILED';
export interface CounterFaceLookupState {
  /** 機能が切ってある（数分は聞き直さなくてよい） */
  off?: boolean;
  id?: string | null;
  stage?: CounterFaceLookupStage | null;
  /** 顔が合わないまま止めるまでの秒数（後端が数える。画面の残り時間用） */
  alignSeconds?: number | null;
  /** 前面カメラの縁（AUTO/LEFT/RIGHT/TOP・会社設定）。取景の輪をその側へ寄せる */
  cameraSide?: string | null;
  /** 照合の結果（FOUND/NOT_FOUND の後だけ）: 1 人に絞れた／似ている方が何人か・自信が低い／見つからない */
  result?: CounterFaceLookupResult | null;
  /** 1 人に絞れた時だけ。PC が答えを待たずに閉じたら null に戻る */
  greeting?: CounterFaceLookupGreeting | null;
  /** お客様の答え（「はい、私です」＝YES／「いいえ」＝NO） */
  answer?: 'YES' | 'NO' | null;
  /** 長い poll へそのまま返す印（段が同じでも名前が引っ込んだ・答えが入ったら変わる） */
  tag?: string | null;
}
export type CounterFaceLookupResult = 'ONE' | 'MANY' | 'NONE';
/** iPad に出してよい分だけ: 名字（分けられない名前は null）・前回の日（YYYY-MM-DD）・いちばん使う車の番号の下 2 桁 */
export interface CounterFaceLookupGreeting {
  name?: string | null;
  lastVisit?: string | null;
  plateTail?: string | null;
}
export type CounterFaceLookupVerdict = 'NONE' | 'TWO' | 'FAR' | 'SIDE' | 'DARK' | 'MASK' | 'OK';
export interface CounterFaceLookupFrame {
  stage?: CounterFaceLookupStage | null;
  /** null＝今は見ていない（段が進んだ・前の 1 枚を見ている最中） */
  verdict?: CounterFaceLookupVerdict | null;
  one?: boolean | null; distance?: boolean | null; front?: boolean | null; light?: boolean | null; whole?: boolean | null;
}
export type CounterFaceLookupAction = 'BEGIN' | 'DECLINE' | 'GIVE_UP' | 'CAMERA_FAILED' | 'CONFIRM' | 'DENY';

/** いまこの iPad が出すべき探索。知っている物と同じ間は後端が 25 秒まで抱える（長ポーリング） */
export async function agentFaceLookupPoll(known: { id: string | null; stage: string | null; tag?: string | null }, signal?: AbortSignal): Promise<CounterFaceLookupState> {
  return (await agent.post<CounterFaceLookupState>('/counter-agent/face-lookup-poll', { knownId: known.id, knownStage: known.stage, knownTag: known.tag ?? null }, { signal })).data ?? {};
}

/** お客様が押した（はじめる・使わない・やめる・もう一度）／カメラが開かなかった。探索がもう無ければ 409。detail は例外名だけ */
export async function agentFaceLookupSignal(lookupId: string, action: CounterFaceLookupAction, detail?: string | null): Promise<CounterFaceLookupState> {
  return (await agent.post<CounterFaceLookupState>('/counter-agent/face-lookup-signal', { lookupId, action, detail: detail ?? null })).data ?? {};
}

/** 顔を合わせている間の 1 枚。合格かどうかと、どう直すかだけ返る（探索がもう無ければ 409） */
export async function agentFaceLookupFrame(lookupId: string, imageJpegBase64: string, signal?: AbortSignal): Promise<CounterFaceLookupFrame> {
  return (await agent.post<CounterFaceLookupFrame>('/counter-agent/face-lookup-frame', { lookupId, imageJpegBase64 }, { signal })).data ?? {};
}

export function isFaceLookupGone(err: unknown): boolean {
  return (err as { response?: { status?: number } })?.response?.status === 409;
}

/**
 * 停止画面が出ている間の確かめ（鍵を付けずに受付の通路を 1 回）。ロック中は 423・解除後は 403（鍵なし）になる。
 * 鍵を付けないので長く待つ poll にならず、端末の登録にも触らない。
 */
export function probeCounterLockdown(): Promise<void> {
  const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
  return probeDeviceLockdown(`${base}/counter-agent/poll`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
}
