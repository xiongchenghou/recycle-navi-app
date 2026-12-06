import { useI18n } from '../../i18n/useI18n';
import Button from './Button';

/**
 * 一覧の最初の読み込みが失敗したとき、表の場所に出す（「0 件」「データなし」と嘘をつかない・稿 E ①）。
 * 再読み込みの釦は必ず残す —— 出口を消さない。再読み込みで失敗したときは行を消さず `StaleNotice` を使う。
 */
export default function LoadFailedPanel({ onRetry, message, className = '', testId }: {
  onRetry: () => void;
  message?: string;
  className?: string;
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <div role="alert" data-testid={testId} className={`flex flex-col items-center gap-3 px-4 py-10 text-center ${className}`}>
      <p className="text-sm font-medium text-content-secondary">{message ?? t('ui.loadFailed.title')}</p>
      <Button variant="secondary" size="sm" onClick={onRetry}>{t('ui.loadFailed.retry')}</Button>
    </div>
  );
}
