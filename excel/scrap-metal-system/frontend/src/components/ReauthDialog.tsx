import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import type { LoginResponse } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { useLayer } from '../hooks/useLayer';
import { useLoginAttempt } from '../hooks/useLoginAttempt';
import { isReauthOpen, reauthReason, registerReauthHost, settleReauth, subscribeReauth } from '../utils/reauth';
import { canContinueAfterRevoke, revokeBody, revokePasswordLabelKey, revokeTitle } from '../utils/operatorAdmin';
import { Button, Input, Spinner } from './ui';
import ReservedSlot from './ui/ReservedSlot';
import LoginNotice from './auth/LoginNotice';

export const REAUTH_LAYER = 'reauth-dialog';

/**
 * 営業中にログインの期限（毎朝 4:00）が来たときの小窓（大王 2026-11-16 問答卡「全按推荐」①）。
 *
 * <ul>
 *   <li>頁を捨てない。打ちかけの伝票はそのまま、パスワードだけ聞き直す。通ったら断られた要求を出し直す（`api/client.ts`）</li>
 *   <li>Escape・外側の押下では閉じない（閉じると、出し直すはずの保存が宙に浮く）。出口は「別の人でログイン」＝今の頁を離れてログイン頁へ</li>
 *   <li>層の帳簿に載せる（背後の画面の Escape・快捷键が反応しない）</li>
 *   <li>入り直した後の PIN は従来どおり（PinGate がそのまま聞く）</li>
 * </ul>
 *
 * 置き場所: App の BrowserRouter の外（頁移動で張り直されない）・ログイン中だけ。
 */
export default function ReauthDialog() {
  const open = useSyncExternalStore(subscribeReauth, isReauthOpen, isReauthOpen);
  useEffect(() => registerReauthHost(), []);
  useLayer(REAUTH_LAYER, open);
  return open ? <ReauthPanel /> : null;
}

function ReauthPanel() {
  const { t } = useI18n();
  const loginCode = useAuthStore(s => s.loginCode);
  const login = useAuthStore(s => s.login);
  const logout = useAuthStore(s => s.logout);
  // 管理者が止めた・役割を変えた等の理由（裁定 305〔仮番〕）。null は従来の「期限切れ」
  const revoked = useSyncExternalStore(subscribeReauth, reauthReason, reauthReason);
  const canContinue = canContinueAfterRevoke(revoked);
  const [password, setPassword] = useState('');
  const [emptyHint, setEmptyHint] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  const finish = useCallback(() => {
    settleReauth('renewed');
    toast.success(t('auth.reauth.renewed'));
    const back = returnFocus.current;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, [t]);

  const onSuccess = useCallback((data: LoginResponse, code: string) => {
    login(data.token, data.operatorId, data.operatorName, data.role, data.mustChangePassword, code);
    finish();
  }, [finish, login]);

  const { state, submit, cancelRetry, clearFailure } = useLoginAttempt(onSuccess);

  const switchUser = useCallback(() => {
    cancelRetry();
    logout();
    settleReauth('abandoned');
    // 換わる人は前の人の打ちかけを引き継がない。頁ごと離れてログイン頁へ（as=other＝覚えた ID を出さず ID 欄から）
    window.location.assign('/login?as=other');
  }, [cancelRetry, logout]);

  // ID が分からない（旧い保存形式）と、ここでは入り直せない → ログイン頁へ
  useEffect(() => {
    if (!loginCode) switchUser();
  }, [loginCode, switchUser]);

  // 別の標签で入り直したら、こちらも閉じて続ける。別の人なら頁を離れる
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'auth_token' || !e.newValue) return;
      try {
        const op = JSON.parse(localStorage.getItem('auth_operator') || '{}') as { loginCode?: string };
        if (op.loginCode && loginCode && op.loginCode.toLowerCase() === loginCode.toLowerCase()) {
          useAuthStore.getState().restore();
          settleReauth('renewed');
        } else {
          settleReauth('abandoned');
          window.location.assign('/');
        }
      } catch {
        settleReauth('abandoned');
        window.location.assign('/');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [loginCode]);

  // 光標を小窓の中に留める。開いた直後に背後の開単頁が光標を取り返し、さらに「上に層が載った」で blur して
  // BODY へ落としていた（2026-11-17 真浏览器で実測）。外へ出た・捨てられたら、パスワード欄へ戻す
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const keepInside = () => {
      const active = document.activeElement;
      if (active && dialogRef.current?.contains(active)) return;
      // 停止されたときはパスワード欄が無い → 「別の人でログイン」へ
      const target = passwordRef.current ?? dialogRef.current?.querySelector<HTMLElement>('button');
      target?.focus({ preventScroll: true });
    };
    keepInside();
    const onFocusIn = (e: FocusEvent) => {
      if (!dialogRef.current?.contains(e.target as Node)) keepInside();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onFocusOut = () => { clearTimeout(timer); timer = setTimeout(keepInside, 0); };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  useEffect(() => {
    if (state.failure?.kind === 'invalid') {
      passwordRef.current?.focus({ preventScroll: true });
      passwordRef.current?.select();
    }
  }, [state.failure]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginCode || state.loading) return; // 締め出し中も送る（管理者が解いていればその場で入れる）
    if (password === '') {
      setEmptyHint(true);
      passwordRef.current?.focus();
      return;
    }
    submit(loginCode, password);
  };

  // 背後の画面へキーを漏らさない（Escape で閉じない・開単頁の快捷键も動かない）。Tab は小窓の中を回す
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      const nodes = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled)',
      )).filter(n => n.tabIndex >= 0);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (first && last) {
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    if (e.key === 'Escape') e.preventDefault();
    e.stopPropagation();
  };

  const [asLead, asTail] = t('auth.reauth.as', { id: '\u0000' }).split('\u0000');

  // 一番上の層: 使い方ガイド（react-joyride 10000/10001）・下拉（9999/10001）より上に出す。下に置くと気泡が小窓を覆う
  return createPortal(
    <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/50 px-4" role="presentation"
      data-testid="reauth-dialog">
      {/* 対話窓の殻でキーを受け止める（背後の画面へ漏らさない）。押す物ではない */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reauth-title"
        aria-describedby="reauth-body"
        onKeyDown={onKeyDown}
        className="w-full max-w-[420px] rounded-xl border border-line bg-surface-card p-4 sm:p-6 shadow-2xl"
      >
        <h2 id="reauth-title" className="text-lg font-bold text-content-heading" data-testid="reauth-title">{revokeTitle(revoked, t)}</h2>
        <p id="reauth-body" className="mt-2 text-sm text-content-secondary">{revokeBody(revoked, t)}</p>

        {/* 停止されたら、この人のまま続ける道は無い。出口は「別の人でログイン」だけ（D 稿 ④） */}
        {!canContinue && (
          <Button type="button" size="lg" onClick={switchUser} data-testid="reauth-switch-user"
            className="mt-4 w-full min-h-[48px]">
            {t('auth.login.switchUser')}
          </Button>
        )}

        {canContinue && <>

        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate text-content-secondary">
            {asLead}<b className="font-semibold text-content">{loginCode}</b>{asTail}
          </span>
          <button type="button" onClick={switchUser} data-testid="reauth-switch-user"
            className="shrink-0 font-medium text-blue-600 dark:text-blue-300 hover:underline">
            {t('auth.login.switchUser')}
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-3">
          {/* パスワード管理器が誰の分か分かるように ID も同じ form に持つ（見えない） */}
          <input type="text" name="username" autoComplete="username" value={loginCode ?? ''} readOnly hidden />
          <Input
            ref={passwordRef}
            label={t(revokePasswordLabelKey(revoked))}
            type="password"
            showPasswordToggle
            value={password}
            onChange={e => { setPassword(e.target.value); setEmptyHint(false); clearFailure(); }}
            autoComplete="current-password"
          />
          {/* 小窓は狭い（PC 内寸 372px・手機 295px）。締め出しの長い文でも「続ける」を押し下げない高さ＋詰めた知らせ（111・2026-11-17 実測） */}
          <ReservedSlot heightClass="h-[5.5rem]" className="reauth-notice mt-2" innerClassName="flex flex-col gap-2">
            {emptyHint
              ? <p role="alert" data-no-jump="reserved" className="text-sm accent-red">{t('auth.login.emptyPassword')}</p>
              : <LoginNotice state={state} onStop={cancelRetry} />}
          </ReservedSlot>
          <Button type="submit" size="lg" aria-disabled={state.loading || undefined}
            className="mt-2 w-full min-h-[48px]" data-testid="reauth-continue">
            {state.loading ? <><Spinner className="w-5 h-5" />{t('auth.login.loading')}</> : t('auth.reauth.continue')}
          </Button>
        </form>
        </>}
      </div>
    </div>,
    document.body,
  );
}
