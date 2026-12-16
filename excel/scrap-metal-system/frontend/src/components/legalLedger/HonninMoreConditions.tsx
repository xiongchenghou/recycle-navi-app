import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { DOC_KINDS, EMPTY_DETAIL, type DetailFilters } from '../../utils/honninSearch';
import { DateField } from '../ui';
import Modal from '../ui/Modal';
import SelectField from '../ui/SelectField';

/**
 * 「ほかの条件」の弾窗（大王 2026-12-17・草稿 YT1VQy1aPB11ETV31sKNZc）。条件を入れて「この条件で探す」。
 * 読めない条件があれば閉じずに、この中で理由を言う（後ろの画面に出しても見えない）。
 *
 * @param query 検索箱に残っている字（一緒に使うことを画面で言う）
 * @param onRun 探す。読めない条件があれば、その文を返す
 */
export default function HonninMoreConditions({ detail, onChange, query, onRun, onClose }: {
  detail: DetailFilters;
  onChange: (d: DetailFilters) => void;
  query: string;
  onRun: () => string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [problem, setProblem] = useState<string | null>(null);
  useBackClosesLayer({ isOpen: true, onClose, token: 'legalLedger:honninMore' });

  const change = (d: DetailFilters) => { setProblem(null); onChange(d); };
  const setD = <K extends keyof DetailFilters>(k: K, v: DetailFilters[K]) => change({ ...detail, [k]: v });
  const inputClass = 'h-11 max-md:h-touch w-full min-w-0 rounded-lg border border-line-strong bg-surface-input px-3 text-base text-content';
  const labelClass = 'flex min-w-0 flex-col gap-1 text-sm font-semibold text-content';
  const btn = 'system-action min-h-12 rounded-xl border border-line-strong bg-surface-card px-4 text-base font-semibold text-content hover:bg-surface-hover';

  return (
    <Modal title={t('honninSearch.detail.open')} ariaLabel={t('honninSearch.detail.open')} maxWidth="max-w-[760px]" mobileFull onClose={onClose}>
      <form data-testid="honnin-search-detail" className="p-5 max-md:p-4"
        onSubmit={e => { e.preventDefault(); setProblem(onRun()); }}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
          <div className={labelClass}>
            <span>{t('honninSearch.detail.date')}</span>
            <DateField kind="range" from={detail.from} to={detail.to} className="h-11 max-md:h-auto"
              ariaLabelFrom={t('honninSearch.detail.dateFrom')} ariaLabelTo={t('honninSearch.detail.dateTo')}
              onChange={r => change({ ...detail, from: r.from ?? '', to: r.to ?? '' })} />
          </div>
          <div className={labelClass}>
            <span>{t('honninSearch.detail.slipNo')}</span>
            <div className="flex items-center gap-2">
              <input inputMode="numeric" value={detail.noFrom} onChange={e => setD('noFrom', e.target.value)}
                aria-label={t('honninSearch.detail.slipNoFrom')} className={inputClass} />
              <span>〜</span>
              <input inputMode="numeric" value={detail.noTo} onChange={e => setD('noTo', e.target.value)}
                aria-label={t('honninSearch.detail.slipNoTo')} className={inputClass} />
            </div>
          </div>
          <label className={labelClass}>
            {t('honninSearch.detail.name')}
            <input value={detail.name} onChange={e => setD('name', e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.phone')}
            <input inputMode="tel" value={detail.phone} onChange={e => setD('phone', e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.birth')}
            <input value={detail.birth} onChange={e => setD('birth', e.target.value)} placeholder="S45.3.2" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.docNo')}
            <input value={detail.docNo} onChange={e => setD('docNo', e.target.value)} autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.plateNo')}
            <input inputMode="numeric" value={detail.plateNo} onChange={e => setD('plateNo', e.target.value)}
              placeholder="4753" autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.plate')}
            <input value={detail.plate} onChange={e => setD('plate', e.target.value)}
              placeholder={t('honninSearch.detail.platePlaceholder')} autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.docKind')}
            <SelectField value={detail.docKind} onChange={e => setD('docKind', e.target.value)} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              {DOC_KINDS.map(k => <option key={k.key} value={k.value}>{t(`honninSearch.docKind.${k.key}`)}</option>)}
            </SelectField>
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.party')}
            <SelectField value={detail.party} onChange={e => setD('party', e.target.value as DetailFilters['party'])} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              <option value="INDIVIDUAL">{t('honninSearch.party.INDIVIDUAL')}</option>
              <option value="CORPORATE">{t('honninSearch.party.CORPORATE')}</option>
            </SelectField>
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.printed')}
            <SelectField value={detail.printed} onChange={e => setD('printed', e.target.value as DetailFilters['printed'])} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              <option value="NEVER">{t('honninSearch.printed.NEVER')}</option>
              <option value="DONE">{t('honninSearch.printed.DONE')}</option>
            </SelectField>
          </label>
          <label className="flex min-h-11 max-md:min-h-touch items-center gap-2 self-end text-sm font-semibold text-content">
            <input type="checkbox" checked={detail.noImage} onChange={e => setD('noImage', e.target.checked)} className="h-5 w-5" />
            {t('honninSearch.detail.noImage')}
          </label>
        </div>

        {/* 理由・検索箱の字も使うことを言う 1 行（高さは最初から取ってある） */}
        <p data-testid="honnin-search-detail-note" aria-live="polite" className="mt-3 h-11 overflow-hidden text-sm leading-[22px]">
          {problem ? <span data-no-jump="reserved" className="font-semibold text-red-600 dark:text-red-400">{problem}</span>
            : query.trim() !== '' && <span data-no-jump="reserved" className="text-content-secondary">{t('honninSearch.detail.withQuery', { query: query.trim() })}</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => change(EMPTY_DETAIL)}>{t('honninSearch.detail.clear')}</button>
          <button type="button" className={`${btn} ml-auto`} onClick={onClose}>{t('honninSearch.detail.close')}</button>
          <button type="submit" data-testid="honnin-search-detail-run"
            className="system-action min-h-12 rounded-xl bg-blue-600 px-6 text-base font-bold text-white hover:bg-blue-700 max-md:basis-full">
            {t('honninSearch.detail.run')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
