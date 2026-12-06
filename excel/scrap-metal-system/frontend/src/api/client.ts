import { COUNTER_GATE_EVENT, readCounterGate } from '../utils/counterDetailsGate';
import { isCounterDevicePath } from '../utils/counterDevicePath';
import axios, { type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { tNow } from '../utils/tNow';
import { canReauthInPlace, reauthDecision, requestReauth, sameOperator } from '../utils/reauth';
import { parseSessionRevoked } from '../utils/operatorAdmin';
import { loginPathWithNext } from '../utils/loginOutcome';
import { lockdownClientAction, loginPathAfterLockdown } from '../utils/emergencyLock';
import { noteDeviceResponse } from '../utils/deviceLockdown';
import { DEFAULT_API_TIMEOUT_MS } from './apiTimeouts';
import { newRequestId, readHeader, REQUEST_ID_HEADER } from './requestId';

/**
 * 個別リクエストが「グローバルな 401→ログアウト」を望まないときに立てる目印。
 *
 * <p>`POST /auth/pin/verify` の 401 は「本人はログイン済みのまま、PIN が違っただけ」
 * （Task 2/3 で審査済み・後端契約。テストが 401/429 の状態コードを固定している ので
 * 後端側は変えない）。グローバル拦截器が JWT 失効と同じ扱いでログアウトすると、
 * PIN を1回間違えるたびに再ログインを強いられ、`PinPromptModal` が用意している
 * 「PIN が違います」表示に画面が一度も辿り着けない。</p>
 */
declare module 'axios' {
  export interface AxiosRequestConfig {
    skipAuthRedirect?: boolean;
  }
}

// 既定の待ちの上限は apiTimeouts.ts（30 秒）
const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: DEFAULT_API_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json',
  },
});

type RetriableConfig = InternalAxiosRequestConfig & { _reauthRetried?: boolean; _sentOperatorId?: number | null };

function readOperatorId(): number | null {
  try {
    const id = (JSON.parse(localStorage.getItem('auth_operator') || '{}') as { operatorId?: unknown }).operatorId;
    return typeof id === 'number' ? id : null;
  } catch {
    return null;
  }
}

// Request interceptor: attach JWT token
client.interceptors.request.use((config) => {
  const token = localStorage.getItem('auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
    // 要求の番号（requestId.ts）。認証頭の付く要求だけ＝事前確認の往復を増やさない。出し直しは同じ番号のまま
    try { if (readHeader(config.headers, REQUEST_ID_HEADER) === undefined) config.headers[REQUEST_ID_HEADER] = newRequestId(); } catch { /* 番号は無くてよい */ }
  }
  // 誰の名前で出した要求か（初回だけ記録）。期限切れで出し直すとき、別の人の鍵で出さないため（utils/reauth.ts）
  const c = config as RetriableConfig;
  if (c._sentOperatorId === undefined) c._sentOperatorId = readOperatorId();
  return config;
});

/**
 * `responseType: 'blob'` の要求が失敗すると、後端が返した JSON のエラー本文まで
 * **Blob のまま**届く。`getApiErrorMessage` は同期関数なので Blob を読めず、
 * `data?.message` が undefined になって状態コード別の汎用文言に落ちる。
 *
 * <p>実害: 作廃伝票の印刷が 409 で拒否されたとき、後端は
 * 「伝票No.XXXXX は作廃済みのため印刷できません。」と理由を返しているのに、
 * 画面には「他の操作と競合しました。再読み込みしてください」としか出なかった。
 * <b>原因が作廃なので、再読み込みしても永久に直らない。</b></p>
 *
 * <p>ここで Blob を JSON へ復号しておけば、以降は通常の JSON エラーと見分けが付かなくなり、
 * <b>呼び出し側（PDF・請求書・買掛明細書・CSV の全 blob 端点）は何も変えなくてよい</b>。
 * 復号できない本文（真のバイナリ）はそのまま残すので、既存の挙動は変わらない。</p>
 */
export async function decodeBlobErrorBody(error: unknown): Promise<void> {
  if (!axios.isAxiosError(error)) return;
  const data = error.response?.data;
  if (!(data instanceof Blob)) return;
  // JSON 以外（真のバイナリ）は触らない
  if (data.type && !data.type.includes('json') && !data.type.includes('text')) return;
  try {
    const text = await data.text();
    if (error.response) error.response.data = JSON.parse(text);
  } catch {
    // 復号できなければ従来どおり（汎用文言に落ちる）。ここで投げ直さない
  }
}


/**
 * 401 を「JWT が切れた／不正」として扱い、強制ログアウトしてよいか。
 * `skipAuthRedirect: true` を付けたリクエスト（PIN照合）の 401 は対象外 ——
 * ログイン状態はそのままに、呼び出し元（`PinPromptModal`）へエラーを届けたいだけ。
 * `decodeBlobErrorBody` と同じ理由でここだけ切り出す: 実際の axios/window/localStorage
 * を動かさずに、テストで「どのエラーがログアウト対象か」を固定できるようにするため。
 */
export function shouldForceLogout(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  if (error.response?.status !== 401) return false;
  // 客人側は設備資格で動く。残存する操作員 JWT の /auth/me が401でも、
  // /counter（および配下）を操作員ログイン画面へ移さない。API の認証は緩めない。
  if (typeof window !== 'undefined' && isCounterDevicePath(window.location.pathname)) return false;
  return !error.config?.skipAuthRedirect;
}

function readToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

// Response interceptor: 401 → その場で入り直す小窓（utils/reauth.ts）。小窓が居ない所だけログイン頁へ
/**
 * 緊急ロック（裁定 300）でログイン画面へ送り出した後か。送り出しの途中に、鍵を捨てた後の要求が 401 になって
 * 入り直しの小窓（→ /login?as=other）が後から行き先を上書きし、「止められた」の知らせが消えたので（2026-11-20 実測）、
 * 一度送り出したら 401 では何もしない（頁はもう離れる）。
 */
let leavingForLockdown = false;

/**
 * 入り直した後の出し直しを、同じ GET ならまとめて 1 本にする（UX-029・2026-11-23）。
 *
 * <p>夜中に期限が切れた頁は、隠れた標签でも定時の問い合わせが 1 分おきに出続け、全部が 401 →
 * 小窓の答え待ちに積もる。朝入り直すと、その数百本が同じ瞬間に出し直されて、
 * HTTP/1.1 の 6 本の接続を塞いでいた（11-08 の柜台卡死と同じ形）。</p>
 *
 * <p>同じ方法・同じ URL（問い合わせ文字列込み）・同じ受け取り型の GET は、走っている出し直しに相乗りし、
 * 結果は呼び出し側ごとに複製して渡す（1 人が中身を書き換えても他へ漏れない）。
 * 書く要求（POST 等）は 1 本ずつ出し直す —— まとめると 1 回分しか記録されない。
 * 出し直しが返ったら表から外すので、その後の要求はふつうに送る。</p>
 */
const reauthRetries = new Map<string, Promise<AxiosResponse>>();

function cloneResponse(response: AxiosResponse): AxiosResponse {
  let data: unknown = response.data;
  try { data = structuredClone(response.data); } catch { /* 複製できない中身はそのまま渡す */ }
  return { ...response, data };
}

export function retryAfterReauth(config: RetriableConfig): Promise<AxiosResponse> {
  const method = (config.method ?? 'get').toLowerCase();
  if (method !== 'get') return client(config);
  let key: string;
  try {
    key = `${method} ${config.responseType ?? 'json'} ${client.getUri(config)}`;
  } catch {
    return client(config);
  }
  const running = reauthRetries.get(key);
  if (running) {
    return running.then(cloneResponse, (err: unknown) => {
      // 先頭の呼び出し側が自分で取り消した —— 相乗り側は自分の分を出し直す
      if (axios.isCancel(err)) return client(config);
      throw err;
    });
  }
  const leader = client(config);
  const tracked = leader.finally(() => { reauthRetries.delete(key); });
  reauthRetries.set(key, tracked);
  tracked.catch(() => { /* 失敗は各呼び出し側が受け取る */ });
  return leader.then(cloneResponse);
}

client.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (leavingForLockdown && (error as { response?: { status?: number } })?.response?.status === 401) {
      return Promise.reject(error);
    }
    if (shouldForceLogout(error)) {
      const config = (error as { config?: RetriableConfig }).config;
      const sent = config?.headers?.Authorization;
      const decision = reauthDecision({
        url: config?.url,
        alreadyRetried: !!config?._reauthRetried,
        sentAuthorization: typeof sent === 'string' ? sent : undefined,
        currentToken: readToken(),
        hostAvailable: canReauthInPlace(),
        sentOperatorId: config?._sentOperatorId ?? null,
        currentOperatorId: readOperatorId(),
      });
      if (config && decision === 'retry-now') {
        config._reauthRetried = true;
        return client(config);
      }
      // 別の人が入った後: この要求は断るだけ。今の人の鍵・頁はそのまま
      if (decision === 'drop') return Promise.reject(error);
      if (config && decision === 'ask') {
        // 🔴 営業中に期限が来ても頁を捨てない（大王 2026-11-16「全按推荐」①）。通ったら断られた要求を出し直す
        // 管理者が止めた・役割を変えた等なら、その理由を小窓に出す（裁定 305〔仮番〕・後端 JwtAuthFilter の SESSION_REVOKED）
        const outcome = await requestReauth(parseSessionRevoked((error as { response?: { data?: unknown } })?.response?.data));
        if (outcome === 'renewed' && sameOperator(config._sentOperatorId, readOperatorId())) {
          config._reauthRetried = true;
          return retryAfterReauth(config);
        }
        return Promise.reject(error);
      }
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_operator');
      if (window.location.pathname !== '/login') {
        // 入り直したら元の頁へ戻す（⑧）
        window.location.href = loginPathWithNext(window.location.pathname, window.location.search);
      }
    }
    await decodeBlobErrorBody(error);
    // 緊急ロック（裁定 300）: 操作員の画面は鍵を捨ててログイン画面へ・端末の画面は停止画面を被せるだけ
    const lockdownRes = (error as { response?: { status?: number; data?: unknown } })?.response;
    const lockdown = typeof window === 'undefined' ? null : lockdownClientAction({
      status: lockdownRes?.status, data: lockdownRes?.data,
      url: (error as { config?: { url?: string } })?.config?.url, pathname: window.location.pathname,
    });
    if (lockdown === 'device') {
      noteDeviceResponse(lockdownRes?.status, lockdownRes?.data);
    } else if (lockdown === 'logout') {
      try {
        localStorage.removeItem('auth_token');
        localStorage.removeItem('auth_operator');
      } catch { /* 消せなくても後端が断り続ける */ }
      if (window.location.pathname !== '/login') {
        leavingForLockdown = true;
        window.location.replace(loginPathAfterLockdown());
      }
    }
    /* 🔴 「お客様が確認した明細と伝票が合わない」門（大王 2026-09-27）。どの入口で止められても、画面に 1 つだけ置いた窓が
       「明細を送る」「口頭で確認しました」の出口を出す（入口ごとに書かない・護栏には出口） */
    const gate = readCounterGate((error as { response?: { data?: unknown } })?.response?.data);
    if (gate && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(COUNTER_GATE_EVENT, { detail: gate }));
    }
    return Promise.reject(error);
  }
);

/**
 * 権限不足（403）かどうか。
 * 一般的なエラー文言ではなく「管理者権限が必要」と案内したい箇所で使う。
 */
export function isForbidden(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 403;
}

/**
 * 「その API がまだ存在しない」か（404 / 接続不能）。
 * 後端が未デプロイの新機能では、エラーバナーではなく中立の空表示に落とすために使う。
 */
export function isEndpointUnavailable(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  return err.response?.status === 404 || err.code === 'ERR_NETWORK';
}

/**
 * 読めなかったことを画面で言わなくてよい失敗か（404＝その機能がまだ無い／403＝この人の権限の外）。
 * 500・断線・時間切れは「その件数が 0」と見分けが付かなくなるので、ここに入れず画面で言う
 * （横切清扫 第 5 批・稿 E。`isEndpointUnavailable` は断線も含むので、件数の判断には使わない）。
 */
export function isQuietReadFailure(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  return status === 404 || status === 403;
}

/**
 * 現金 POST の結果をクライアントだけでは確定できない失敗か。
 *
 * 応答なし・タイムアウト・5xx は、サーバーが commit した後に通信だけ切れた可能性を
 * 排除できない。この場合にダイアログを閉じて幂等キーを捨てると、次に新しいキーで
 * 同じ現金をもう一度動かし得る。4xx はサーバーが明示的に拒否した応答なので対象外。
 */
export function isCashCommandOutcomeUncertain(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return true;
  if (err.response == null) return true;
  const status = err.response.status;
  return status === 408 || status >= 500;
}

/**
 * API エラーからユーザー向けメッセージを取り出す共通ヘルパー。
 * 後端 GlobalExceptionHandler の { message } / 旧形式の { error } を優先し、
 * 無ければ statusMessages → 状態コード別の汎用文言 → fallback の順に落ちる。
 *
 * 使い方: catch (err) { toast.error(getApiErrorMessage(err, '保存に失敗しました')); }
 *
 * @param statusMessages 状態コード別の文言（例: { 409: 'このコードは既に使用されています' }）。
 *   後端の message には劣るが、汎用文言よりは優先される。
 */
export function getApiErrorMessage(
  err: unknown,
  fallback: string = tNow('apiError.generic'),
  statusMessages?: Record<number, string>
): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string; error?: string } | undefined;
    if (data?.message) return data.message;
    if (data?.error) return data.error;
    if (err.code === 'ERR_NETWORK') return tNow('apiError.network');
    // 待ちの上限切れ。画面の fallback（「保存に失敗しました」等）より先に出す（大王 11-13）。
    // 失敗と言い切らない：後端では通っていることがある
    if (!err.response && (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT')) return tNow('apiError.timeout');
    const status = err.response?.status;
    if (status != null && statusMessages?.[status]) return statusMessages[status];
    switch (status) {
      case 400: return tNow('apiError.badRequest');
      case 403: return tNow('apiError.forbidden');
      case 404: return tNow('apiError.notFound');
      // 405: 後端が JSON の message を返す通常経路では使われない（message が優先される）。
      // ここが効くのは Vercel/nginx など Spring の手前が本文無しの 405 を生成したとき。
      case 405: return tNow('apiError.notAllowed');
      case 413: return tNow('apiError.tooLarge');
      case 409: return tNow('apiError.conflict');
    }
  }
  return fallback;
}

/** 対象が既に存在しない（404）か。消えていたら作り直す、といった復旧分岐に使う */
export function isNotFound(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 404;
}

export default client;
