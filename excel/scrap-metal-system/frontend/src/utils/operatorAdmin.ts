/**
 * 操作員管理（/settings/operators）の判断（裁定 305〔仮番〕・D 稿 TggEWVfE）。
 *
 * <p>画面（`pages/OperatorManagementPage.tsx`・`components/operators/*`）は並べるだけで、
 * 「どの札を付けるか・どの釦を出すか・確認框に何を書くか・相手の画面に何と出すか」は全部ここ。
 * この画面群には描画テストが薄いので、条件を JSX に書くと誰も守れない（frontend 規則）。</p>
 *
 * <p>特別アカウント（裁定 300）の可否は従来どおり {@link operatorRowLocks} が唯一の出どころ。
 * ここはその上に「自分」「本人以外」の振り分けを足すだけ。</p>
 */
import type { TranslateParams } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import type {
  LoginEventResult,
  ManagedOperator,
  OperatorChangeEvent,
  OperatorLoginEvent,
} from '../api/operators';
import { operatorRowLocks } from './emergencyLock';

type T = (key: TranslationKey, params?: TranslateParams) => string;

// ───────────────────────── 役割の札 ─────────────────────────

export type RoleKind = 'admin' | 'operator' | 'emergency' | 'retired';

/** 定幅の役割の札（管理者／操作員／緊急ロック用／旧・外場など退役ロール） */
export function roleKind(op: { role: string; emergencyLock?: boolean }): RoleKind {
  if (op.emergencyLock) return 'emergency';
  if (op.role === 'ADMIN') return 'admin';
  if (op.role === 'OPERATOR') return 'operator';
  return 'retired';
}

export const ROLE_LABEL_KEY: Record<RoleKind, TranslationKey> = {
  admin: 'operators.roleTag.admin',
  operator: 'operators.roleTag.operator',
  emergency: 'operators.roleTag.emergency',
  retired: 'operators.roleTag.retired',
};

/** 役割の符号（ADMIN / OPERATOR / FIELD_OPERATOR…）→ 名前。記録の「A → B」で使う */
export function roleCodeLabel(code: string | null | undefined, t: T): string {
  if (code === 'ADMIN') return t('operators.roleTag.admin');
  if (code === 'OPERATOR') return t('operators.roleTag.operator');
  if (!code) return '—';
  return t('operators.roleTag.retired');
}

// ───────────────────────── 名前の横の札 ─────────────────────────

export type RowTag = 'self' | 'special' | 'test' | 'pwPending';

export const ROW_TAG_KEY: Record<RowTag, TranslationKey> = {
  self: 'operators.tag.self',
  special: 'operators.tag.special',
  test: 'operators.tag.test',
  pwPending: 'operators.tag.pwPending',
};

export function rowTags(op: ManagedOperator, myId: number | null): RowTag[] {
  const tags: RowTag[] = [];
  if (myId != null && op.id === myId) tags.push('self');
  if (op.emergencyLock) tags.push('special');
  if (op.testAccount) tags.push('test');
  if (op.mustChangePassword) tags.push('pwPending');
  return tags;
}

// ───────────────────────── 一覧の並びと絞り込み ─────────────────────────

export type StatusFilter = 'all' | 'active' | 'inactive';

/**
 * 有効（ふだんの人）→ 有効（検証用）→ 停止（D 稿「検証用は下へ・停止は淡く下へ」）。
 * 同じ組の中は来た順（後端の id 順）を崩さない
 */
export function sortOperators(list: readonly ManagedOperator[]): ManagedOperator[] {
  return [
    ...list.filter(o => o.active && !o.testAccount),
    ...list.filter(o => o.active && o.testAccount),
    ...list.filter(o => !o.active),
  ];
}

export function statusCounts(list: readonly ManagedOperator[]): Record<StatusFilter, number> {
  const active = list.filter(o => o.active).length;
  return { all: list.length, active, inactive: list.length - active };
}

/** 名前・ログイン ID の部分一致（大小・全半角の空白は無視） */
export function filterOperators(list: readonly ManagedOperator[], query: string, status: StatusFilter): ManagedOperator[] {
  const q = normalize(query);
  return sortOperators(list).filter(o => {
    if (status === 'active' && !o.active) return false;
    if (status === 'inactive' && o.active) return false;
    if (!q) return true;
    return normalize(o.name).includes(q) || normalize(o.loginCode ?? '').includes(q);
  });
}

/** 検索の比べ方: 全角英数（ＲＩＫＡ）も半角と同じに・空白（全角含む）は無視・大小文字を区別しない */
function normalize(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

// ───────────────────────── 時刻 ─────────────────────────

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 「たった今」「3 分前」「今日 08:05」「昨日 18:40」「5 日前」「9月28日」「2025-12-01」。読めなければ「—」 */
export function formatRelative(iso: string | null | undefined, now: number, t: T): string {
  if (!iso) return '—';
  const at = new Date(iso);
  const ms = at.getTime();
  if (Number.isNaN(ms)) return '—';
  const diff = now - ms;
  const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (diff >= 0 && diff < 60_000) return t('operators.time.justNow');
  if (diff >= 0 && diff < 3_600_000) return t('operators.time.minutesAgo', { n: Math.floor(diff / 60_000) });
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(at)) / 86_400_000);
  if (days === 0) return t('operators.time.today', { time: hm });
  if (days === 1) return t('operators.time.yesterday', { time: hm });
  if (days > 1 && days < 7) return t('operators.time.daysAgo', { n: days });
  if (at.getFullYear() === new Date(now).getFullYear()) {
    return t('operators.time.monthDay', { month: at.getMonth() + 1, day: at.getDate() });
  }
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** 記録の時刻の列（11/21 10:02） */
export function formatStamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  return `${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** 作成日。NULL は V50 より前（Excel 時代）に作った行 —— 0 や今日にしない */
export function formatCreatedAt(iso: string | null | undefined, t: T): string {
  if (!iso) return t('operators.detail.createdUnknown');
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return t('operators.detail.createdUnknown');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * 記録の始まり。記録は V222 の更新から取り始めたので、それより前を「0 件」と言わない（D 稿 ⑤）。
 * 始まりが分からない（古い後端・読めない）ときは日付を出さずに言う。
 */
export function recordsSinceLabel(since: string | null | undefined, t: T): string {
  if (!since) return t('operators.records.sinceUnknown');
  const at = new Date(since);
  if (Number.isNaN(at.getTime())) return t('operators.records.sinceUnknown');
  return t('operators.records.since', { month: at.getMonth() + 1, day: at.getDate() });
}

// ───────────────────────── 何を押せるか ─────────────────────────

export type OperatorAction =
  | 'open'
  | 'role'
  | 'password'      // 本人以外の仮パスワード
  | 'ownPassword'   // 自分 → /change-password
  | 'logout'        // 本人以外: すべての端末
  | 'logoutOthers'  // 自分: ほかの端末だけ
  | 'deactivate'
  | 'reactivate';

export interface ActionPlan {
  /** ⋯ 菜单・詳細に出す操作（出さない物は灰色にせず、そもそも並べない・D 稿 改 2） */
  actions: OperatorAction[];
  /** 釦の代わりに出す一行（特別アカウントを別の人が開いたとき） */
  reasonKey: TranslationKey | null;
  /** 名前・ID・検証用の札を変えてよいか */
  canEditBasics: boolean;
  /** 役割を二択で変えてよいか */
  canChangeRole: boolean;
}

export function actionPlan(op: ManagedOperator, myId: number | null): ActionPlan {
  const locks = operatorRowLocks(op, myId);
  const self = myId != null && op.id === myId;
  if (locks.special && !self) {
    return { actions: ['open'], reasonKey: 'operators.special.reason', canEditBasics: false, canChangeRole: false };
  }
  if (self) {
    return {
      actions: ['open', 'ownPassword', 'logoutOthers'],
      reasonKey: null,
      // 特別アカウント本人は名前・ID を自分で変えられる（後端は本人以外だけ 403）
      canEditBasics: true,
      canChangeRole: false,
    };
  }
  const actions: OperatorAction[] = ['open'];
  // 退役ロール（旧・外場）は二択に無いので「役割を変える」で管理者／操作員へ移せる（従来の select と同じ）
  actions.push('role', 'password', 'logout');
  actions.push(op.active ? 'deactivate' : 'reactivate');
  return { actions, reasonKey: null, canEditBasics: true, canChangeRole: true };
}

export const ACTION_LABEL_KEY: Record<OperatorAction, TranslationKey> = {
  open: 'operators.menu.open',
  role: 'operators.menu.role',
  password: 'operators.menu.password',
  ownPassword: 'operators.menu.ownPassword',
  logout: 'operators.menu.logout',
  logoutOthers: 'operators.menu.logoutOthers',
  deactivate: 'operators.menu.deactivate',
  reactivate: 'operators.menu.reactivate',
};

/** 赤い字で出す（取り返しのつかない側）。菜单では線で区切った下に置く */
export function isDangerAction(a: OperatorAction): boolean {
  return a === 'deactivate';
}

// ───────────────────────── 確認框 ─────────────────────────

export type ConfirmKind = 'deactivate' | 'reactivate' | 'role' | 'password' | 'logout' | 'logoutOthers';

/**
 * 確認框の「相手の画面がどうなるか」の一行（D 稿 ③）。
 * 数は「今日ログインした端末」（4:00 以降・最後に落とした後）。0 なら「次のログインから」。
 */
export function confirmImpact(kind: ConfirmKind, devices: number | undefined, t: T, opts: { toRole?: string } = {}): string | null {
  const n = Math.max(0, devices ?? 0);
  switch (kind) {
    case 'deactivate':
      return n > 0 ? t('operators.impact.deactivate.now', { n }) : t('operators.impact.deactivate.none');
    case 'role': {
      const role = roleCodeLabel(opts.toRole, t);
      return n > 0 ? t('operators.impact.role.now', { n, role }) : t('operators.impact.role.none', { role });
    }
    case 'password':
      return n > 0 ? t('operators.impact.password.now', { n }) : t('operators.impact.password.none');
    case 'logout':
      return n > 0 ? t('operators.impact.logout.now', { n }) : t('operators.impact.logout.none');
    case 'logoutOthers':
      return t('operators.impact.logoutOthers');
    case 'reactivate':
      return null;
  }
}

/** 管理者 → 操作員 に下げるとき、見られなくなる物を言う（D 稿 改 5） */
export function isDemotion(fromRole: string, toRole: string): boolean {
  return fromRole === 'ADMIN' && toRole !== 'ADMIN';
}

// ───────────────────────── 相手の画面（重登の小窓） ─────────────────────────

export type RevokeReason =
  | 'DEACTIVATED' | 'ROLE_CHANGED' | 'PASSWORD_RESET' | 'LOGGED_OUT_BY_ADMIN' | 'LOGGED_OUT_BY_SELF';

const REVOKE_REASONS: readonly RevokeReason[] =
  ['DEACTIVATED', 'ROLE_CHANGED', 'PASSWORD_RESET', 'LOGGED_OUT_BY_ADMIN', 'LOGGED_OUT_BY_SELF'];

export interface SessionRevoked {
  reason: RevokeReason;
  /** ROLE_CHANGED のときだけ（後端 detail「ADMIN→OPERATOR」） */
  fromRole?: string;
  toRole?: string;
}

/**
 * 後端 JwtAuthFilter の 401 本文 `{code:"SESSION_REVOKED", reason, detail}` を読む。
 * 形が違えば null（＝今までどおりの「期限が切れました」）。知らない理由は「管理者がログアウトした」と読む（後端と同じ倒し方）。
 */
export function parseSessionRevoked(data: unknown): SessionRevoked | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { code?: unknown; reason?: unknown; detail?: unknown };
  if (d.code !== 'SESSION_REVOKED') return null;
  const reason = REVOKE_REASONS.includes(d.reason as RevokeReason)
    ? (d.reason as RevokeReason)
    : 'LOGGED_OUT_BY_ADMIN';
  if (reason === 'ROLE_CHANGED' && typeof d.detail === 'string') {
    const [from, to] = d.detail.split('→').map(s => s.trim());
    if (from && to) return { reason, fromRole: from, toRole: to };
  }
  return { reason };
}

/** 停止だけはパスワードを入れても続けられない（D 稿 ④） */
export function canContinueAfterRevoke(r: SessionRevoked | null): boolean {
  return r?.reason !== 'DEACTIVATED';
}

export function revokeTitle(r: SessionRevoked | null, t: T): string {
  if (!r) return t('auth.reauth.title');
  switch (r.reason) {
    case 'DEACTIVATED': return t('auth.revoked.deactivated.title');
    case 'ROLE_CHANGED':
      return r.fromRole && r.toRole
        ? t('auth.revoked.role.title', { from: roleCodeLabel(r.fromRole, t), to: roleCodeLabel(r.toRole, t) })
        : t('auth.revoked.role.titlePlain');
    case 'PASSWORD_RESET': return t('auth.revoked.password.title');
    case 'LOGGED_OUT_BY_SELF': return t('auth.revoked.self.title');
    case 'LOGGED_OUT_BY_ADMIN': return t('auth.revoked.admin.title');
  }
}

export function revokeBody(r: SessionRevoked | null, t: T): string {
  if (!r) return t('auth.reauth.body');
  switch (r.reason) {
    case 'DEACTIVATED': return t('auth.revoked.deactivated.body');
    case 'ROLE_CHANGED': return t('auth.revoked.role.body');
    case 'PASSWORD_RESET': return t('auth.revoked.password.body');
    default: return t('auth.reauth.body');
  }
}

/** パスワード欄の名前（再設定されたときは「仮パスワード」） */
export function revokePasswordLabelKey(r: SessionRevoked | null): TranslationKey {
  return r?.reason === 'PASSWORD_RESET' ? 'auth.revoked.password.field' : 'auth.login.password';
}

// ───────────────────────── ログイン記録 ─────────────────────────

export type ResultTone = 'ok' | 'ng' | 'lock' | 'out';

export function loginResultTone(result: LoginEventResult | string): ResultTone {
  if (result === 'SUCCESS') return 'ok';
  if (result === 'LOCKED' || result === 'LOCKDOWN') return 'lock';
  if (result === 'FORCED_LOGOUT') return 'out';
  return 'ng';
}

const RESULT_KEY: Record<LoginEventResult, TranslationKey> = {
  SUCCESS: 'operators.loginResult.SUCCESS',
  BAD_PASSWORD: 'operators.loginResult.BAD_PASSWORD',
  UNKNOWN_ID: 'operators.loginResult.UNKNOWN_ID',
  INACTIVE: 'operators.loginResult.INACTIVE',
  LOCKED: 'operators.loginResult.LOCKED',
  LOCKDOWN: 'operators.loginResult.LOCKDOWN',
  FORCED_LOGOUT: 'operators.loginResult.FORCED_LOGOUT',
};

export function loginResultLabel(e: Pick<OperatorLoginEvent, 'result' | 'attemptNo'>, t: T): string {
  const key = RESULT_KEY[e.result as LoginEventResult];
  if (!key) return String(e.result);
  if (e.result === 'BAD_PASSWORD' && e.attemptNo != null && e.attemptNo > 0) {
    return t('operators.loginResult.BAD_PASSWORD_N', { n: e.attemptNo });
  }
  return t(key);
}

/** 摘要の「初めての端末 n」の後ろ: 全部 Slack へ送れたときだけ「（Slack へ送りました）」（送れなかった分があるのに書かない・D 稿 ⑦） */
export function newDeviceSummaryKey(newDevices: number, notified: number): TranslationKey | null {
  if (newDevices <= 0) return null;
  return notified >= newDevices ? 'operators.logins.summary.slackSent' : 'operators.logins.summary.slackPartial';
}

// ───────────────────────── 変更の記録 ─────────────────────────

const CHANGE_KEY: Record<string, TranslationKey> = {
  CREATE: 'operators.change.CREATE',
  RENAME: 'operators.change.RENAME',
  LOGIN_CODE: 'operators.change.LOGIN_CODE',
  ROLE: 'operators.change.ROLE',
  DEACTIVATE: 'operators.change.DEACTIVATE',
  REACTIVATE: 'operators.change.REACTIVATE',
  PASSWORD_RESET: 'operators.change.PASSWORD_RESET',
  LOGOUT: 'operators.change.LOGOUT',
  DELETE: 'operators.change.DELETE',
  CAPABILITY_GRANT: 'operators.change.CAPABILITY_GRANT',
  CAPABILITY_REVOKE: 'operators.change.CAPABILITY_REVOKE',
  TEST_ACCOUNT: 'operators.change.TEST_ACCOUNT',
  PROFILE: 'operators.change.PROFILE',
  LOGIN_UNLOCK: 'operators.change.LOGIN_UNLOCK',
};

export function changeActionLabel(action: string, t: T): string {
  const key = CHANGE_KEY[action];
  return key ? t(key) : action;
}

function str(v: unknown): string {
  return v == null ? '—' : String(v);
}

/** 「内容」の列（前 → 後）。パスワードの値は後端が最初から持っていない */
export function changeDetail(e: Pick<OperatorChangeEvent, 'action' | 'before' | 'after'>, t: T): string {
  const b = e.before ?? {};
  const a = e.after ?? {};
  switch (e.action) {
    case 'CREATE':
      return t('operators.changeDetail.create', { loginCode: str(a.loginCode), role: roleCodeLabel(a.role as string, t) });
    case 'RENAME':
      return t('operators.changeDetail.rename', { from: str(b.name), to: str(a.name) });
    case 'LOGIN_CODE':
      return `${str(b.loginCode)} → ${str(a.loginCode)}`;
    case 'ROLE':
      return `${roleCodeLabel(b.role as string, t)} → ${roleCodeLabel(a.role as string, t)}`;
    case 'DEACTIVATE':
      return `${t('operators.status.active')} → ${t('operators.status.stopped')}`;
    case 'REACTIVATE':
      return `${t('operators.status.stopped')} → ${t('operators.status.active')}`;
    case 'PASSWORD_RESET':
      return t('operators.changeDetail.passwordReset');
    case 'LOGOUT':
      return t('operators.changeDetail.logout');
    case 'DELETE':
      return t('operators.changeDetail.delete', { name: str(b.name), loginCode: str(b.loginCode) });
    case 'CAPABILITY_GRANT':
      return t('operators.changeDetail.capGrant');
    case 'CAPABILITY_REVOKE':
      return t('operators.changeDetail.capRevoke');
    case 'TEST_ACCOUNT':
      return a.testAccount === true ? t('operators.changeDetail.testOn') : t('operators.changeDetail.testOff');
    case 'PROFILE': {
      const fields = Array.isArray(a.fields) ? a.fields.length : 0;
      return t('operators.changeDetail.profile', { n: fields });
    }
    case 'LOGIN_UNLOCK':
      return t('operators.changeDetail.unlock');
    default:
      return '';
  }
}

/** 変更の記録の検索（誰が・誰を） */
export function filterChangeEvents(events: readonly OperatorChangeEvent[], query: string): OperatorChangeEvent[] {
  const q = normalize(query);
  if (!q) return [...events];
  return events.filter(e =>
    [e.actorName, e.actorLoginCode, e.targetName, e.targetLoginCode]
      .some(v => v != null && normalize(v).includes(q)));
}

// ───────────────────────── 保存の前の判断 ─────────────────────────

/** ログイン ID の形（後端 OperatorController.LOGIN_CODE_FORMAT と同じ: 半角英数字と _ -・2〜32 字） */
export const LOGIN_CODE_PATTERN = /^[A-Za-z0-9_-]{2,32}$/;

export function basicsDirty(op: { name: string; loginCode: string | null }, form: { name: string; loginCode: string }): {
  name: boolean; loginCode: boolean;
} {
  return {
    name: form.name.trim() !== '' && form.name.trim() !== op.name,
    loginCode: form.loginCode.trim() !== '' && form.loginCode.trim() !== (op.loginCode ?? ''),
  };
}
