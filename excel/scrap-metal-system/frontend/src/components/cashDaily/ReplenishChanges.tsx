import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { TopActionResult } from '../../hooks/useCashDailyDay';
import type { ReplenishChange, ReplenishRow } from '../../types/cashDaily';
import { yen } from '../../utils/cashDaily';
import { clockTime } from '../../utils/cashDailyPage';
import { changeText, isUndoEntry } from '../../utils/replenishRecord';

interface Props {
  changes: readonly ReplenishChange[];
  rows: readonly ReplenishRow[];
  disabled?: boolean;
  onUndo?: (changeId: number) => Promise<TopActionResult>;
  onDone?: () => void;
}

const signedYen = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${yen(Math.abs(n))}`;

/**
 * ② の変更（D 草稿 v3 の「今日の変更」。頁全体の「今日の変更」と名前が重なるので「② の変更」と呼ぶ）。
 * 記録の追加・削除・戻し・行の直し／削除を新しい順に並べ、今の状態がその直後のままなら「取り消す」を出す。
 * 取り消すと逆の操作が 1 行増える（消えない）。
 */
export default function ReplenishChanges({ changes, rows, disabled, onUndo, onDone }: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const describe = (c: ReplenishChange) => {
    const d = changeText(c, rows);
    const line = d.denom !== null && d.dir
      ? t('cashDaily.b2rec.lineName', { denom: t(`cashDaily.denomName.${d.denom}` as TranslationKey), dir: t(d.dir === 'IN' ? 'cashDaily.b2rec.badge.IN' : 'cashDaily.b2rec.badge.OUT') })
      : t('cashDaily.b2rec.lineNameUnknown');
    const vars = { ...d.vars, line, ...(typeof d.vars.amount === 'number' ? { amount: signedYen(d.vars.amount) } : {}) };
    return t(d.key, vars);
  };
  const undo = async (id: number) => {
    if (!onUndo) return;
    setBusy(true);
    const r = await onUndo(id);
    setBusy(false);
    if (r.kind === 'ok') onDone?.();
  };
  return (
    <div className="flex flex-col gap-1 border-t border-line px-3 py-2" data-testid="cash-top-changes">
      <b className="text-[13px] text-content">{t('cashDaily.b2rec.changesTitle')}</b>
      {changes.length === 0 ? (
        <span className="text-xs text-content-tertiary" data-testid="cash-top-changes-empty">{t('cashDaily.b2rec.changesEmpty')}</span>
      ) : changes.map(c => (
        <div key={c.id} data-testid={`cash-top-change-${c.id}`} data-undone={c.undone ? 'true' : undefined}
          className={`flex flex-wrap items-center gap-1.5 text-xs ${c.undone ? 'text-content-tertiary' : 'text-content-secondary'}`}>
          <span className="tabular-nums">{c.at ? clockTime(c.at) : '—'}</span>
          <span>{c.by ?? ''}</span>
          {isUndoEntry(c) && <span className="rounded bg-surface-alt px-1 text-[11px]">{t('cashDaily.b2rec.undoMark')}</span>}
          <span className={`flex-1 ${c.undone ? 'line-through' : 'text-content'}`}>{describe(c)}</span>
          {c.undoable && onUndo ? (
            <button type="button" disabled={disabled || busy} onClick={() => void undo(c.id)} data-testid={`cash-top-undo-${c.id}`}
              className="min-h-8 rounded-md border border-line px-2 text-xs font-bold text-content-secondary">{t('cashDaily.b2rec.undo')}</button>
          ) : c.undone ? (
            <span className="text-[11px]">{t('cashDaily.b2rec.undone')}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
