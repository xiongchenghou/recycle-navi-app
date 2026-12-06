import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { emergencyLockApi } from '../api/emergencyLock';
import { useI18n } from '../i18n/useI18n';
import AuthShell from '../components/AuthShell';
import { Button, Input, Spinner } from '../components/ui';
import ReservedSlot from '../components/ui/ReservedSlot';
import {
  classifyRecoverError, normalizeRecoveryCodeInput, recoverFormProblem, recoverRetryMinutes,
  type RecoverFailure, type RecoverFormProblem,
} from '../utils/emergencyLock';
import { toHalfWidthLoginInput } from '../utils/loginCode';
import { loginDeviceId } from '../utils/loginDevice';

/**
 * 特別アカウントのパスワード再設定（裁定 300・D 稿 G-2〜G-5）。ログインなしで開く。
 * 金庫の紙の回復コードで新しいパスワードを決める。どちらが違うかは言わない（後端も言わない）。
 */
export default function EmergencyRecoverPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [loginCode, setLoginCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState<RecoverFormProblem | null>(null);
  const [failure, setFailure] = useState<RecoverFailure | null>(null);
  const [waitMinutes, setWaitMinutes] = useState(15);
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const refs = {
    loginCode: useRef<HTMLInputElement>(null),
    recoveryCode: useRef<HTMLInputElement>(null),
    newPassword: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  useEffect(() => { refs.loginCode.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 回数超えの間は釦を灰色にする。待ち時間が過ぎたら戻す
  useEffect(() => {
    if (blockedUntil === null) return;
    const ms = Math.max(0, blockedUntil - Date.now());
    const timer = window.setTimeout(() => { setBlockedUntil(null); setFailure(null); }, ms);
    return () => window.clearTimeout(timer);
  }, [blockedUntil]);

  const blocked = blockedUntil !== null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || blocked) return;
    const p = recoverFormProblem({ loginCode, recoveryCode, newPassword, confirm });
    setProblem(p);
    setFailure(null);
    if (p) {
      const target = p === 'tooShort' ? 'newPassword' : p === 'mismatch' ? 'confirm' : p;
      refs[target].current?.focus();
      return;
    }
    setBusy(true);
    try {
      await emergencyLockApi.recover({
        loginCode: loginCode.trim(), recoveryCode: recoveryCode.trim(), newPassword, deviceId: loginDeviceId(),
      });
      setDone(true);
      setNewPassword('');
      setConfirm('');
      setRecoveryCode('');
    } catch (err) {
      const kind = classifyRecoverError(err);
      setFailure(kind);
      if (kind === 'tooMany') {
        const minutes = recoverRetryMinutes(err);
        setWaitMinutes(minutes);
        setBlockedUntil(Date.now() + minutes * 60_000);
      } else if (kind === 'invalid') {
        refs.recoveryCode.current?.select();
      }
    } finally {
      setBusy(false);
    }
  };

  const problemText = problem === 'loginCode' ? t('emergencyRecover.emptyLoginId')
    : problem === 'recoveryCode' ? t('emergencyRecover.emptyCode')
      : problem === 'newPassword' ? t('emergencyRecover.emptyPassword')
        : problem === 'tooShort' ? t('emergencyRecover.tooShort')
          : problem === 'mismatch' ? t('emergencyRecover.mismatch') : null;

  let notice: React.ReactNode = null;
  if (problemText) {
    notice = <Box tone="error" lines={[problemText]} />;
  } else if (failure === 'invalid') {
    notice = <Box tone="error" lines={[t('emergencyRecover.invalid'), t('emergencyRecover.notChanged')]} />;
  } else if (failure === 'tooShort') {
    notice = <Box tone="error" lines={[t('emergencyRecover.tooShort')]} />;
  } else if (failure === 'tooMany') {
    notice = <Box tone="error" lines={[t('emergencyRecover.tooMany'), t('emergencyRecover.tooManyWait', { minutes: waitMinutes })]} />;
  } else if (failure === 'other') {
    notice = <Box tone="error" lines={[t('emergencyRecover.failed')]} />;
  }

  return (
    <div className="system-page auth-login-page" data-system-page="EmergencyRecoverPage"><AuthShell immersive>
      <div className="mx-auto w-full max-w-[480px]">
        <h2 className="text-2xl font-bold tracking-tight text-content-heading">{t('emergencyRecover.title')}</h2>
        <p className="mt-2 mb-6 text-sm text-content-secondary">{t('emergencyRecover.sub')}</p>

        {done ? (
          <div className="flex flex-col gap-4" data-testid="recover-done">
            <Box tone="ok" lines={[t('emergencyRecover.done'), t('emergencyRecover.doneUsed'), t('emergencyRecover.doneNext')]} />
            <Button size="lg" className="w-full min-h-[50px] text-base" onClick={() => navigate('/login', { replace: true })}>
              {t('emergencyRecover.toLogin')}
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
            <Input ref={refs.loginCode} label={t('emergencyRecover.loginId')} value={loginCode} autoComplete="username"
              autoCapitalize="none" spellCheck={false} data-testid="recover-login"
              onChange={e => { setLoginCode(toHalfWidthLoginInput(e.target.value)); setProblem(null); setFailure(f => (f === 'tooMany' ? f : null)); }} />
            <Input ref={refs.recoveryCode} label={t('emergencyRecover.code')} value={recoveryCode} autoComplete="off"
              autoCapitalize="characters" spellCheck={false} className="font-mono tracking-wider" data-testid="recover-code"
              onChange={e => { setRecoveryCode(normalizeRecoveryCodeInput(e.target.value)); setProblem(null); setFailure(f => (f === 'tooMany' ? f : null)); }} />
            <Input ref={refs.newPassword} type="password" showPasswordToggle label={t('emergencyRecover.newPassword')} value={newPassword}
              autoComplete="new-password" data-testid="recover-new"
              onChange={e => { setNewPassword(e.target.value); setProblem(null); }} />
            <Input ref={refs.confirm} type="password" showPasswordToggle label={t('emergencyRecover.confirm')} value={confirm}
              autoComplete="new-password" data-testid="recover-confirm"
              onChange={e => { setConfirm(e.target.value); setProblem(null); }} />
            {/* 111: 知らせは釦の上の予約枠に出す（出ても釦が押し下がらない） */}
            <ReservedSlot heightClass="h-[4.5rem]">{notice}</ReservedSlot>
            <Button type="submit" size="lg" className="w-full min-h-[50px] text-base" disabled={blocked}
              aria-disabled={busy || undefined} data-testid="recover-submit">
              {busy ? <><Spinner className="h-5 w-5" />{t('emergencyRecover.sending')}</> : t('emergencyRecover.submit')}
            </Button>
          </form>
        )}

        <p className="mt-6 text-center text-sm">
          <Link to="/login" className="text-content-tertiary hover:underline" data-testid="recover-back">{t('emergencyRecover.back')}</Link>
        </p>
      </div>
    </AuthShell></div>
  );
}

function Box({ tone, lines }: { tone: 'error' | 'ok'; lines: string[] }) {
  const cls = tone === 'error'
    ? 'border-[#f1b8b4] bg-[#fdecec] text-[#8a1c16] dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
    : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} data-no-jump="reserved" className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      <p className="font-semibold">{lines[0]}</p>
      {lines.slice(1).map(l => <p key={l} className="mt-0.5">{l}</p>)}
    </div>
  );
}
