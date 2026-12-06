import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { yen } from '../../utils/cashDaily';
import type { StampStep } from '../../utils/cashDailyPage';

/**
 * ④ の上の「STEP 1 印紙代を取り出す → STEP 2 残りを数える」（大王 2026-10-18 草稿 v2）。
 * 🔴 STEP 2（数える表）は STEP 1 の前は淡くするだけで<b>止めない</b>（宁可错也不挡营业）。
 * 状態の判断は utils/cashDailyPage の stampStep。額と件数はサーバの値。
 */
export default function CashStampStep({ step, busy, disabled, onTake, onUndo, children }: {
  step: StampStep;
  busy: boolean;
  /** 書き込めない（退役・決算済み表示）。ボタンだけ止める */
  disabled: boolean;
  onTake: () => void;
  onUndo: () => void;
  /** STEP 2 の中身（数える表） */
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (step.kind === 'off') return <>{children}</>;
  const label = (n: 1 | 2, done = false) => (
    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white ${n === 1 && !done ? 'bg-amber-600' : 'bg-content-tertiary'}`}>{t('cashDaily.b4.stepLabel', { n })}</span>
  );
  let one: ReactNode;
  if (step.kind === 'none') {
    one = <p className="m-2 rounded-lg bg-surface-alt px-3 py-2 text-[13px] font-semibold text-content-secondary" data-testid="stamp-step-none">{t('cashDaily.b4.step1None')}</p>;
  } else if (step.kind === 'todo') {
    one = (
      <div className="m-2 flex flex-col gap-1.5 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-amber-800 cash-stamp-pulse dark:bg-amber-950/40 dark:text-amber-200" data-testid="stamp-step-todo">
        <div className="flex flex-wrap items-center gap-2 text-[15px] font-extrabold">{label(1)}{t('cashDaily.b4.step1Title')}</div>
        <b className="text-[40px] leading-tight tabular-nums" data-testid="stamp-step-amount">{yen(step.total)}</b>
        <span className="text-[13.5px] tabular-nums">{t('cashDaily.b4.step1Detail', { count: step.count })}</span>
        <button type="button" onClick={onTake} disabled={busy || disabled} data-testid="stamp-step-take"
          className="h-11 self-start rounded-xl bg-amber-600 px-4 text-[15px] font-extrabold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50">
          {t('cashDaily.b4.step1Button', { amount: yen(step.total) })}
        </button>
      </div>
    );
  } else {
    one = (
      <div className="m-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-emerald-500 bg-emerald-50 px-3 py-2 text-sm font-bold tabular-nums text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" data-testid={`stamp-step-${step.kind}`}>
        <span>{t(step.kind === 'done' ? 'cashDaily.b4.step1Done' : 'cashDaily.b4.step1Settled', { amount: yen(step.total), count: step.count })}</span>
        {step.kind === 'done' && (
          <button type="button" onClick={onUndo} disabled={busy || disabled} data-testid="stamp-step-undo"
            className="min-h-7 text-xs font-semibold text-content-secondary underline underline-offset-2 disabled:opacity-50">{t('cashDaily.b4.step1Undo')}</button>
        )}
      </div>
    );
  }
  return (
    <>
      {one}
      <div className={`mx-2 mb-2 rounded-lg border border-line p-1 ${step.kind === 'todo' ? 'opacity-50 focus-within:opacity-100' : ''}`} data-testid="stamp-step-2" data-dim={step.kind === 'todo'}>
        <div className="flex items-center gap-2 px-1 py-1 text-[15px] font-extrabold text-content">{label(2)}{t('cashDaily.b4.step2Title')}</div>
        {children}
      </div>
    </>
  );
}
