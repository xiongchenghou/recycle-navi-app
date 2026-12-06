import { useCallback, useEffect, useRef, useState } from 'react';
import { authApi, type LoginResponse } from '../api/auth';
import {
  classifyLoginError, RETRY_GIVE_UP_AFTER, RETRY_INTERVAL_MS,
  type LockScope, type LoginFailure,
} from '../utils/loginOutcome';
import { loginDeviceId } from '../utils/loginDevice';

export interface LoginAttemptState {
  loading: boolean;
  /** 最後の失敗（締め出しとやり直し中は別に持つ）。'gaveUp' は 2 分やり直してもつながらなかった */
  failure: LoginFailure | { kind: 'gaveUp' } | null;
  lockSeconds: number;
  lockScope: LockScope;
  /** 自動でやり直している最中 */
  retrying: { reason: 'updating' | 'offline'; attempt: number; message?: string } | null;
}

const IDLE: LoginAttemptState = { loading: false, failure: null, lockSeconds: 0, lockScope: null, retrying: null };

/**
 * ログインを 1 回押したときの流れ（ログイン頁と期限切れの小窓で共用・大王 2026-11-16「全按推荐」②⑤）。
 *
 * <ul>
 *   <li>サーバー更新中（502/503/504）・つながらないときは<b>失敗と言わず</b>、3 秒ごとに自分でやり直す。
 *       つながったらそのまま入る。「やめる」({@link cancelRetry}) で止まる。2 分で諦めて言う</li>
 *   <li>締め出し（429）は残り時間を数え、0 になったら自然に押せるようになる</li>
 * </ul>
 */
export function useLoginAttempt(onSuccess: (data: LoginResponse, loginCode: string) => void) {
  const [state, setState] = useState<LoginAttemptState>(IDLE);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lockTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const pendingCreds = useRef<{ loginCode: string; password: string } | null>(null);
  const attemptRef = useRef(0);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(retryTimer.current);
      clearInterval(lockTimer.current);
    };
  }, []);

  const startLock = useCallback((seconds: number, scope: LockScope) => {
    clearInterval(lockTimer.current);
    setState(s => ({ ...s, loading: false, retrying: null, failure: null, lockSeconds: seconds, lockScope: scope }));
    lockTimer.current = setInterval(() => {
      setState(s => {
        if (s.lockSeconds <= 1) {
          clearInterval(lockTimer.current);
          return { ...s, lockSeconds: 0, lockScope: null };
        }
        return { ...s, lockSeconds: s.lockSeconds - 1 };
      });
    }, 1000);
  }, []);

  const run = useCallback(async () => {
    const creds = pendingCreds.current;
    if (!creds) return;
    setState(s => ({ ...s, loading: true, failure: null }));
    try {
      const { data } = await authApi.login({
        loginCode: creds.loginCode.trim(), password: creds.password, deviceId: loginDeviceId(),
      });
      if (!mounted.current || pendingCreds.current !== creds) return;
      pendingCreds.current = null;
      attemptRef.current = 0;
      clearInterval(lockTimer.current);
      setState(IDLE);
      onSuccessRef.current(data, creds.loginCode.trim());
    } catch (err) {
      if (!mounted.current || pendingCreds.current !== creds) return;
      const failure = classifyLoginError(err);
      if (failure.kind === 'retry') {
        attemptRef.current += 1;
        if (attemptRef.current > RETRY_GIVE_UP_AFTER) {
          pendingCreds.current = null;
          attemptRef.current = 0;
          setState(s => ({ ...s, loading: false, retrying: null, failure: { kind: 'gaveUp' } }));
          return;
        }
        setState(s => ({ ...s, loading: true, retrying: { reason: failure.reason, attempt: attemptRef.current, message: failure.message } }));
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => { void run(); }, RETRY_INTERVAL_MS);
        return;
      }
      pendingCreds.current = null;
      attemptRef.current = 0;
      if (failure.kind === 'locked') {
        startLock(failure.seconds, failure.scope);
        return;
      }
      // 後端がもう締め出していない（解除された・時間切れ）と答えた → 画面の錠も外す
      clearInterval(lockTimer.current);
      setState(s => ({ ...s, loading: false, retrying: null, failure, lockSeconds: 0, lockScope: null }));
    }
  }, [startLock]);

  // つながったら待たずにやり直す
  useEffect(() => {
    const onOnline = () => {
      if (pendingCreds.current && state.retrying) {
        clearTimeout(retryTimer.current);
        void run();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [run, state.retrying]);

  // 締め出し中でも押せば後端に聞き直す: 管理者が「ロック解除」したらその場で入れる（数え直しを待たせない・Codex 査読 P2）。
  // 後端は締め出し中の試行を数えず錠も延ばさない（AuthController.login の gate が先に 429 を返す）ので、押しても損はない
  const submit = useCallback((loginCode: string, password: string) => {
    if (state.loading) return;
    clearTimeout(retryTimer.current);
    attemptRef.current = 0;
    pendingCreds.current = { loginCode, password };
    void run();
  }, [run, state.loading]);

  const cancelRetry = useCallback(() => {
    clearTimeout(retryTimer.current);
    pendingCreds.current = null;
    attemptRef.current = 0;
    setState(s => ({ ...s, loading: false, retrying: null }));
  }, []);

  const clearFailure = useCallback(() => {
    setState(s => (s.failure ? { ...s, failure: null } : s));
  }, []);

  /** 錠は「ID×端末」（後端）。別の ID に打ち替えたら画面の錠は外し、押されたら後端に聞き直す */
  const clearLock = useCallback(() => {
    clearInterval(lockTimer.current);
    setState(s => (s.lockSeconds > 0 ? { ...s, lockSeconds: 0, lockScope: null } : s));
  }, []);

  return { state, submit, cancelRetry, clearFailure, clearLock };
}
