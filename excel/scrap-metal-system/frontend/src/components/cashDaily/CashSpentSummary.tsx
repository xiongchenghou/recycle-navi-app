import { useI18n } from '../../i18n/useI18n';
import type { CashSpentRow } from '../../types/cashDaily';
import { yen } from '../../utils/cashDaily';
import { summarizeSpent } from '../../utils/cashSpentSummary';

interface Props {
  rows: readonly CashSpentRow[];
  /** v3（印紙は決算時に現金箱から取り出す）か、旧口径（払うときに差し引いた）か */
  v3: boolean;
  /** 「↓ 明細を見る」: 下の整頁幅の表へ飛ぶ */
  onJump: () => void;
}

/**
 * ③ のカード（D 草稿 v2・2026-10-20 大王裁定「照 v2 做」）: 算账に要る数だけを置き、カードを伸ばさない。
 * 1 枚ずつの明細は下の整頁幅の表（一張一行・点開不要）。疑似同一取引は客ごとに 1 行だけ。
 */
export default function CashSpentSummary({ rows, v3, onJump }: Props) {
  const { t } = useI18n();
  const s = summarizeSpent(rows);
  const k = 'px-3 py-1.5 border-b border-line text-content-secondary';
  const v = 'px-3 py-1.5 border-b border-line text-right font-semibold whitespace-nowrap tabular-nums text-content';
  return (
    <div className="flex flex-col gap-2 pb-2" data-testid="cash-spent-summary">
      <p className="px-3 pt-2 text-xs text-content-secondary" data-testid="spent-sum-sub">
        {s.count === 0 ? t('cashDaily.b3s.empty') : t('cashDaily.b3s.sub', { count: s.count, customers: s.customers })}
      </p>
      <dl className="grid grid-cols-[1fr_auto] text-[13px]">
        <dt className={`${k} bg-blue-50 font-bold text-content dark:bg-blue-950/40`}>
          {t('cashDaily.b3s.gross')}{v3 && <span className="ml-1 text-[11px] font-normal text-content-tertiary">{t('cashDaily.b3s.grossHint')}</span>}
        </dt>
        <dd className={`${v} bg-blue-50 dark:bg-blue-950/40`} data-testid="spent-sum-gross">{yen(s.gross)}</dd>
        <dt className={k}>
          {t('cashDaily.b3s.stamp', { count: s.stampCount })}
          <span className="block text-[11px] text-content-tertiary">{t(v3 ? 'cashDaily.b3s.stampHintV3' : 'cashDaily.b3s.stampHintV2')}</span>
        </dt>
        <dd className={`${v} text-amber-800 dark:text-amber-200`} data-testid="spent-sum-stamp">{s.stampTotal ? `−${yen(s.stampTotal)}` : yen(0)}</dd>
        <dt className={k}>{t('cashDaily.b3s.net')}</dt>
        <dd className={v} data-testid="spent-sum-net">{yen(s.net)}</dd>
        {s.byOperator.length > 1 && s.byOperator.map((o, i) => (
          <div key={o.name} className="contents" data-testid={`spent-sum-op-${i}`}>
            <dt className={`${k} text-xs`}>{t('cashDaily.b3s.operator', { name: o.name, count: o.count })}</dt>
            <dd className={`${v} text-xs font-normal`}>{yen(o.gross)}</dd>
          </div>
        ))}
      </dl>
      {s.suspects.length > 0 && (
        <div data-no-jump="initial" role="status" data-testid="spent-sum-suspects"
          className="mx-3 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <b>{t('cashDaily.b3s.suspectTitle', { count: s.suspects.length })}</b>
          {s.suspects.map(x => t('cashDaily.b3s.suspectItem', { name: x.customerName, bundles: x.bundles, total: yen(x.total), times: x.stampTimes })).join(t('cashDaily.b3s.sep'))}
          <span className="mt-0.5 block">{t('cashDaily.b3s.suspectNote')}</span>
        </div>
      )}
      {s.count > 0 && (
        <button type="button" onClick={onJump} data-testid="spent-sum-jump"
          className="mx-3 h-9 rounded-lg border border-line text-sm font-bold text-blue-700 hover:bg-surface-alt dark:text-blue-300">
          {t('cashDaily.b3s.jump')}
        </button>
      )}
    </div>
  );
}
