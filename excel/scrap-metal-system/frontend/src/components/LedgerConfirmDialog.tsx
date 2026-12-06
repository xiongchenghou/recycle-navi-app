import { useState, useCallback, useRef } from 'react';
import { useEnterToConfirm } from '../hooks/useEnterToConfirm';
import { cashApi } from '../api/cashManagement';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { Button, Modal } from './ui';
import { useI18n } from '../i18n/useI18n';
import { actualPayment, stampDutyDeductible, STAMP_DUTY_AMOUNT } from '../utils/slipCashAdjustments';
import OffSlipChargeReminder, { offSlipPrimaryLabel } from './OffSlipChargeReminder';
import { offSlipDetail, offSlipHandOver } from '../utils/offSlipCharges';
import type { OffSlipChargeLine } from '../types';

/** 1 枚を出納帳へ記入する口。warning は「記入は通ったが買掛金が立たなかった」など、必ず知らせる文言 */
export type LedgerConfirmFn = (slipId: number) => Promise<{ warning?: string | null }>;

/** 既定: Web はそのまま後端へ。呼ぶ側が渡さなければ今までと同じ */
const confirmViaApi: LedgerConfirmFn = async slipId => (await cashApi.confirmSlip(slipId)).data ?? {};

interface Props {
  slipId: number;
  slipNo: number | null;
  /**
   * 続き伝票（BOARD #34）の束。2 枚以上なら<b>1 回押せば全部を順に</b>記入する（出納帳には 1 枚 1 行）。
   * 省略・1 枚なら従来どおり slipId だけ。
   */
  group?: { id: number; no: number | null }[];
  /** 束の合計（後端の各枚の額の和）。お渡しする額として見せる */
  groupTotal?: number;
  onClose: () => void;
  /** @param confirmedIds 記入できた伝票（束の途中で失敗したら、そこまで） */
  onConfirmed?: (confirmedIds: number[]) => void;
  /**
   * 印紙代の案内の材料（Q-20260926-13）。記入＝支払の直前なので、ここがいちばん強く言う場所。
   * 渡さなければ案内は出ない —— 呼ぶ側は必ず伝票の合計・区分・状態を渡すこと（結線は守衛が見る）
   */
  totalAmount?: number | null;
  /** 印紙代の判定に使う額（LedgerGroup.stampBasis）。省略時は totalAmount で判定する */
  stampBasis?: number | null;
  slipType?: string | null;
  slipStatus?: string | null;
  /** 現金払いのときだけ「お客様へお渡しする現金（合計 − ¥200）」を大きく出す（BOARD #59・表示だけ・記帳はしない） */
  paymentMethod?: string | null;
  /** true: 本標签の内容区だけを覆う（開単画面）。既定は画面全体（取引履歴） */
  scoped?: boolean;
  /**
   * 記入が入る日（取引日 YYYY-MM-DD）。渡すと「この日の分として入る（今日ではない）」と先に言う。
   * 日をまたいだ未記入を記入するとき、過去の日の出納帳が動くことを黙って起こさないため。月結・振込は買掛金も立つ
   */
  ledgerDate?: string | null;
  /**
   * 別収費用（ゴミ代など・裁定 138〔仮番〕）。出納帳には入れない（記入は伝票の合計のまま）。
   * 現金なら渡す額から引いて見せ、現金以外なら客から現金で受け取ると言う。無ければ今までと同じ画面
   */
  offSlipCharges?: readonly OffSlipChargeLine[] | null;
  /**
   * 記入の口（2026-11-18 B3）。省略＝後端 `cashApi.confirmSlip`（Web は全部これ）。
   * Excel 加載項は断網時に手元の台帳へ書くため、ここへ自分の記入を渡す。失敗は throw で（束はそこで止まる）
   */
  confirm?: LedgerConfirmFn;
}

export default function LedgerConfirmDialog({
  slipId, slipNo, group, groupTotal, onClose, onConfirmed, totalAmount, stampBasis, slipType, slipStatus, paymentMethod, scoped, ledgerDate, offSlipCharges, confirm = confirmViaApi,
}: Props) {
  const { t } = useI18n();
  // 表示だけ（大王 09-27 01:3x: 印紙代を出納帳へ付随の行で記帳する形は撤回・明日当面で）。記入は従来どおり伝票の合計で
  const stampDeductible = stampDutyDeductible({ totalAmount: stampBasis ?? totalAmount, slipType, slipStatus, paymentMethod });
  const pay = actualPayment(totalAmount ?? 0, { stamp: stampDeductible });
  // 支払方法が未指定なら現金扱い（RevenueStampNotice と同じ）。月結・振込・後日払いは現金を払わない
  const isCash = !paymentMethod || paymentMethod === 'CASH';
  const offSlip = offSlipHandOver({ slipType, slipStatus, paymentMethod, offSlipCharges });
  const offSlipDeducted = offSlip && isCash && !offSlip.collectInCash ? offSlip.total : 0;
  const offSlipDetailText = offSlip ? offSlipDetail(offSlipCharges) : '';
  const cashPay = pay - offSlipDeducted;
  // 引いて負になったら「お客様から ¥X いただく」（負号は出さない）
  const collectFromCustomer = offSlipDeducted > 0 && cashPay < 0;
  const [confirming, setConfirming] = useState(false);

  const handleConfirm = useCallback(async () => {
    if (confirming) return;
    setConfirming(true);
    const targets = group && group.length > 1 ? group : [{ id: slipId, no: slipNo }];
    const confirmed: number[] = [];
    for (const target of targets) {
      try {
        const res = await confirm(target.id);
        confirmed.push(target.id);
        toast.success(t('ledgerConfirm.success', { no: target.no || target.id }));
        // 記入は通ったが買掛金が立たなかった場合(顧客未登録など)は必ず知らせる。
        // 黙って落とすと、月結・振込の仕入代金がどこにも計上されないまま気づけない。
        const warning = res.warning;
        if (warning) toast.warning(warning, { duration: 10000 });
      } catch (err) {
        // 🔴 束の途中で止まったら、残りは記入しない（どこまで入ったかは上の成功の通知で分かる）
        toast.error(getApiErrorMessage(err, t('ledgerConfirm.failed')));
        break;
      }
    }
    if (confirmed.length > 0) onConfirmed?.(confirmed);
    onClose();
  }, [slipId, slipNo, group, onClose, onConfirmed, confirming, confirm, t]);
  const isGroup = !!group && group.length > 1;

  // Enter で確定（開いたら主ボタンへ焦点・開く前の Enter／リピート／処理中は拾わない）
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEnterToConfirm({ onConfirm: handleConfirm, busy: confirming, primaryRef });

  const handleSkip = useCallback(() => {
    if (confirming) return;
    onClose();
  }, [confirming, onClose]);

  return (
    <Modal
      title={t('ledgerConfirm.action')}
      ariaLabel={t('ledgerConfirm.action')}
      maxWidth="max-w-xl"
      mobileFull
      scoped={scoped}
      onClose={handleSkip}
    >
      <div className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6">
        {totalAmount != null && (
          <div className="overflow-hidden rounded-xl border border-line" data-testid="ledger-amount-card">
            <div className="flex items-baseline justify-between px-4 py-2.5 text-base text-content-secondary">
              <span>{t('ledgerConfirm.card.total')}</span>
              <b className="text-lg tabular-nums text-content">¥{totalAmount.toLocaleString()}</b>
            </div>
            {isCash && stampDeductible && (
              <div className="flex items-baseline justify-between border-t border-line px-4 py-2.5 text-base text-content-secondary">
                <span>{t('ledgerConfirm.card.stamp')}</span>
                <b className="text-lg tabular-nums text-content">− ¥{STAMP_DUTY_AMOUNT}</b>
              </div>
            )}
            {offSlip && (
              <div className="flex items-baseline justify-between border-t border-line px-4 py-2.5 text-base text-purple-700 dark:text-purple-300" data-testid="ledger-off-slip">
                <span>
                  {t(offSlip.collectInCash ? 'offSlip.row.collectCash' : 'offSlip.row.ledger')}
                  {offSlipDetailText && <span className="block text-xs text-content-secondary">{offSlipDetailText}</span>}
                </span>
                <b className="text-lg tabular-nums">{offSlipDeducted > 0 ? '− ' : ''}¥{offSlip.total.toLocaleString()}</b>
              </div>
            )}
            <div className="border-t border-line bg-surface-alt px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-base font-bold text-content" data-testid="ledger-pay-label">
                  {collectFromCustomer
                    ? t('offSlip.pay.collect', { amount: `¥${(-cashPay).toLocaleString()}` })
                    : offSlipDeducted > 0 ? t('offSlip.pay.ledger')
                      : t(isCash ? 'ledgerConfirm.card.payCash' : 'ledgerConfirm.card.booked')}
                </span>
                <b className="text-4xl font-extrabold tabular-nums text-blue-700 dark:text-blue-300" data-testid={isCash ? 'ledger-actual-payment' : 'ledger-booked-amount'}>
                  ¥{(isCash ? Math.abs(cashPay) : totalAmount).toLocaleString()}
                </b>
              </div>
              {offSlipDeducted > 0 && (
                <div className="mt-1 text-right text-sm tabular-nums text-content-secondary" data-testid="ledger-off-slip-formula">
                  ¥{totalAmount.toLocaleString()}
                  {stampDeductible && ` − ${t('ledgerConfirm.card.stamp')} ¥${STAMP_DUTY_AMOUNT}`}
                  {` − ${t('offSlip.row.print')} ¥${offSlipDeducted.toLocaleString()}`}
                </div>
              )}
              {isCash && stampDeductible && offSlipDeducted === 0 && (
                <div className="mt-1 text-right text-sm tabular-nums text-content-secondary" data-testid="ledger-formula">
                  {t('slip.revenueStamp.formula', { total: `¥${totalAmount.toLocaleString()}`, stamp: `¥${STAMP_DUTY_AMOUNT}` })}
                </div>
              )}
            </div>
          </div>
        )}
        <div className="rounded-xl border border-line bg-surface-alt p-4">
          <p className="text-lg font-bold text-content">
            {isGroup
              ? t('ledgerConfirm.questionGroup', { nos: group!.map(g => g.no ?? g.id).join('・'), count: group!.length })
              : t('ledgerConfirm.question', { no: slipNo || slipId })}
          </p>
          {/* 🔴 印紙代を差し引くときは、渡す額は上の枠（合計 − ¥200）だけ。ここに束の合計を「お渡しする」と
              並べると、1 つの画面に渡す額が 2 つ出る（A 査読 2026-09-27）—— 行数だけ言う */}
          {isGroup && groupTotal != null && (
            <p className="mt-2 text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
              {stampDeductible
                ? t('ledgerConfirm.groupRows', { count: group!.length })
                : t('ledgerConfirm.groupTotal', { amount: groupTotal.toLocaleString(), count: group!.length })}
            </p>
          )}
          <p className="mt-2 text-sm leading-relaxed text-content-secondary">
            {t('ledgerConfirm.explanation')}
          </p>
        </div>

        {ledgerDate && (
          <p data-no-jump="initial" className="rounded-xl border accent-amber-border accent-amber-bg px-3 py-2 text-sm font-semibold accent-amber" data-testid="ledger-date-note">
            {t(isCash ? 'ledgerConfirm.dateNoteCash' : 'ledgerConfirm.dateNoteNonCash', { date: ledgerDate })}
          </p>
        )}

        <p className="px-0.5 text-sm text-content-secondary" data-testid="ledger-effect">
          {t(isCash ? 'ledgerConfirm.cashEffect' : 'ledgerConfirm.nonCashEffect')}
        </p>

        {offSlip && <OffSlipChargeReminder face={offSlip} />}

        <div className="flex gap-2 max-md:flex-col-reverse" data-testid="ledger-footer">
          <Button variant="secondary" className="min-h-12 flex-1" disabled={confirming} onClick={handleSkip}>
            {t('ledgerConfirm.skip')}
          </Button>
          <Button className="min-h-12 flex-[1.6] font-bold" disabled={confirming} ref={primaryRef} onClick={() => void handleConfirm()}>
            {confirming ? t('ledgerConfirm.confirming') : offSlipPrimaryLabel(offSlip, t('ledgerConfirm.action'), t)}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
