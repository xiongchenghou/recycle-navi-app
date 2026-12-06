import { useEffect, useSyncExternalStore } from 'react';
import { lookupApi } from '../api/lookup';
import { useI18n } from '../i18n/useI18n';
import { isLockedDown, LOCKDOWN_PROBE_MS, subscribeLockdown } from '../lib/lockdown';

/**
 * 緊急ロック中の停止画面（裁定 300・D 稿 D-2 と同じ作業員向けの暗い画面）。
 * 下の画面の上に被せるだけで外さない —— 解除されたら消え、入力の途中もそのまま残る。
 * 止まっている間は 5 秒ごとに端末の確認（GET /company-lookup/session）で今の状態を聞く。止めた理由は言わない。
 */
export default function LockdownOverlay() {
  const { t } = useI18n();
  const locked = useSyncExternalStore(subscribeLockdown, isLockedDown, () => false);

  useEffect(() => {
    if (!locked) return;
    const timer = window.setInterval(() => {
      lookupApi.session().catch(() => undefined);
    }, LOCKDOWN_PROBE_MS);
    return () => window.clearInterval(timer);
  }, [locked]);

  if (!locked) return null;
  return (
    <div
      className="fixed inset-0 z-[10000] flex flex-col items-center justify-center gap-5 px-6 text-center"
      style={{ backgroundColor: '#1c1c1e', color: '#f5f5f7' }}
      role="alert"
      data-testid="lookup-lockdown"
    >
      <div className="flex h-28 w-28 items-center justify-center rounded-full" style={{ backgroundColor: '#3a1515' }}>
        <svg className="h-14 w-14" fill="none" viewBox="0 0 24 24" stroke="#ff6961" strokeWidth={2} aria-hidden>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
          />
        </svg>
      </div>
      <p className="font-bold" style={{ fontSize: 44, lineHeight: 1.25 }}>{t('lockdown.title')}</p>
      <p style={{ fontSize: 22, lineHeight: 1.5 }}>
        {t('lockdown.line')}
        <br />
        {t('lockdown.resume')}
      </p>
      <p style={{ fontSize: 18, color: '#a1a1a6' }}>{t('lockdown.noAction')}</p>
    </div>
  );
}
