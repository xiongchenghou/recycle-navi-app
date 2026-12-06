import { useI18n } from '../../i18n/useI18n';
import type { SlipDraft } from '../../types';
import { hhmm, isWaiting, monthDay } from '../../utils/secondWeigh';
import { jstToday } from '../../utils/transitionalDeduction';

interface Props {
  matches: SlipDraft[];
  /** いま選んでいるお客様（違う客の待ちには一行添える） */
  customerName?: string;
  busy: boolean;
  onContinue: (row: SlipDraft) => void;
  onSeparate: () => void;
}

/**
 * 車号の下に浮く「⏸ この車に 1 回目があります」（V179・D 草稿 v1）。
 *
 * <p>🔴 裁定 111: 車号欄の下へ絶対配置で浮かせる（下の欄を押し下げない）。出る間は車号の候補を出さない。
 * 1 件なら Enter で続ける・2 件以上は選ばないと進まない（Enter は効かない）・Esc は別の伝票として打つ。</p>
 */
export default function PendingPlateNotice({ matches, customerName, busy, onContinue, onSeparate }: Props) {
  const { t } = useI18n();
  const today = jstToday();
  const single = matches.length === 1;
  const title = single
    ? t('secondWeigh.notice.title', {
      rounds: (matches[0].pendingRound ?? 2) > 2 ? t('secondWeigh.rounds.many', { n: (matches[0].pendingRound ?? 2) - 1 }) : t('secondWeigh.rounds.one'),
    })
    : t('secondWeigh.notice.multi', { n: matches.length });
  return (
    <div data-testid="pending-plate-notice" role="dialog" aria-label={title}
      className="absolute left-0 top-full z-30 mt-1 w-[26rem] max-w-[90vw] rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm text-amber-950 shadow-xl dark:border-amber-300 dark:bg-amber-950 dark:text-amber-50">
      <div className="font-bold">{title}</div>
      <ul className="mt-2 space-y-2">
        {matches.map(r => {
          const day = (r.pendingAt ?? '').slice(0, 10);
          const time = day && day !== today ? `${monthDay(r.pendingAt)} ${hhmm(r.pendingAt)}` : hhmm(r.pendingAt);
          const otherCustomer = !!customerName && !!r.customerName && r.customerName !== customerName;
          return (
            <li key={r.id} data-testid="pending-plate-notice-row" className="rounded-lg bg-white/70 px-3 py-2 dark:bg-black/30">
              <div className="tabular-nums">
                {t('secondWeigh.notice.meta', {
                  time, rows: r.itemCount, amount: (r.totalAmount ?? 0).toLocaleString(), by: r.pendingByName ?? '',
                })}
                {r.plateDetail ? `・${r.plateDetail}` : ''}
                {r.customerName ? `・${r.customerName}` : ''}
              </div>
              {otherCustomer && <div className="mt-0.5 text-[12px] font-semibold text-[#b25000] dark:text-orange-200">{t('secondWeigh.notice.otherCustomer', { name: r.customerName ?? '' })}</div>}
              {!isWaiting(r) && <div className="mt-0.5 text-[12px] font-semibold">{t('secondWeigh.notice.inUse', { name: r.resumedByName ?? r.holderName ?? '' })}</div>}
              {!single && (
                <button type="button" disabled={busy} onMouseDown={e => e.preventDefault()} onClick={() => onContinue(r)}
                  className="mt-1.5 rounded-lg bg-[#0071e3] px-3 py-1 text-[13px] font-bold text-white hover:bg-[#0062c4] disabled:opacity-50">
                  {t('secondWeigh.notice.pick')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex gap-2">
        {single && (
          <button type="button" disabled={busy} data-testid="pending-plate-continue" onMouseDown={e => e.preventDefault()} onClick={() => onContinue(matches[0])}
            className="rounded-lg bg-[#0071e3] px-3 py-1.5 text-[13px] font-bold text-white hover:bg-[#0062c4] disabled:opacity-50">
            {t('secondWeigh.notice.continue')}
          </button>
        )}
        <button type="button" data-testid="pending-plate-separate" onMouseDown={e => e.preventDefault()} onClick={onSeparate}
          className="rounded-lg border border-amber-600 bg-white px-3 py-1.5 text-[13px] text-amber-950 hover:bg-amber-100 dark:bg-transparent dark:text-amber-50">
          {t('secondWeigh.notice.separate')}
        </button>
      </div>
    </div>
  );
}
