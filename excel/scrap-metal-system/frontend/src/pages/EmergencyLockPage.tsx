import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { emergencyLockApi } from '../api/emergencyLock';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { Button, Input, Spinner } from '../components/ui';
import ReservedSlot from '../components/ui/ReservedSlot';
import {
  classifyLockPasswordError, currentLockIp, formatLockDate, formatLockTime, hasRecoveryCode, lockEventLabelKey,
  lockEventTone, recentLockEvents, recoveryCodePrintHtml, type EmergencyLockStatus, type LockPasswordFailure,
} from '../utils/emergencyLock';
import { isForbidden } from '../api/client';

/**
 * 緊急ロック（裁定 300・D 稿 UjANMGP16nSHWtTPFhrpiz の A/B/F）。特別アカウントだけの頁 —— メニューも業務画面も出さない。
 * - A: 通常 → 赤い大釦 → 頁の中の確認窓（ブラウザの確認は使わない・パスワードは聞かない）
 * - B: ロック中 → 赤い帯の「ロックを解除」→ パスワードを入れ直す窓
 * - F: 回復コード → パスワードを入れ直す → 平文を 1 回だけ出す（× なし・「控えました」だけで閉じる）
 */
const RED = '#c8343a';

type Dialog = null | 'confirmLock' | 'unlock' | 'askRecovery' | { code: string; issuedAt: string };

export default function EmergencyLockPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const operatorName = useAuthStore(s => s.operatorName);
  const logout = useAuthStore(s => s.logout);
  const replaceToken = useAuthStore(s => s.replaceToken);

  const [status, setStatus] = useState<EmergencyLockStatus | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'forbidden'>('loading');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [lockError, setLockError] = useState(false);

  const load = useCallback(async () => {
    setLoadState('loading');
    try {
      const res = await emergencyLockApi.status();
      setStatus(res.data);
      setLoadState('ready');
    } catch (e) {
      setLoadState(isForbidden(e) ? 'forbidden' : 'failed');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const doLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const doLock = async () => {
    if (busy) return;
    setBusy(true);
    setLockError(false);
    try {
      const res = await emergencyLockApi.lock();
      // この端末の新しい鍵（古い鍵は世代が変わってもう通らない）
      if (res.data.token) replaceToken(res.data.token);
      setStatus(res.data);
      setDialog(null);
    } catch {
      setLockError(true);
    } finally {
      setBusy(false);
    }
  };

  const locked = status?.locked === true;

  return (
    <div className="system-page min-h-screen bg-surface-alt text-content" data-system-page="EmergencyLockPage">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface-card px-4 py-3 md:px-6">
        <h1 className="text-lg font-bold">{t('emergencyLock.topTitle')}</h1>
        <div className="flex items-center gap-3">
          <span className="rounded-full bg-content px-2.5 py-0.5 text-xs font-semibold text-surface-card" data-testid="emergency-chip">
            {t('emergencyLock.chip')}
          </span>
          <button type="button" onClick={doLogout}
            className="max-md:min-h-touch text-sm text-content-secondary hover:underline">
            {operatorName ? `${operatorName} · ` : ''}{t('emergencyLock.logout')}
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 p-4 md:p-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {loadState === 'loading' && <div className="flex justify-center py-16 lg:col-span-2"><Spinner className="h-8 w-8" /></div>}
        {loadState === 'forbidden' && (
          <div className="rounded-xl border border-line bg-surface-card p-6 lg:col-span-2">
            <p className="mb-4">{t('emergencyLock.notSpecial')}</p>
            <Button variant="secondary" onClick={() => navigate('/', { replace: true })}>{t('emergencyLock.back')}</Button>
          </div>
        )}
        {loadState === 'failed' && (
          <div className="rounded-xl border border-line bg-surface-card p-6 lg:col-span-2">
            <p className="mb-4 text-red-700 dark:text-red-300">{t('emergencyLock.loadFailed')}</p>
            <Button variant="secondary" onClick={() => void load()}>{t('emergencyLock.retry')}</Button>
          </div>
        )}

        {loadState === 'ready' && (
          <>
            <section className="min-w-0">
              {locked ? (
                <LockedPanel status={status} onUnlock={() => setDialog('unlock')} />
              ) : (
                <NormalPanel onLock={() => { setLockError(false); setDialog('confirmLock'); }} />
              )}
            </section>
            <aside className="flex min-w-0 flex-col gap-4">
              <LogCard status={status} />
              <RecoveryCard status={status} onIssue={() => setDialog('askRecovery')} />
            </aside>
          </>
        )}
      </main>

      {dialog === 'confirmLock' && (
        <DialogShell title={t('emergencyLock.confirm.title')} labelId="emergency-confirm-title">
          <p className="text-sm text-content-secondary">{t('emergencyLock.confirm.body')}</p>
          <ReservedSlot heightClass="h-7">
            {lockError && <p className="pt-1.5 text-sm text-red-700 dark:text-red-300" role="alert" data-no-jump="reserved">{t('emergencyLock.lockFailed')}</p>}
          </ReservedSlot>
          <div className="flex justify-between gap-3">
            <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>{t('emergencyLock.cancel')}</Button>
            <button type="button" onClick={() => void doLock()} aria-disabled={busy || undefined} data-testid="emergency-lock-confirm"
              className="system-button inline-flex min-h-touch items-center justify-center gap-1.5 rounded-md px-5 font-semibold text-white"
              style={{ backgroundColor: RED }}>
              {busy && <Spinner className="h-4 w-4" />}{t('emergencyLock.confirm.action')}
            </button>
          </div>
        </DialogShell>
      )}

      {dialog === 'unlock' && (
        <PasswordDialog
          title={t('emergencyLock.unlock.title')}
          body={t('emergencyLock.unlock.body')}
          action={t('emergencyLock.unlock.action')}
          onCancel={() => setDialog(null)}
          submit={async password => {
            const res = await emergencyLockApi.unlock(password);
            setStatus(res.data);
            setDialog(null);
          }}
        />
      )}

      {dialog === 'askRecovery' && (
        <PasswordDialog
          title={t('emergencyLock.recovery.askTitle')}
          body={t('emergencyLock.recovery.askBody')}
          action={t('emergencyLock.recovery.next')}
          onCancel={() => setDialog(null)}
          submit={async password => {
            const res = await emergencyLockApi.issueRecoveryCode(password);
            const { recoveryCode, ...rest } = res.data;
            setStatus(rest);
            setDialog({ code: recoveryCode, issuedAt: formatLockTime(rest.recoveryCodeIssuedAt ?? new Date().toISOString()) });
          }}
        />
      )}

      {dialog && typeof dialog === 'object' && (
        <RecoveryCodeDialog code={dialog.code} issuedAt={dialog.issuedAt} onDone={() => setDialog(null)} />
      )}
    </div>
  );
}

function NormalPanel({ onLock }: { onLock: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-2xl font-bold">{t('emergencyLock.topTitle')}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t('emergencyLock.lead')}</p>
      </div>
      <p className="flex items-center gap-2 text-base font-medium" data-testid="emergency-state-normal">
        <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden />
        {t('emergencyLock.stateNormal')}
      </p>
      <button type="button" onClick={onLock} data-testid="emergency-lock-button"
        className="flex h-24 w-full items-center justify-center gap-3 rounded-2xl text-2xl font-bold text-white shadow-sm hover:brightness-95"
        style={{ backgroundColor: RED }}>
        <LockIcon className="h-8 w-8" />
        {t('emergencyLock.lockButton')}
      </button>
      <div className="grid gap-3 md:grid-cols-3">
        <EffectBox tone="stop" title={t('emergencyLock.effect.login.title')} body={t('emergencyLock.effect.login.body')} />
        <EffectBox tone="stop" title={t('emergencyLock.effect.device.title')} body={t('emergencyLock.effect.device.body')} />
        <EffectBox tone="go" title={t('emergencyLock.effect.agent.title')} body={t('emergencyLock.effect.agent.body')} />
      </div>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-content-secondary">
        <li>{t('emergencyLock.note.thisPc')}</li>
        <li>{t('emergencyLock.note.unlock')}</li>
        <li>{t('emergencyLock.note.slack')}</li>
      </ul>
    </div>
  );
}

function LockedPanel({ status, onUnlock }: { status: EmergencyLockStatus | null; onUnlock: () => void }) {
  const { t } = useI18n();
  const time = formatLockTime(status?.lockedAt);
  const ip = currentLockIp(status);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-4 text-white" style={{ backgroundColor: RED }}
        data-testid="emergency-locked-banner">
        <div className="flex items-center gap-3">
          <LockIcon className="h-8 w-8 shrink-0" />
          <div>
            <p className="text-2xl font-bold">{t('emergencyLock.locked.title')}</p>
            <p className="text-sm opacity-90">
              {ip ? t('emergencyLock.locked.since', { time, ip }) : t('emergencyLock.locked.sinceNoIp', { time })}
            </p>
          </div>
        </div>
        <button type="button" onClick={onUnlock} data-testid="emergency-unlock-button"
          className="min-h-touch rounded-lg bg-white px-5 py-2.5 text-base font-bold hover:bg-white/90" style={{ color: RED }}>
          {t('emergencyLock.unlockButton')}
        </button>
      </div>
      <div className="rounded-xl border border-line bg-surface-card p-4">
        <h3 className="mb-2 font-semibold">{t('emergencyLock.stopped.title')}</h3>
        <dl className="divide-y divide-line text-sm">
          {[t('emergencyLock.stopped.login'), t('emergencyLock.stopped.devices')].map(label => (
            <div key={label} className="flex items-center justify-between gap-3 py-2">
              <dt>{label}</dt>
              <dd className="font-semibold" style={{ color: RED }}>{t('emergencyLock.stopped.state')}</dd>
            </div>
          ))}
        </dl>
      </div>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-content-secondary">
        <li>{t('emergencyLock.locked.note1')}</li>
        <li>{t('emergencyLock.locked.note2')}</li>
      </ul>
    </div>
  );
}

function EffectBox({ tone, title, body }: { tone: 'stop' | 'go'; title: string; body: string }) {
  const stop = tone === 'stop';
  return (
    <div className={`rounded-xl border p-3 ${stop
      ? 'border-[#f1b8b4] bg-[#fdecec] text-[#8a1c16] dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
      : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'}`}>
      <p className="mb-1 font-semibold">{title}</p>
      <p className="text-sm">{body}</p>
    </div>
  );
}

const TONE_CLASS: Record<ReturnType<typeof lockEventTone>, string> = {
  lock: 'text-[#c8343a] dark:text-red-300',
  unlock: 'text-emerald-700 dark:text-emerald-300',
  code: 'text-[#0058b0] dark:text-blue-300',
  other: 'text-content-secondary',
};

function LogCard({ status }: { status: EmergencyLockStatus | null }) {
  const { t } = useI18n();
  const events = recentLockEvents(status?.events);
  return (
    <div className="rounded-xl border border-line bg-surface-card p-4" data-testid="emergency-log">
      <h3 className="mb-2 font-semibold">{t('emergencyLock.log.title')}</h3>
      {events.length === 0 ? (
        <p className="py-3 text-sm text-content-tertiary">{t('emergencyLock.log.empty')}</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {events.map((e, i) => {
            const key = lockEventLabelKey(e.action);
            return (
              <li key={`${e.occurredAt}-${i}`} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-2 py-1.5">
                <span className="tabular-nums text-content-secondary">{formatLockTime(e.occurredAt)}</span>
                <span className={`font-semibold ${TONE_CLASS[lockEventTone(e.action)]}`}>{key ? t(key) : (e.action ?? '—')}</span>
                <span className="truncate font-mono text-xs text-content-tertiary">{e.clientIp ?? ''}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RecoveryCard({ status, onIssue }: { status: EmergencyLockStatus | null; onIssue: () => void }) {
  const { t } = useI18n();
  const issued = hasRecoveryCode(status);
  return (
    <div className="min-h-[206px] rounded-xl border border-line bg-surface-card p-4" data-testid="emergency-recovery">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('emergencyLock.recovery.title')}</h3>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${issued
          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
          : 'bg-[#fdecec] text-[#8a1c16] dark:bg-red-950 dark:text-red-200'}`}>
          {issued ? t('emergencyLock.recovery.issued') : t('emergencyLock.recovery.none')}
        </span>
      </div>
      {issued ? (
        <div className="space-y-1 text-sm text-content-secondary">
          <p>{t('emergencyLock.recovery.issuedBody', { date: formatLockDate(status?.recoveryCodeIssuedAt) })}</p>
          <p>{t('emergencyLock.recovery.issuedBody2')}</p>
        </div>
      ) : (
        <p className="text-sm text-content-secondary">{t('emergencyLock.recovery.noneBody')}</p>
      )}
      <Button className="mt-4 w-full" variant={issued ? 'secondary' : 'primary'} onClick={onIssue} data-testid="emergency-recovery-issue">
        {issued ? t('emergencyLock.recovery.reissue') : t('emergencyLock.recovery.issue')}
      </Button>
    </div>
  );
}

/** 頁の中の窓（ブラウザの確認は使わない）。Escape・外側の押下では閉じない（押し間違いで閉じない） */
function DialogShell({ title, labelId, width = 'max-w-md', children }: { title: string; labelId: string; width?: string; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={labelId}
        className={`system-panel flex w-full ${width} flex-col gap-4 rounded-2xl bg-surface-card p-5 shadow-2xl`}>
        <h2 id={labelId} className="text-lg font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

function PasswordDialog({ title, body, action, onCancel, submit }: {
  title: string; body: string; action: string; onCancel: () => void; submit: (password: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LockPasswordFailure | 'empty' | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!password) { setFailure('empty'); ref.current?.focus(); return; }
    setBusy(true);
    setFailure(null);
    try {
      await submit(password);
    } catch (err) {
      setFailure(classifyLockPasswordError(err));
      ref.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const message = failure === null ? null
    : failure === 'empty' ? t('emergencyLock.passwordEmpty')
      : failure.kind === 'wrong' ? t('emergencyLock.passwordWrong')
        : failure.message ?? t('emergencyLock.failed');

  return (
    <DialogShell title={title} labelId="emergency-password-title">
      <form onSubmit={send} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-content-secondary">{body}</p>
        <Input ref={ref} type="password" showPasswordToggle label={t('emergencyLock.password')} value={password}
          autoComplete="current-password" data-testid="emergency-password"
          onChange={e => { setPassword(e.target.value); setFailure(null); }} />
        <ReservedSlot heightClass="h-11">
          {message && <p className="text-sm font-medium text-red-700 dark:text-red-300" role="alert" data-no-jump="reserved" data-testid="emergency-password-error">{message}</p>}
        </ReservedSlot>
        <div className="flex justify-between gap-3">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>{t('emergencyLock.cancel')}</Button>
          <Button type="submit" aria-disabled={busy || undefined} data-testid="emergency-password-submit">
            {busy && <Spinner className="h-4 w-4" />}{action}
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}

function RecoveryCodeDialog({ code, issuedAt, onDone }: { code: string; issuedAt: string; onDone: () => void }) {
  const { t } = useI18n();
  const print = () => {
    // 印刷は隠した iframe で（この頁を印刷しない・コードを URL に載せない）
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    frame.onload = () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      window.setTimeout(() => frame.remove(), 60_000);
    };
    frame.srcdoc = recoveryCodePrintHtml({ code, issuedAt });
    document.body.appendChild(frame);
  };
  return (
    <DialogShell title={t('emergencyLock.recovery.showTitle')} labelId="emergency-code-title" width="max-w-[560px]">
      <div className="select-all rounded-xl border-2 border-dashed border-[#0071e3] px-4 py-5 text-center font-mono text-[30px] font-bold tracking-wider break-all"
        data-testid="emergency-recovery-code">
        {code}
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>{t('emergencyLock.recovery.rule.write')}</li>
        <li className="font-bold">{t('emergencyLock.recovery.rule.noPhoto')}</li>
        <li>{t('emergencyLock.recovery.rule.reissue')}</li>
        <li>{t('emergencyLock.recovery.rule.once')}</li>
        <li>{t('emergencyLock.recovery.rule.close')}</li>
      </ul>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onClick={print} data-testid="emergency-recovery-print">{t('emergencyLock.recovery.print')}</Button>
        <Button onClick={onDone} data-testid="emergency-recovery-done">{t('emergencyLock.recovery.done')}</Button>
      </div>
    </DialogShell>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
    </svg>
  );
}
