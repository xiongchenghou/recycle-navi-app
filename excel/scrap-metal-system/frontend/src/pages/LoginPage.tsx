import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { LoginResponse } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { currentLandingPath } from '../navConfig';
import AuthShell from '../components/AuthShell';
import { Alert, Button, Input, Spinner } from '../components/ui';
import Switch from '../components/ui/Switch';
import { useI18n } from '../i18n/useI18n';
import ReservedSlot from '../components/ui/ReservedSlot';
import { useLoginAttempt } from '../hooks/useLoginAttempt';
import LoginNotice from '../components/auth/LoginNotice';
import { emptyLoginField, safeNextPath } from '../utils/loginOutcome';
import { toHalfWidthLoginInput } from '../utils/loginCode';
import { EMERGENCY_RECOVER_PATH, wasKickedByLockdown } from '../utils/emergencyLock';

export const REMEMBER_KEY = 'remembered_login_code';

function readRemembered(): string {
  try { return localStorage.getItem(REMEMBER_KEY) || ''; } catch { return ''; }
}

function writeRemembered(code: string | null) {
  try {
    if (code) localStorage.setItem(REMEMBER_KEY, code);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch { /* 覚えられなくてもログインはできる */ }
}

export default function LoginPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  // 期限切れの小窓で「別の人でログイン」を選んで来た（ReauthDialog）→ 覚えた ID を出さない。もう一度「別の人」を押させない
  const [asOther] = useState(() => params.get('as') === 'other');
  // 緊急ロックで作業中の画面から締め出されて来た（api/client.ts が ?lockdown=kicked を付ける・裁定 300）
  const [kickedByLockdown] = useState(() => wasKickedByLockdown(window.location.search));
  const [remembered, setRemembered] = useState(readRemembered);
  const [loginCode, setLoginCode] = useState(asOther ? '' : remembered);
  const [password, setPassword] = useState('');
  const [rememberCode, setRememberCode] = useState(() => remembered !== '');
  const [emptyHint, setEmptyHint] = useState<ReturnType<typeof emptyLoginField>>(null);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const loginRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);

  const login = useAuthStore(s => s.login);
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const navigate = useNavigate();
  const next = safeNextPath(params.get('next'));

  useEffect(() => {
    if (isAuthenticated) navigate(next ?? currentLandingPath(useAuthStore.getState().role), { replace: true });
  }, [isAuthenticated, navigate, next]);

  // ID を覚えている端末は、開いたらすぐパスワードを打てる（④）
  useEffect(() => {
    (remembered && !asOther ? passwordRef : loginRef).current?.focus({ preventScroll: true });
    // 開いた瞬間だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rememberRef = useRef(rememberCode);
  rememberRef.current = rememberCode;
  const onSuccess = useCallback((data: LoginResponse, code: string) => {
    writeRemembered(rememberRef.current ? code : null);
    login(data.token, data.operatorId, data.operatorName, data.role, data.mustChangePassword, code);
    navigate(data.mustChangePassword ? '/change-password' : (next ?? currentLandingPath(data.role ?? null)), { replace: true });
  }, [login, navigate, next]);

  const { state, submit, cancelRetry, clearFailure, clearLock } = useLoginAttempt(onSuccess);
  // 最後に送った ID（大文字小文字・前後の空白は同じ ID とみなす）。錠はこの ID の分なので、別の ID へ打ち替えたら外す
  const sentCodeRef = useRef('');
  const sameId = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  // 間違えたら、パスワードを丸ごと選んだ状態にする（そのまま打ち直せる・⑧）
  useEffect(() => {
    if (state.failure?.kind === 'invalid') {
      passwordRef.current?.focus({ preventScroll: true });
      passwordRef.current?.select();
    }
  }, [state.failure]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (state.loading) return; // 締め出し中も送る（後端が今の錠で答える・管理者が解いていれば入れる）
    // 釦は灰色にしない。空のまま押されたら、どこが空かを言ってそこへ光標を置く（⑧）
    const empty = emptyLoginField(loginCode, password);
    setEmptyHint(empty);
    if (empty) {
      (empty === 'password' ? passwordRef : loginRef).current?.focus();
      return;
    }
    sentCodeRef.current = loginCode;
    submit(loginCode, password);
  };

  const changeLoginCode = (value: string) => {
    const next = composing.current ? value : toHalfWidthLoginInput(value);
    setLoginCode(next);
    setEmptyHint(null);
    clearFailure();
    if (state.lockSeconds > 0 && !sameId(next, sentCodeRef.current)) clearLock();
  };

  const switchUser = () => {
    setLoginCode('');
    setPassword('');
    setEmptyHint(null);
    clearFailure();
    clearLock();
    loginRef.current?.focus();
  };

  const toggleRemember = (on: boolean) => {
    setRememberCode(on);
    // 切ったらその場で忘れる（次のログインを待たない・⑧）
    if (!on) {
      writeRemembered(null);
      setRemembered('');
    }
  };

  // 手機で鍵盤が出ると釦が隠れる → 鍵盤が上がりきった頃に釦を見える所へ（⑦）。PC では何もしない
  const submitRef = useRef<HTMLButtonElement>(null);
  const bringSubmitIntoView = () => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 767px)').matches) return;
    window.setTimeout(() => submitRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 350);
  };

  const detectCapsLock = (e: React.KeyboardEvent) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const emptyMessage = emptyHint === 'both' ? t('auth.login.emptyBoth')
    : emptyHint === 'loginCode' ? t('auth.login.emptyLoginId')
      : emptyHint === 'password' ? t('auth.login.emptyPassword') : null;

  return (
    <div className="system-page auth-login-page" data-system-page="LoginPage"><AuthShell immersive>
      <h2 className="auth-login__title text-3xl font-bold tracking-tight text-content-heading">{t('auth.login.title')}</h2>
      <p className="auth-login__subtitle mt-2 mb-8 text-sm text-content-secondary">
        {t('auth.login.subtitle')}
      </p>

      <form onSubmit={handleSubmit} className="auth-login__form" noValidate>
        <div className="auth-login__credentials">
          <div className="relative">
            <Input
              ref={loginRef}
              label={t('auth.login.loginId')}
              value={loginCode}
              onChange={e => changeLoginCode(e.target.value)}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={e => { composing.current = false; changeLoginCode(e.currentTarget.value); }}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              leadingIcon={
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
                </svg>
              }
            />
            {/* 見出しの行の右端に浮かせる（出ても消えても下を押さない・111） */}
            {remembered && loginCode !== '' && (
              <button type="button" onClick={switchUser} data-testid="login-switch-user"
                className="auth-login__switch-user absolute right-0 top-0 text-sm font-medium text-blue-600 dark:text-blue-300 hover:underline">
                {t('auth.login.switchUser')}
              </button>
            )}
          </div>

          <div>
            <Input
              ref={passwordRef}
              label={t('auth.login.password')}
              type="password"
              showPasswordToggle
              value={password}
              onChange={e => { setPassword(e.target.value); setEmptyHint(null); clearFailure(); }}
              onFocus={bringSubmitIntoView}
              onKeyDown={detectCapsLock}
              onKeyUp={detectCapsLock}
              autoComplete="current-password"
              leadingIcon={
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                </svg>
              }
            />
            <ReservedSlot heightClass="h-7">{capsLockOn && <p data-no-jump="reserved" className="mt-1.5 text-sm accent-amber" role="status">{t('auth.login.capsLock')}</p>}</ReservedSlot>
          </div>
        </div>

        <div className="auth-login__actions">
          <div className="system-choice auth-login__remember flex items-center gap-2.5 w-fit">
            <Switch id="login-remember" checked={rememberCode} onChange={toggleRemember} ariaLabelledBy="login-remember-label" testId="login-remember" />
            <label id="login-remember-label" htmlFor="login-remember" className="text-sm text-content-secondary cursor-pointer select-none">{t('auth.login.remember')}</label>
          </div>
          {/* 最高指示 111: 失敗・ロック中・やり直し中の知らせはログイン釦の上の予約枠に出す（出た瞬間に釦が押し下がらない） */}
          <ReservedSlot heightClass={kickedByLockdown ? 'h-[5.5rem]' : 'h-[4.5rem]'} className="auth-login__notice" innerClassName="flex flex-col gap-2">
            {emptyMessage
              ? <Alert variant="error" data-no-jump="reserved">{emptyMessage}</Alert>
              : <LoginNotice state={state} onStop={cancelRetry} kickedByLockdown={kickedByLockdown} />}
          </ReservedSlot>
          <Button ref={submitRef} type="submit" size="lg" aria-disabled={state.loading || undefined}
            className="auth-login__submit w-full min-h-[50px] text-base">
            {state.loading ? <><Spinner className="w-5 h-5" />{t('auth.login.loading')}</> : t('auth.login.action')}
          </Button>
          {/* 特別アカウントのパスワードを忘れたとき（回復コードの紙で再設定・D 稿 G-1）。いつも同じ所に出す（111） */}
          <p className="auth-login__forgot mt-2 text-right">
            <Link to={EMERGENCY_RECOVER_PATH} data-testid="login-forgot-emergency"
              className="text-xs text-content-tertiary hover:underline">{t('auth.login.forgotEmergency')}</Link>
          </p>
        </div>
      </form>

      <p className="auth-login__first mt-8 text-sm text-content-tertiary text-center">{t('auth.login.help')}</p>
    </AuthShell></div>
  );
}
