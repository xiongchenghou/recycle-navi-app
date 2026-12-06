import axios from 'axios';
import { isLockdownResponse } from './emergencyLock';

/**
 * ログインが通らなかったとき、画面が何と言うか（大王 2026-11-16 問答卡「全按推荐」・登録頁改版②⑤⑧）。
 * ログイン頁と、営業中に期限が来たときの小窓（ReauthDialog）が同じ判断を使う。
 */
export type LockScope = 'DEVICE' | 'ACCOUNT' | null;

export type LoginFailure =
  /** ID かパスワードが違う。remaining は「この端末であと何回で止まるか」（旧い後端は null） */
  | { kind: 'invalid'; remaining: number | null }
  /** 締め出し中。DEVICE＝この端末だけ・ACCOUNT＝この ID ごと・null＝旧い後端（どちらか言えない） */
  | { kind: 'locked'; scope: LockScope; seconds: number }
  | { kind: 'rejected' }
  /** 緊急ロック中（423 lockdown・裁定 300）。だれもログインできない。止めた理由は言わない */
  | { kind: 'lockdown' }
  /** 自動でやり直してよい失敗。updating＝サーバー更新中（502/503/504）・offline＝つながらない */
  | { kind: 'retry'; reason: 'updating' | 'offline'; message?: string }
  /** それ以外。後端が理由を書いていればそれを出す */
  | { kind: 'other'; message?: string };

/** 締め出しまでの回数は 5。3 回目の失敗（残り 2）から「あと N 回」を出す */
export const WARN_WHEN_REMAINING_AT_MOST = 2;
/** 自動のやり直し: 3 秒ごと・2 分であきらめる */
export const RETRY_INTERVAL_MS = 3_000;
export const RETRY_GIVE_UP_AFTER = 40;

export function classifyLoginError(err: unknown): LoginFailure {
  if (!axios.isAxiosError(err)) return { kind: 'other' };
  const status = err.response?.status;
  const data = (err.response?.data ?? {}) as {
    retryAfterSeconds?: unknown; lockScope?: unknown; remainingAttempts?: unknown;
  };
  if (isLockdownResponse(status, err.response?.data)) return { kind: 'lockdown' };
  if (status === 429) {
    const seconds = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0
      ? Math.ceil(data.retryAfterSeconds) : 15 * 60;
    const scope = data.lockScope === 'DEVICE' || data.lockScope === 'ACCOUNT' ? data.lockScope : null;
    return { kind: 'locked', scope, seconds };
  }
  if (status === 401) {
    const remaining = typeof data.remainingAttempts === 'number' ? data.remainingAttempts : null;
    return { kind: 'invalid', remaining };
  }
  if (status === 403) return { kind: 'rejected' };
  if (!err.response) return { kind: 'retry', reason: 'offline' };
  const body = (err.response.data ?? {}) as { message?: unknown; error?: unknown };
  const message = typeof body.message === 'string' ? body.message : typeof body.error === 'string' ? body.error : undefined;
  // 更新中の 502/503/504 は自分でやり直す。後端が理由（「メンテナンス中」等）を書いていればそれを見せる
  if (status === 502 || status === 503 || status === 504) {
    return message ? { kind: 'retry', reason: 'updating', message } : { kind: 'retry', reason: 'updating' };
  }
  return message ? { kind: 'other', message } : { kind: 'other' };
}

export function shouldWarnRemaining(remaining: number | null): remaining is number {
  return remaining != null && remaining > 0 && remaining <= WARN_WHEN_REMAINING_AT_MOST;
}

/** 空のまま押されたとき、どこが空か（釦は灰色にせず、押されたら言う） */
export function emptyLoginField(loginCode: string, password: string): 'both' | 'loginCode' | 'password' | null {
  const noCode = loginCode.trim() === '';
  const noPw = password === '';
  if (noCode && noPw) return 'both';
  if (noCode) return 'loginCode';
  if (noPw) return 'password';
  return null;
}

/** 残り秒を m:ss に */
export function formatLockClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * ログイン後に戻る先（{@code /login?next=…}）。同じサイトの中の道だけを通す
 * （{@code //evil.example} や {@code /\evil} のような外へ出る形・ログイン頁自身は捨てる）。
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || next.length > 512) return null;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  if (next === '/login' || next.startsWith('/login?') || next.startsWith('/login/')) return null;
  return next;
}

/** 今の場所を覚えたログイン頁の道 */
export function loginPathWithNext(pathname: string, search = ''): string {
  const here = `${pathname}${search}`;
  const next = safeNextPath(here);
  return next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
}

/**
 * ログイン釦の上の枠に緊急ロックの停止の文を出すか。
 * 送って 423 が返った時と、ロックで締め出されて来た（?lockdown=kicked）まま、まだ何も起きていない時。
 * 送信中・やり直し中・締め出し・別の失敗が出たらそちらを優先する（解除後に入れたら消える）。
 */
export function showLockdownNotice(
  state: { loading: boolean; failure: { kind: string } | null; lockSeconds: number; retrying: unknown },
  kickedByLockdown: boolean,
): boolean {
  if (state.failure?.kind === 'lockdown') return true;
  return kickedByLockdown && !state.loading && !state.failure && !state.retrying && state.lockSeconds === 0;
}
