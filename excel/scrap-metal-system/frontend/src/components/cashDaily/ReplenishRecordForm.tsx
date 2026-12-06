import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { TopActionResult } from '../../hooks/useCashDailyDay';
import type { ReplenishKind } from '../../types/cashDaily';
import { CASH_DAILY_DENOMS, emptyCounts, parseCount, yen, type CashCounts } from '../../utils/cashDaily';
import { REASON_CHIPS, recordDraft } from '../../utils/replenishRecord';
import { recordFormDirty } from '../../utils/cashDailyDialogs';
import ReservedSlot from '../ui/ReservedSlot';

interface Props {
  onRecord: (req: { kind: ReplenishKind; in?: CashCounts; out?: CashCounts; reason?: string }) => Promise<TopActionResult>;
  disabled?: boolean;
  /** 記録できたとき（親が「記録しました」を出す） */
  onDone?: () => void;
  /** 開いたときの種類（② の「＋放入／−取出／⇄换零钱」ボタンから渡す）。既定は「取り出す」 */
  initialKind?: ReplenishKind;
  /** 「記録しない」（書くのをやめて閉じる）。渡したときだけ釦を出す（② の小窓の中で使う） */
  onCancel?: () => void;
  /** 書きかけ（枚数か理由が入っている）かどうかが変わったとき。② の小窓が × ・「完了」・Esc で黙って捨てないために使う */
  onDirtyChange?: (dirty: boolean) => void;
}

const KINDS: ReplenishKind[] = ['IN', 'OUT', 'EXCHANGE'];
const signedYen = (n: number) => `${n < 0 ? '−' : '+'}${yen(Math.abs(n))}`;

/** 記録できなかったときに小窓の中で出す一文（ok 以外） */
export function recordFailureKey(kind: Exclude<TopActionResult['kind'], 'ok'>): TranslationKey {
  if (kind === 'negative') return 'cashDaily.topNegative';
  if (kind === 'stale' || kind === 'gone') return 'cashDaily.b2rec.retryAfterRefresh';
  return 'cashDaily.saveFailed';
}

/**
 * ② 記録を追加（D 草稿 v3）: 入れる／取り出す／両替を選び、面額ごとの枚数と理由（任意）を入れて記録する。
 * 既定は「取り出す」（草稿どおり）。両替は入れる・取り出すの 2 列で、差があれば注意だけ出す（止めない）。
 * v4 PR2: ② の小窓（CashReplenishDialog）の中にそのまま置く。外枠の線は小窓の青い枠が持つ。
 */
export default function ReplenishRecordForm({ onRecord, disabled, onDone, initialKind = 'OUT', onCancel, onDirtyChange }: Props) {
  const { t } = useI18n();
  const [kind, setKind] = useState<ReplenishKind>(initialKind);
  const [inC, setIn] = useState<CashCounts>(emptyCounts());
  const [outC, setOut] = useState<CashCounts>(emptyCounts());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  /** 記録できなかった理由。ページの通知は小窓の遮罩の後ろに隠れるので、小窓の中で言う */
  const [failure, setFailure] = useState<TranslationKey | null>(null);
  const draft = recordDraft(kind, inC, outC);
  const clear = () => { setIn(emptyCounts()); setOut(emptyCounts()); setReason(''); };
  const dirty = recordFormDirty(inC, outC, reason);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const submit = async () => {
    if (draft.empty || draft.oneSided) return;
    setBusy(true);
    setFailure(null);
    const r = await onRecord({ kind, in: kind === 'OUT' ? undefined : draft.in, out: kind === 'IN' ? undefined : draft.out, reason });
    setBusy(false);
    if (r.kind === 'ok') { clear(); onDone?.(); return; }
    setFailure(recordFailureKey(r.kind));
  };

  const cell = (side: 'in' | 'out', i: number) => {
    const counts = side === 'in' ? inC : outC;
    const set = side === 'in' ? setIn : setOut;
    return (
      <input type="text" inputMode="numeric" value={counts[i] ? String(counts[i]) : ''} disabled={disabled || busy}
        aria-label={`${t(`cashDaily.denomName.${CASH_DAILY_DENOMS[i]}` as TranslationKey)} ${t(side === 'in' ? 'cashDaily.b2rec.badge.IN' : 'cashDaily.b2rec.badge.OUT')}`}
        data-testid={`cash-rec-${side}-count-${CASH_DAILY_DENOMS[i]}`}
        onChange={e => { const n = parseCount(e.target.value); set(prev => prev.map((v, k) => (k === i ? n : v))); }}
        className="h-9 w-full min-w-0 rounded-md border border-line bg-surface-card px-2 text-right text-sm tabular-nums text-content" />
    );
  };

  return (
    <div className="flex flex-col gap-2 px-3 py-2" data-testid="cash-rec-form">
      <b className="text-[13px] text-content">{t('cashDaily.b2rec.title')}</b>
      <div className="grid grid-cols-3 gap-1" role="radiogroup">
        {KINDS.map(k => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={disabled || busy} onClick={() => setKind(k)}
            data-testid={`cash-rec-kind-${k}`}
            className={`h-10 rounded-lg border text-sm font-bold ${kind === k ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content'}`}>
            {t(`cashDaily.b2rec.kind.${k}` as TranslationKey)}
          </button>
        ))}
      </div>
      <table className="w-full text-[13px]">
        {kind === 'EXCHANGE' && (
          <thead>
            <tr className="text-[11px] text-content-tertiary">
              <th />
              <th className="font-semibold">{t('cashDaily.b2rec.badge.IN')}</th>
              <th className="font-semibold">{t('cashDaily.b2rec.badge.OUT')}</th>
            </tr>
          </thead>
        )}
        <tbody>
          {CASH_DAILY_DENOMS.map((d, i) => (
            <tr key={d}>
              <td className="w-16 py-0.5 text-content-secondary">{t(`cashDaily.denomName.${d}` as TranslationKey)}</td>
              {kind !== 'OUT' && <td className="py-0.5 pl-1">{cell('in', i)}</td>}
              {kind !== 'IN' && <td className="py-0.5 pl-1">{cell('out', i)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col gap-1 text-xs text-content-secondary">
        <span>{t('cashDaily.b2rec.reasonLabel')}</span>
        <div className="flex flex-wrap gap-1">
          {REASON_CHIPS[kind].map(key => (
            <button key={key} type="button" disabled={disabled || busy} onClick={() => setReason(t(key))} data-testid={`cash-rec-chip-${key.split('.').pop()}`}
              className="min-h-8 rounded-full border border-line bg-surface-card px-2.5 text-xs text-content hover:bg-surface-hover">{t(key)}</button>
          ))}
        </div>
        <input type="text" value={reason} maxLength={100} disabled={disabled || busy} onChange={e => setReason(e.target.value)}
          placeholder={t('cashDaily.b2rec.reasonPlaceholder')} data-testid="cash-rec-reason"
          aria-label={t('cashDaily.b2rec.reasonLabel')}
          className="h-9 rounded-md border border-line bg-surface-card px-2 text-sm text-content" />
      </div>
      {/* 最高指示 111: 打っている間の注意・保存失敗は保存釦の上の予約枠に出す（釦を押し下げない） */}
      <ReservedSlot heightClass="h-12" innerClassName="flex flex-col gap-1">
        {draft.oneSided && (
          <p data-no-jump="reserved" role="status" data-testid="cash-rec-one-sided" className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {t('cashDaily.b2rec.exchangeNeedsBoth')}
          </p>
        )}
        {draft.imbalance && (
          <p data-no-jump="reserved" role="status" data-testid="cash-rec-imbalance" className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {t('cashDaily.b2rec.imbalance', { amount: signedYen(draft.net) })}
          </p>
        )}
        {failure && (
          <p data-no-jump="reserved" role="alert" data-testid="cash-rec-failure" className="rounded-md bg-red-50 px-2 py-1 text-xs font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">
            {t(failure)}
          </p>
        )}
      </ReservedSlot>
      <div className="flex items-center gap-2">
        <button type="button" disabled={disabled || busy || draft.empty || draft.oneSided} onClick={() => void submit()} data-testid="cash-rec-save"
          className="h-10 flex-1 rounded-lg bg-blue-600 px-3 text-sm font-bold text-white disabled:opacity-40">
          {draft.empty ? t('cashDaily.b2rec.saveEmpty')
            : t('cashDaily.b2rec.save', { kind: t(`cashDaily.b2rec.badge.${kind}` as TranslationKey), amount: signedYen(draft.net) })}
        </button>
        <button type="button" disabled={busy} onClick={clear} data-testid="cash-rec-clear"
          className="h-10 rounded-lg px-2 text-sm font-bold text-blue-700 dark:text-blue-300">{t('cashDaily.b2rec.clear')}</button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} data-testid="cash-rec-cancel"
            className="h-10 rounded-lg border border-line bg-surface-card px-3 text-sm font-bold text-content hover:bg-surface-alt">{t('cashDaily.b2rec.cancel')}</button>
        )}
      </div>
    </div>
  );
}
