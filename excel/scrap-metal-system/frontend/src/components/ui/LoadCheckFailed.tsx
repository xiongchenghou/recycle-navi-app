import { useI18n } from '../../i18n/useI18n';

const ACTION_CLASS = 'rounded-md border border-current px-3 py-1 text-sm font-semibold hover:bg-red-100 dark:hover:bg-red-900/40';

/**
 * 「④ 等齐再画」で、警告を出すかどうかを決める要求だけが失敗したときに<b>警告の場所</b>へ出す 1 行
 * （D 設計 10-23: 主表は普通に出し、横幅の位置に「確認できませんでした・再確認」）。
 * 文言を渡せばそれを出す（頁ごとの具体的な失敗文）。釦は必ず残す —— 出口を消さない。
 */
export default function LoadCheckFailed({ onRetry, extraAction, message, className, testId }: {
  onRetry: () => void;
  /** 読み直す以外の出口（再確認の隣に同じ形で並べる） */
  extraAction?: { label: string; onClick: () => void };
  message?: string;
  className?: string;
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <div role="alert" data-no-jump="initial" data-testid={testId}
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200 ${className ?? ''}`}>
      <span>{message ?? t('ui.loadGate.failed')}</span>
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onRetry} className={ACTION_CLASS}>{t('ui.loadGate.retry')}</button>
        {extraAction && <button type="button" onClick={extraAction.onClick} className={ACTION_CLASS}>{extraAction.label}</button>}
      </span>
    </div>
  );
}
