import { useState } from 'react';
import { customerApi } from '../api/customers';
import { useI18n } from '../i18n/useI18n';
import { Button } from './ui';

/**
 * 「この会社の付款は月結ですか、現金ですか？（今回だけお聞きします）」（Q-20261008-18 修訂・大王 2026-10-08
 * 「拿不准的在页面上弹出让我判断…判断一次就行了」）。拿不准の客（档案が月結 or 履歴に月結があり、まだ判断していない）を選んだときだけ出る。
 * 押すと档案の既定支払方法を直し、判断済みの記録（誰が・いつ・何から何へ）を残す。以後その客には二度と出ない。本単は押した方になる。
 * 付款方式の行に並べる 1 行の帯（折り返しだけ・高さを増やさない）。
 */
export default function PaymentDefaultPrompt({ customerId, companyName, expected, disabled, onAnswered, onStale }: {
  customerId: number; companyName: string; expected: string | null; disabled?: boolean;
  onAnswered: (method: 'CASH' | 'MONTHLY') => void; onStale: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'conflict' | 'failed' | null>(null);
  const answer = async (method: 'CASH' | 'MONTHLY') => {
    if (disabled || busy) return;
    setBusy(true);
    setNote(null);
    try {
      await customerApi.setDefaultPaymentMethod(customerId, { method, expected });
      onAnswered(method);
    } catch (e) {
      if ((e as { response?: { status?: number } })?.response?.status === 409) { setNote('conflict'); onStale(); }
      else setNote('failed');
    } finally { setBusy(false); }
  };
  return (
    <div role="alert" data-testid="payment-default-prompt"
      /* 枠は inset ring（高さを取らない）。縦の余白を 0 にして、付款方式の行（40px）より高くしない（一屏契約） */
      className="payment-default-prompt flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-3 py-0 text-xs text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-700">
      {/* 最高指示 111: 失敗の知らせは問いの文をその場で置き換える（行末に足すと折り返して付款方式の行が伸びる）。釦は残してやり直せる */}
      <p data-no-jump="replace" role="status" className="font-semibold break-words">{note ? t(note === 'conflict' ? 'paymentDefault.conflict' : 'paymentDefault.failed') : t('paymentDefault.question', { company: companyName })}</p>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" className="py-0.5 text-xs" disabled={disabled || busy} onClick={() => void answer('MONTHLY')}>{t('slip.payment.monthly')}</Button>
        <Button type="button" size="sm" variant="secondary" className="py-0.5 text-xs" disabled={disabled || busy} onClick={() => void answer('CASH')}>{t('slip.payment.cash')}</Button>
      </div>
    </div>
  );
}
