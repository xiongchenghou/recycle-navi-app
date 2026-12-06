import { Alert } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { LoginAttemptState } from '../../hooks/useLoginAttempt';
import { formatLockClock, shouldWarnRemaining, showLockdownNotice } from '../../utils/loginOutcome';

/**
 * ログインが通らなかったときの一言（ログイン頁と期限切れの小窓で共用・大王 2026-11-16「全按推荐」②⑤）。
 * 予約枠（ReservedSlot）の中に置く前提 —— 出ても消えても周りを動かさない（111）。
 *
 * - 締め出し: この端末だけか・この ID ごとかを分けて言い、管理者に解いてもらえることを添える
 * - やり直し中: 失敗とは言わない。自分でやり直していることと「やめる」を出す
 * - 間違い: 3 回目から「あと N 回」
 */
export default function LoginNotice({ state, onStop, kickedByLockdown = false }: {
  state: LoginAttemptState; onStop: () => void;
  /** ロックで作業中の画面から締め出されて来た（?lockdown=kicked）。送る前から停止の文を出す */
  kickedByLockdown?: boolean;
}) {
  const { t } = useI18n();

  if (showLockdownNotice(state, kickedByLockdown)) {
    return <LockdownNotice kicked={kickedByLockdown} />;
  }

  if (state.lockSeconds > 0) {
    const time = formatLockClock(state.lockSeconds);
    const key = state.lockScope === 'DEVICE' ? 'auth.login.lockedDevice'
      : state.lockScope === 'ACCOUNT' ? 'auth.login.lockedAccount' : 'auth.login.lockedLegacy';
    return (
      <Alert variant="warning" data-no-jump="reserved" data-testid="login-locked">
        <span className="tabular-nums">{t(key, { time })}</span>
      </Alert>
    );
  }

  if (state.retrying) {
    return (
      <Alert variant="info" data-no-jump="reserved" data-testid="login-retrying">
        <span className="flex-1 min-w-0">
          {state.retrying.reason === 'updating'
            ? <>
                {state.retrying.message && <span className="block font-semibold">{state.retrying.message}</span>}
                {t('auth.login.retryUpdating', { n: state.retrying.attempt })}
              </>
            : t('auth.login.retryOffline')}
        </span>
        <button type="button" onClick={onStop} data-testid="login-retry-stop"
          className="shrink-0 rounded-md px-2 py-0.5 font-semibold underline-offset-2 hover:underline">
          {t('auth.login.retryStop')}
        </button>
      </Alert>
    );
  }

  const failure = state.failure;
  if (!failure) return null;
  if (failure.kind === 'invalid') {
    return (
      <Alert variant="error" data-no-jump="reserved" data-testid="login-invalid">
        <span>
          {t('auth.login.invalidCredentials')}
          {shouldWarnRemaining(failure.remaining) && (
            <strong className="block font-semibold">{t('auth.login.remainingWarn', { n: failure.remaining })}</strong>
          )}
        </span>
      </Alert>
    );
  }
  const message = failure.kind === 'rejected' ? t('auth.login.requestRejected')
    : failure.kind === 'gaveUp' ? t('auth.login.gaveUp')
      : (failure.kind === 'other' && failure.message) || t('auth.login.error');
  return <Alert variant="error" data-no-jump="reserved">{message}</Alert>;
}

/** 緊急ロック中（D 稿 C）。止めた理由は言わない。締め出されて来た人には「閉じられました」を添える */
export function LockdownNotice({ kicked }: { kicked: boolean }) {
  const { t } = useI18n();
  return (
    <div role="alert" data-no-jump="reserved" data-testid="login-lockdown"
      className="rounded-lg border border-[#f1b8b4] bg-[#fdecec] px-3 py-1.5 text-sm text-[#8a1c16] dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <p className="font-semibold">{t('auth.login.lockdown')}</p>
      <p className="text-xs">{kicked ? `${t('auth.login.lockdownKicked')}${t('auth.login.lockdownResume')}` : t('auth.login.lockdownResume')}</p>
    </div>
  );
}
