import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { landingPath } from '../navConfig';
import { useI18n } from '../i18n/useI18n';

/**
 * ルートレベルのロールガード（F6）。
 *
 * 以前は「メニューから隠す」だけで、URL 直打ちならどのページにも入れた
 * （ページ内ガードを手書きした 3 ページを除く）。ロール制限のあるルートは
 * すべてこのコンポーネントで包む — ページごとに守衛を手書きしない。
 * バックエンド側の @RequireRole と対で三層（メニュー/ルート/API)を揃える。
 */
export default function RequireRole({ roles, children }: { roles: string[]; children: ReactNode }) {
  const role = useAuthStore(s => s.role);
  if (!role || !roles.includes(role)) {
    return <AccessDenied />;
  }
  return <>{children}</>;
}

/** 共用のアクセス拒否画面（旧: TaxReport/SyncHealth/ExpenseAccounts が各自手書きしていた） */
export function AccessDenied() {
  const { t } = useI18n();
  const role = useAuthStore(s => s.role);
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 p-6 text-center">
      <div className="w-16 h-16 rounded-2xl bg-surface-alt flex items-center justify-center">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8 text-content-tertiary">
          <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
        </svg>
      </div>
      <div>
        <h2 className="text-lg font-bold text-content">{t('accessDenied.title')}</h2>
        <p className="text-sm text-content-secondary mt-1">
          {t('accessDenied.help')}
        </p>
      </div>
      <Link
        to={landingPath(role)}
        className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500 transition-colors"
      >
        {t('accessDenied.back')}
      </Link>
    </div>
  );
}
