import { useI18n } from '../../i18n/useI18n';
import { jstClock } from '../../utils/staleTime';
import Button from './Button';
import FloatingNotice from './FloatingNotice';

/**
 * 読み直しが失敗したとき、今の行を消さずに重ねて出す（稿 E ①・裁定 111＝下を押し下げない）。
 * `show` が偽なら何も出さない。`at` は最後に読めた時刻（無ければ時刻を言わない）。
 */
export default function StaleNotice({ show, at, onRetry, testId }: {
  show: boolean;
  at?: Date | null;
  onRetry: () => void;
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <FloatingNotice testId={testId}>
      {show && (
        <div role="alert" data-no-jump="float" className="flex flex-wrap items-center gap-3 p-4 text-sm text-content">
          <span>{at ? t('ui.stale.withTime', { time: jstClock(at) }) : t('ui.stale.noTime')}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>{t('ui.stale.retry')}</Button>
        </div>
      )}
    </FloatingNotice>
  );
}
