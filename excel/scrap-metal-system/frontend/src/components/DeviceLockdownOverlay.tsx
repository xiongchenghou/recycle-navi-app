import { useEffect, useSyncExternalStore } from 'react';
import { useI18n } from '../i18n/useI18n';
import { isDeviceLockedDown, LOCKDOWN_PROBE_MS, subscribeDeviceLockdown } from '../utils/deviceLockdown';

/**
 * 緊急ロック中の端末の停止画面（裁定 300・D 稿 D-1 / D-2）。
 * 下の画面の上に被せるだけで外さない —— 解除されたら消え、元の画面（入力の途中も）がそのまま残る。
 * 止まっている間は {@link LOCKDOWN_PROBE_MS} ごとに probe で今の状態を確かめる。
 * 止めた理由は言わない（客にも作業員にも）。
 */
export default function DeviceLockdownOverlay({ variant, probe, staffLine }: {
  /** customer＝受付 iPad（客が見る・明るい）/ staff＝外場タブレット（作業員・暗い） */
  variant: 'customer' | 'staff';
  probe: () => Promise<void>;
  /** staff の 2 行目（「外場の入力は使えません。」） */
  staffLine?: string;
}) {
  const locked = useSyncExternalStore(subscribeDeviceLockdown, isDeviceLockedDown, () => false);

  useEffect(() => {
    if (!locked) return;
    const timer = window.setInterval(() => { void probe(); }, LOCKDOWN_PROBE_MS);
    return () => window.clearInterval(timer);
  }, [locked, probe]);

  if (!locked) return null;
  return variant === 'customer' ? <CustomerScreen /> : <StaffScreen line={staffLine} />;
}

/** 受付 iPad の 3 行目は言語の切り替えに関わらず固定（D 稿 D-1）。客がどの言語でも読める */
const CUSTOMER_MULTILINGUAL = 'Currently unavailable · 暂停使用';

function CustomerScreen() {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-[10000] flex flex-col items-center justify-center gap-5 px-6 text-center"
      style={{ backgroundColor: '#fbfbfd', color: '#1d1d1f' }} role="alert" data-testid="device-lockdown-customer">
      <div className="flex h-28 w-28 items-center justify-center rounded-full" style={{ backgroundColor: '#e8f1fc' }}>
        <svg className="h-14 w-14" viewBox="0 0 24 24" fill="#0071e3" aria-hidden>
          <rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" />
        </svg>
      </div>
      <p className="font-bold" style={{ fontSize: 40, lineHeight: 1.25 }}>{t('deviceLockdown.customer.title')}</p>
      <p style={{ fontSize: 24 }}>{t('deviceLockdown.customer.sub')}</p>
      <p style={{ fontSize: 18, color: '#6e6e73' }}>{CUSTOMER_MULTILINGUAL}</p>
    </div>
  );
}

function StaffScreen({ line }: { line?: string }) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-[10000] flex flex-col items-center justify-center gap-5 px-6 text-center"
      style={{ backgroundColor: '#1c1c1e', color: '#f5f5f7' }} role="alert" data-testid="device-lockdown-staff">
      <div className="flex h-28 w-28 items-center justify-center rounded-full" style={{ backgroundColor: '#3a1515' }}>
        <svg className="h-14 w-14" fill="none" viewBox="0 0 24 24" stroke="#ff6961" strokeWidth={2} aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
        </svg>
      </div>
      <p className="font-bold" style={{ fontSize: 44, lineHeight: 1.25 }}>{t('deviceLockdown.staff.title')}</p>
      <p style={{ fontSize: 22, lineHeight: 1.5 }}>
        {line && <>{line}<br /></>}
        {t('deviceLockdown.staff.resume')}
      </p>
      <p style={{ fontSize: 18, color: '#a1a1a6' }}>{t('deviceLockdown.staff.noAction')}</p>
    </div>
  );
}
