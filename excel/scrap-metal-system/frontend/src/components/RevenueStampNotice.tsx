import { useI18n } from '../i18n/useI18n';
import { isPayLater } from '../utils/payLater';
import { shouldRemindRevenueStamp } from '../utils/slipNoteRow';
import { cashHandOverFace, STAMP_DUTY_AMOUNT } from '../utils/slipCashAdjustments';

/**
 * 印紙代 ¥200 の案内（Q-20260926-13）。大王 09-26:「三处都要明显提示，又不影响正常操作」。
 *
 * <p>置き場は 3 つで、形だけが違う:</p>
 * <ul>
 *   <li>`printConfirm` —「印刷は成功しましたか？」の中（開単画面・取引履歴の両方）。<b>現金の仕入は 5 万円未満でも</b>
 *       「お客様へお渡しする現金」を大きく出す（{@link cashHandOverFace}・Q-20260927-09）。5 万以上は赤枠で印紙代も言う。
 *       月結・振込は何も出さない（大王 10-31「只有现金才提」）</li>
 *   <li>`ledger` — 後日払いの支払画面（PayLaterPayDialog・その日に現金で渡す）の最上段の太い赤枠。出納帳へ記入する画面は金額カードの印紙の行が言う</li>
 *   <li>`totalLine` — 開単画面の合計の数字の<b>下</b>の小さな一行（従）。現金なら「合計 ¥X − 印紙代 ¥200」
 *       （主役の大きな数字は実際のお支払額）。月結・振込は出さない（大王 10-31）。
 *       焦点を取らず、大条の高さも変えない（一屏契約）。
 *       〔09-27 まで見出しの横の赤い小札 `badge` だった —— 見出しに重なって見え、格子の文字色の上書きで
 *       赤地に灰字になり、大王に「太丑了」と言われて置き換えた〕</li>
 * </ul>
 *
 * <p>出す・出さないの判断は `shouldRemindRevenueStamp` だけが持つ（ここに条件を書かない）。
 * 置き場を 1 つ足し忘れると、そこから支払へ進んだ伝票が案内なしで通る ——
 * 結線は `RevenueStampNotice.render.test.tsx` が見張る。</p>
 */
export type RevenueStampNoticeVariant = 'printConfirm' | 'ledger' | 'totalLine';

export default function RevenueStampNotice({
  totalAmount, slipType, slipStatus, paymentMethod, variant = 'printConfirm',
}: {
  totalAmount?: number | null;
  slipType?: string | null;
  slipStatus?: string | null;
  /** 現金払いのときだけ「実際のお支払額（合計 − ¥200）」を出す（BOARD #59・表示だけ）。未指定は現金扱い */
  paymentMethod?: string | null;
  variant?: RevenueStampNoticeVariant;
}) {
  const { t } = useI18n();
  // 後日払い: 今日は現金を渡さない。印紙代はお客様が伝票を持って来た日に支払画面（PayLaterPayDialog）が言う ——
  // 開単・印刷の今日「¥200 を受け取って」と言うと、渡さない金から引けと指示することになる
  if (isPayLater(paymentMethod) && variant !== 'ledger') return null;
  // 印刷結果の確認は、現金の仕入なら 5 万円未満でも「お客様へお渡しする現金」を出す（Q-20260927-09・BOARD #92）
  const handOver = variant === 'printConfirm' ? cashHandOverFace({ totalAmount, slipType, slipStatus, paymentMethod }) : null;
  if (!handOver && !shouldRemindRevenueStamp({ totalAmount, slipType, slipStatus, paymentMethod })) return null;
  const total = `¥${(totalAmount ?? 0).toLocaleString()}`;
  // 大王 09-26 18:5x「我要实际付的钱数，不然总要自己拿计算器去算」—— 現金払いなら実付額をいちばん大きく（記帳はしない）。
  // 大王 10-31「只有现金才提」から、ここへ来るのは現金だけ（振込・月結の赤い「印紙代を受け取る」は撤去）
  const formula = t('slip.revenueStamp.formula', { total, stamp: `¥${STAMP_DUTY_AMOUNT}` });

  if (variant === 'totalLine') {
    // 🔴 text-[10px] を使わない —— 大条の格子（index.css `.entry-form__amounts [class*="text-[10px]"]`）が
    //    文字色を灰へ上書きし、以前の赤い小札は「赤地に灰字」で読めなかった（大王 09-27 生産実拍）
    return (
      <div
        role="status"
        data-testid="revenue-stamp-notice"
        data-variant="totalLine"
        title={t('slip.note.stampDuty', { total })}
        className="mt-1 whitespace-nowrap text-[12px] font-medium leading-[15px] tabular-nums text-content-secondary"
      >
        {formula}
      </div>
    );
  }

  if (variant === 'ledger') {
    return (
      <div
        role="alert"
        data-testid="revenue-stamp-notice"
        data-variant="ledger"
        className="rounded-xl border-[3px] border-red-500 bg-red-50 p-4 text-left text-red-600
          dark:border-red-500 dark:bg-red-950/60 dark:text-red-400"
      >
        <strong className="block text-xl font-bold leading-snug">
          ⚠ {t('slip.revenueStamp.deductTitle')}
        </strong>
      </div>
    );
  }

  // 🔴 大王 09-27「尺寸你再大一点，然后要付的钱明显一点」: 渡す額を弹窗の中で一番大きく。5 万以上は赤枠で印紙代を言う
  if (handOver) {
    return (
      <div
        role={handOver.stamp ? 'alert' : 'status'}
        data-testid="revenue-stamp-notice"
        data-variant="printConfirm"
        data-stamp={handOver.stamp ? 'true' : 'false'}
        className={`-mt-1 mb-5 rounded-2xl border-2 px-4 py-3 text-left ${handOver.stamp
          ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/60'
          : 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/50'}`}
      >
        {handOver.stamp && (
          <strong className="block text-base font-bold text-red-600 dark:text-red-400">⚠ {t('slip.revenueStamp.deductTitle')}</strong>
        )}
        <span className="mt-1 block text-sm font-bold text-content-secondary">{t('ledgerConfirm.payTitle')}</span>
        <span className="block text-5xl font-extrabold tabular-nums leading-tight text-emerald-700 dark:text-emerald-300" data-testid="revenue-stamp-actual">
          ¥{handOver.pay.toLocaleString()}
        </span>
        {handOver.stamp && (
          <span className="block text-sm tabular-nums text-content-secondary">{formula}</span>
        )}
      </div>
    );
  }

  return null;
}
