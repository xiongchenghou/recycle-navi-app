import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import {
  DATA_STATUS_FIELDS,
  DATA_STATUS_OPTIONS,
  toggleDataStatus,
  type DataStatusCounts,
  type DataStatusFilter,
} from '../../utils/customerDataStatus';

interface Props {
  filter: DataStatusFilter;
  /** 後端の人数（その項目自身の条件だけ外した数＝押せばその人数になる）。未取得なら数を出さない */
  counts?: DataStatusCounts;
  onChange: (next: DataStatusFilter) => void;
  /** 隠した（休眠）顧客の人数。渡すと右端に「隠した顧客 N」の入口を出す */
  hiddenCount?: number;
  onShowHidden?: () => void;
}

/**
 * 顧客管理「資料の状態」の絞り込み（大王 2026-10-22 方案 1）。4 項それぞれ「全部／有／欠」（氏名は「全部／全名／姓だけ／不確定」）で、叠加は AND。
 * 判定と人数は後端（CustomerDataStatusSql）。ここは押した値を親へ返すだけ。
 */
export default function CustomerDataStatusBar({ filter, counts, onChange, hiddenCount, onShowHidden }: Props) {
  const { t, locale } = useI18n();
  const fmt = (n: number) => n.toLocaleString(locale);
  return (
    <div
      className="system-panel flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface-card px-4 py-3"
      data-testid="data-status-bar"
    >
      <span className="system-label text-sm font-bold text-content-primary">{t('dataStatus.title')}</span>
      {DATA_STATUS_FIELDS.map((field) => (
        <div key={field} role="group" aria-label={t(`dataStatus.field.${field}` as TranslationKey)}
          className="flex items-center gap-1" data-testid={`data-status-${field}`}>
          <span className="system-caption text-xs text-content-secondary mr-1">
            {t(`dataStatus.field.${field}` as TranslationKey)}
          </span>
          {[null, ...DATA_STATUS_OPTIONS[field]].map((option) => {
            const choice = option?.value ?? null;
            const pressed = (filter[field] ?? null) === choice;
            const n = option ? counts?.[field]?.[option.countKey] : undefined;
            const label = option === null
              ? t('dataStatus.choice.all')
              : t(`dataStatus.choice.${field}.${option.countKey}` as TranslationKey);
            return (
              <button
                key={choice ?? 'all'}
                data-choice={choice ?? 'ALL'}
                type="button"
                aria-pressed={pressed}
                onClick={() => onChange(toggleDataStatus(filter, field, choice))}
                className="system-action system-option min-h-touch md:min-h-[36px] rounded-lg border px-2.5 py-1 text-sm"
              >
                {label}
                {n !== undefined && <span className="system-number ml-1 tabular-nums text-content-secondary">{fmt(n)}</span>}
              </button>
            );
          })}
        </div>
      ))}
      {onShowHidden && hiddenCount !== undefined && (
        <button
          type="button"
          onClick={onShowHidden}
          data-testid="data-status-hidden"
          className="system-action ml-auto min-h-touch md:min-h-[36px] rounded-lg border border-line px-2.5 py-1 text-sm text-content-secondary hover:bg-surface-hover"
        >
          {t('customerBatch.hidden.entry', { count: fmt(hiddenCount) })}
        </button>
      )}
    </div>
  );
}
