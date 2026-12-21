import { useI18n } from '../i18n/useI18n';
import type { HandOverBox, PayBreakdown } from '../utils/slipCashAdjustments';
import { cashPrepLabelKey, type CashPrep } from '../utils/counterCashPrep';
import { payBreakdownParts } from './PayBreakdownLine';
import type { TranslationKey } from '../i18n/types';

const yen = (n: number) => `¥${n.toLocaleString()}`;
const METHOD_KEYS: Record<string, TranslationKey> = {
  MONTHLY: 'slip.payment.monthly', TRANSFER: 'slip.payment.transfer', PAY_LATER: 'slip.payment.payLater',
};

/**
 * 開単（PC）の買取の合計欄（裁定 182〔仮番〕・大王 11-02「C＋F」・D 草稿 6DCRKUGnRMC2ojXcZaYSmT 方案 C）。
 * 🔴 底部で「お金に見える大きな数」は<b>お渡しする現金の 1 つだけ</b>（緑の実線枠）。伝票合計は左の破線の小格
 * 「お客様へ告げる額」に下げる（152 の「大きさ」を PC 開単だけ覆す。受付 iPad は 152/153 のまま）。
 * 2 つの格は買取なら常に在り、中の字だけ入れ替わる（裁定 111: 引く物が出ても消えても他を動かさない）。
 * 数は呼ぶ側の payBreakdown／handOverBox をそのまま出す（ここで計算しない）。
 */
export default function CashHandOverZone({ totalAmount, bundleTotal, breakdown, box, paymentMethod, beforeDeduction, prep = null }: {
  totalAmount: number;
  /** 続き伝票の束の合計（1 枚なら null）。緑の格は束で数えるので、そのときだけ「束の合計」と添える（A 審査 #1283 ②） */
  bundleTotal?: number | null;
  breakdown: PayBreakdown | null;
  box: HandOverBox;
  paymentMethod?: string | null;
  /** 扣税の前の額（画面だけの補助・紙には印らない）。無ければ null */
  beforeDeduction?: number | null;
  /** 客が署名に入った合図（見出しの字だけ替わる・大王 2026-12-21） */
  prep?: CashPrep | null;
}) {
  const { t } = useI18n();
  const methodLabel = paymentMethod && METHOD_KEYS[paymentMethod] ? t(METHOD_KEYS[paymentMethod]) : (paymentMethod ?? '');
  const bundle = bundleTotal != null && bundleTotal !== totalAmount;
  const detail = breakdown ? payBreakdownParts(breakdown, t)[0]
    : bundle ? t('slip.totalBreakdown.noDeductionBundle', { amount: yen(bundleTotal) }) : t('slip.totalBreakdown.noDeduction');
  return (
    <div className="entry-form__handover">
      <div className="entry-form__say" data-testid="slip-say-total">
        {/* 格が狭いときは短い→最短の見出しへ CSS で替える（同じ意味・「告げる」の動詞は残す・段は entry-compact.css の @container say） */}
        <span className="entry-form__say-label" title={t('slip.totalBreakdown.sayLabel')}>
          <span className="entry-form__say-label-long">{t('slip.totalBreakdown.sayLabel')}</span>
          <span className="entry-form__say-label-short">{t('slip.totalBreakdown.sayLabelShort')}</span>
          <span className="entry-form__say-label-tiny">{t('slip.totalBreakdown.sayLabelTiny')}</span>
        </span>
        <span className="entry-form__say-value" data-digits={String(Math.abs(Math.trunc(totalAmount))).length}>
          <span data-testid="slip-total-big">{yen(totalAmount)}</span>
          {beforeDeduction != null && <s className="entry-form__say-before">{yen(beforeDeduction)}</s>}
        </span>
        <span className="entry-form__say-detail" data-testid="slip-pay-breakdown" title={detail}>{detail}</span>
      </div>
      <div className="entry-form__give" data-kind={box.kind} data-prep={prep ?? undefined} data-testid="slip-handover">
        <span className="entry-form__give-label">
          {prep ? t(cashPrepLabelKey(prep, bundle)) : box.kind === 'collect' ? t('slip.totalBreakdown.collectLabel')
            : box.kind === 'give' && bundle ? t('slip.totalBreakdown.giveBundleLabel')
              : box.kind === 'give' && box.plain ? t('slip.totalBreakdown.givePlainLabel')
                : t('slip.totalBreakdown.giveLabel')}
        </span>
        {/* data-digits は見え方だけ（右栏の大きい字は桁数で段を下げる・金額は切らない。entry-compact.css） */}
        <span className="entry-form__give-value" data-testid="slip-handover-amount"
          data-digits={box.kind === 'none' ? undefined : String(Math.abs(Math.trunc(box.amount))).length}>
          {box.kind === 'none' ? t('slip.totalBreakdown.noCash', { method: methodLabel }) : yen(box.amount)}
        </span>
      </div>
    </div>
  );
}
