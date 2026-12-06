/**
 * 緊急ロック（裁定 300・大王 2026-11-20）の画面側の判断。JSX に条件を埋めない（frontend.md）。
 *
 * 後端の約束（EmergencyLockController / JwtAuthFilter / EmergencyLockService）:
 * - ロック中、特別アカウント以外の要求と、受付 iPad・外場・照会端末の通路は 423 `{"error":…,"lockdown":true}`
 * - パスワードの確かめ（解除・回復コード発行）は 400「パスワードが正しくありません」・回数超えは 429（401 にしない＝全体ログアウトを起こさない）
 * - 回復（POST /emergency-lock/recover）は 400 でどちらが違うかを言わない・回数超えは 429
 * - 状態は Jackson non_null なので null の欄は来ないことがある（型は全部任意）
 */

/** 状態（GET /emergency-lock/status）。`token` は POST /lock の応答だけに付く（この端末の新しい鍵） */
export interface EmergencyLockEvent {
  action?: string;
  occurredAt?: string | null;
  loginCode?: string | null;
  clientIp?: string | null;
}

export interface EmergencyLockStatus {
  locked?: boolean;
  lockedAt?: string | null;
  lockedBy?: string | null;
  events?: EmergencyLockEvent[] | null;
  recoveryCodeIssuedAt?: string | null;
  token?: string | null;
}

/** 応答が「緊急ロック中」の 423 か。423 でも lockdown 印の無いもの（別の錠）は数えない */
export function isLockdownResponse(status: number | undefined | null, data: unknown): boolean {
  if (status !== 423) return false;
  return !!data && typeof data === 'object' && (data as { lockdown?: unknown }).lockdown === true;
}

/** axios の失敗（error.response）から判定する */
export function isLockdownError(error: unknown): boolean {
  const res = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
  return isLockdownResponse(res?.status, res?.data);
}

/** 記録の 1 行の色と名前。知らない動作は灰色で原文のまま（黙って消さない） */
export type LockEventTone = 'lock' | 'unlock' | 'code' | 'other';

export function lockEventTone(action: string | undefined): LockEventTone {
  switch (action) {
    case 'LOCK': return 'lock';
    case 'UNLOCK': return 'unlock';
    case 'RECOVERY_ISSUE':
    case 'RECOVER': return 'code';
    default: return 'other';
  }
}

/** i18n キー。知らない動作は null（呼ぶ側が原文を出す） */
export function lockEventLabelKey(action: string | undefined):
  'emergencyLock.event.lock' | 'emergencyLock.event.unlock' | 'emergencyLock.event.codeIssue' | 'emergencyLock.event.recover' | null {
  switch (action) {
    case 'LOCK': return 'emergencyLock.event.lock';
    case 'UNLOCK': return 'emergencyLock.event.unlock';
    case 'RECOVERY_ISSUE': return 'emergencyLock.event.codeIssue';
    case 'RECOVER': return 'emergencyLock.event.recover';
    default: return null;
  }
}

/** 記録は新しい順に最大 10 件（後端も 10 件で切るが、画面でも上限を守る） */
export const LOCK_EVENT_LIMIT = 10;

export function recentLockEvents(events: EmergencyLockEvent[] | null | undefined): EmergencyLockEvent[] {
  if (!Array.isArray(events)) return [];
  return [...events]
    .sort((a, b) => timeOf(b.occurredAt) - timeOf(a.occurredAt))
    .slice(0, LOCK_EVENT_LIMIT);
}

function timeOf(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
}

const JST_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** 「11/20 14:05」（日本時間）。読めない値は「—」 */
export function formatLockTime(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '—';
  const parts = Object.fromEntries(JST_PARTS.formatToParts(new Date(t)).map(p => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.month}/${parts.day} ${hour}:${parts.minute}`;
}

/** 「11/20」（日本時間）。回復コードの発行日に使う */
export function formatLockDate(iso: string | null | undefined): string {
  const full = formatLockTime(iso);
  return full === '—' ? full : full.slice(0, 5);
}

/** ロック中の帯の「実行：…（IP）」に出す IP。いまのロックを掛けた記録（最新の LOCK）から取る。無ければ null */
export function currentLockIp(status: EmergencyLockStatus | null | undefined): string | null {
  const latestLock = recentLockEvents(status?.events).find(e => e.action === 'LOCK');
  return latestLock?.clientIp?.trim() || null;
}

/** 回復コードの札: 発行済みか（発行日が在るか） */
export function hasRecoveryCode(status: EmergencyLockStatus | null | undefined): boolean {
  return !!status?.recoveryCodeIssuedAt;
}

/**
 * パスワードを入れ直す窓（解除・回復コード発行）の失敗の分け方。
 * - wrong: 400 パスワード違い（画面は「パスワードが違います（記録に残ります）」）
 * - tooMany: 429（後端の「N分後に…」をそのまま出す）
 * - forbidden: 403（特別アカウントではない・権限が外された）
 * - other: 通信・500 など（後端の文があればそれ）
 */
export type LockPasswordFailure =
  | { kind: 'wrong' }
  | { kind: 'tooMany'; message: string | null }
  | { kind: 'forbidden'; message: string | null }
  | { kind: 'other'; message: string | null };

export function classifyLockPasswordError(error: unknown): LockPasswordFailure {
  const res = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
  const message = serverMessage(res?.data);
  switch (res?.status) {
    case 400: return { kind: 'wrong' };
    case 429: return { kind: 'tooMany', message };
    case 403: return { kind: 'forbidden', message };
    default: return { kind: 'other', message };
  }
}

function serverMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { error?: unknown; message?: unknown };
  const text = typeof d.error === 'string' ? d.error : typeof d.message === 'string' ? d.message : null;
  return text && text.trim() ? text.trim() : null;
}

/** 回復コードの入力: 全角→半角・小文字→大文字・空白を除く。ハイフンの有無は後端が吸収する */
export function normalizeRecoveryCodeInput(value: string): string {
  return value
    .replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[ー－—–]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** 新パスワードの下限（後端 AuthService / EmergencyLockService と同じ 6 字） */
export const RECOVER_MIN_PASSWORD = 6;

export type RecoverFormProblem = 'loginCode' | 'recoveryCode' | 'newPassword' | 'tooShort' | 'mismatch';

/** 送る前の確かめ。最初に引っ掛かった欄だけ返す（null＝送ってよい） */
export function recoverFormProblem(form: {
  loginCode: string; recoveryCode: string; newPassword: string; confirm: string;
}): RecoverFormProblem | null {
  if (!form.loginCode.trim()) return 'loginCode';
  if (!form.recoveryCode.trim()) return 'recoveryCode';
  if (!form.newPassword) return 'newPassword';
  if (form.newPassword.length < RECOVER_MIN_PASSWORD) return 'tooShort';
  if (form.newPassword !== form.confirm) return 'mismatch';
  return null;
}

/**
 * 回復の失敗。どちらが違うかは言わない（後端も言わない）。
 * - invalid: 400（ID か回復コードが違う）。後端が「6文字以上」と言った時だけ tooShort
 * - tooMany: 429 → 釦を灰色にして待たせる
 */
export type RecoverFailure = 'invalid' | 'tooShort' | 'tooMany' | 'other';

export function classifyRecoverError(error: unknown): RecoverFailure {
  const res = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
  if (res?.status === 429) return 'tooMany';
  if (res?.status === 400) {
    return /6文字以上/.test(serverMessage(res.data) ?? '') ? 'tooShort' : 'invalid';
  }
  return 'other';
}

/** ログイン画面が「作業中の画面は閉じられました」を出すための印（?lockdown=kicked） */
export const LOCKDOWN_KICKED_PARAM = 'lockdown';
export const LOCKDOWN_KICKED_VALUE = 'kicked';

export function loginPathAfterLockdown(): string {
  return `/login?${LOCKDOWN_KICKED_PARAM}=${LOCKDOWN_KICKED_VALUE}`;
}

export function wasKickedByLockdown(search: string): boolean {
  return new URLSearchParams(search).get(LOCKDOWN_KICKED_PARAM) === LOCKDOWN_KICKED_VALUE;
}

/**
 * 特別アカウントが入ってよい画面（草稿: メニューも業務画面も出さない）。
 * ここ以外へ来たら緊急ロックの頁へ戻す。
 */
export const EMERGENCY_LOCK_PATH = '/emergency-lock';
export const EMERGENCY_RECOVER_PATH = '/emergency-recover';

export function emergencyAccountRedirect(emergencyLock: boolean, pathname: string): string | null {
  if (!emergencyLock) return null;
  // パスワード変更の強制（mustChangePassword）とは行き来させない（互いに送り返すと止まらない）
  if (pathname === EMERGENCY_LOCK_PATH || pathname === '/change-password') return null;
  return EMERGENCY_LOCK_PATH;
}

/**
 * 回復コードの紙（印刷物なので画面の言語で変えない＝日本語固定・i18n に入れない）。コードは escape する
 */
export const RECOVERY_PRINT_TITLE = '緊急ロック 回復コード（特別アカウント）';
export const RECOVERY_PRINT_LINES = [
  '金庫などに保管してください。写真に撮らないでください。',
  'パスワードを忘れたときに、ログイン画面の「パスワードを忘れた（特別アカウント）」で使います。',
  '1 回使うと無効になります。もう一度発行すると、この紙は使えなくなります。',
] as const;

export function recoveryCodePrintHtml(input: { code: string; issuedAt: string }): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(RECOVERY_PRINT_TITLE)}</title>`
    + '<style>@page{size:A4;margin:24mm}body{font-family:"Hiragino Sans","Yu Gothic","Meiryo",sans-serif;color:#000}'
    + 'h1{font-size:20pt;margin:0 0 6mm}p.meta{font-size:11pt;margin:0 0 10mm}'
    + 'div.code{font-family:Menlo,Consolas,monospace;font-size:30pt;letter-spacing:2px;border:2px dashed #000;padding:8mm;text-align:center;margin:0 0 10mm}'
    + 'li{font-size:12pt;margin:0 0 3mm}</style></head><body>'
    + `<h1>${esc(RECOVERY_PRINT_TITLE)}</h1><p class="meta">発行 ${esc(input.issuedAt)}</p>`
    + `<div class="code">${esc(input.code)}</div><ul>${RECOVERY_PRINT_LINES.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`
    + '</body></html>';
}

/**
 * 主前端の axios が 423（緊急ロック）を受けたとき何をするか。
 * - device: 受付 iPad（/counter）・外場（/field）の画面 → 停止画面を被せるだけ（鍵もログインも捨てない）
 * - none: ログインの送信そのもの（ログイン画面が停止の文を出す）
 * - logout: それ以外の操作員の画面 → 鍵を捨ててログイン画面へ（「作業中の画面は閉じられました」）
 */
export type LockdownClientAction = 'logout' | 'device' | 'none';

export function lockdownClientAction(input: {
  status: number | undefined; data: unknown; url: string | undefined; pathname: string;
}): LockdownClientAction | null {
  if (!isLockdownResponse(input.status, input.data)) return null;
  if (/^\/(counter|field)(\/|$)/.test(input.pathname)) return 'device';
  const url = (input.url ?? '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/api(?=\/)/, '');
  if (url === '/auth/login' || url.startsWith('/auth/login?')) return 'none';
  return 'logout';
}

/** 回数超え（429）の「N分後に」から N を取る。読めなければ 15（D 稿の既定） */
export function recoverRetryMinutes(error: unknown): number {
  const data = (error as { response?: { data?: unknown } } | null)?.response?.data;
  const m = /(\d+)\s*分後/.exec(serverMessage(data) ?? '');
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 15;
}

/**
 * 担当者管理の 1 行の錠（D 稿 E）。特別アカウントはほかの管理者からパスワード・停止・権限を変えられない
 * （乗っ取り防止・後端 OperatorController が 403 で守る。画面は押させない）。自分の行の錠はそのまま重ねる。
 */
export function operatorRowLocks(op: { id: number; emergencyLock?: boolean }, myId: number | null): {
  special: boolean; role: boolean; active: boolean; password: boolean;
  /** 詳細の「危険な操作」（削除・このまま無効化する）。後端は特別アカウントの削除・無効化も本人以外は 403 */
  remove: boolean;
} {
  const special = op.emergencyLock === true;
  const self = myId != null && op.id === myId;
  return { special, role: special || self, active: special || self, password: special, remove: special };
}
