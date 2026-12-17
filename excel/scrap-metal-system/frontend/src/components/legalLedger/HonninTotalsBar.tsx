import { useI18n } from '../../i18n/useI18n';
import { periodText, qtyNumber, type HonninTotals } from '../../utils/honninTotals';

/**
 * 名前のすぐ下の合計（何回・何 kg・いくら・いつからいつまで）。
 * 待っている間も同じ枠を出しておき、届いたら数字だけを差し替える（裁定 111: 下の伝票を動かさない）。
 *
 * @param people null = 1 人を選んでいる。数 = 全部の伝票（その人数）
 */
export default function HonninTotalsBar({ totals, failed, people, onMore, onRetry }: {
  totals: HonninTotals | null;
  failed: boolean;
  people: number | null;
  onMore: () => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const num = (n: number) => n.toLocaleString('en-US');
  const label = 'block text-[13px] leading-5 text-content-secondary';
  const value = `block whitespace-nowrap text-[22px] font-bold leading-8 tabular-nums ${totals ? 'text-content-heading' : 'text-content-tertiary'}`;
  const small = 'ml-1 text-sm font-semibold leading-4';
  /** 単位が 3 つ以上なら字を小さくし、入り切らなければ同じ高さの中で 2 行に折る（金額に重ねない・下の伝票も動かさない） */
  const many = (totals?.qty.length ?? 0) > 2;
  const wait = failed ? '—' : '…';
  return (
    <div className="hs-sum bg-surface-alt" data-testid="honnin-search-totals" aria-live="polite" aria-busy={!totals && !failed}>
      <div className="hs-sum-c">
        <span className={label}>{people === null ? t('honninSearch.totals.count') : t('honninSearch.totals.countAll', { n: num(people) })}</span>
        <b className={value}>{totals ? <>{num(totals.count)}<small className={small}>{t('honninSearch.totals.times')}</small></> : wait}</b>
      </div>
      <div className="hs-sum-q">
        <span className={label}>{t('honninSearch.totals.qty')}</span>
        <b className={many ? 'flex h-8 flex-wrap content-center text-[15px] font-bold leading-4 tabular-nums text-content-heading' : value}>
          {totals ? (totals.qty.length ? totals.qty : [{ unit: 'kg', qty: 0 }]).map((q, i) => (
            <span key={q.unit} className="whitespace-nowrap">{i > 0 && <small className="mx-1 text-sm font-semibold leading-4">＋</small>}{qtyNumber(q)}<small className={small}>{q.unit}</small></span>
          )) : wait}
        </b>
      </div>
      <div className="hs-sum-y">
        <span className={label}>{t('honninSearch.totals.amount')}</span>
        <b className={value}>{totals ? `¥${num(totals.amount)}` : wait}</b>
      </div>
      <div className="hs-sum-d">
        <span className={label}>{t('honninSearch.totals.period')}</span>
        <b className="block whitespace-nowrap text-[15px] font-semibold leading-8 tabular-nums text-content">
          {failed ? <span className="text-red-600 dark:text-red-400">{t('honninSearch.totals.failed')}</span> : totals ? periodText(totals) || '—' : wait}
        </b>
      </div>
      <button type="button" data-testid="honnin-search-totals-more" disabled={!totals && !failed} onClick={failed ? onRetry : onMore}
        className="system-action border border-blue-600 dark:border-blue-400 bg-surface-card text-[15px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 disabled:opacity-40">
        {t(failed ? 'honninSearch.viewRetry' : 'honninSearch.totals.more')}
      </button>
    </div>
  );
}
