import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { TopActionResult } from '../../hooks/useCashDailyDay';
import { CASH_DAILY_DENOMS, DENOM_KEYS, parseCount, replenishChips, yen } from '../../utils/cashDaily';
import { clockTime } from '../../utils/cashDailyPage';
import { lineCountValid, rowKind, shownReason } from '../../utils/replenishRecord';
import { unsavedLineEdits } from '../../utils/cashDailyDialogs';
import type { CancelledReplenishRow, ReplenishKind, ReplenishLine, ReplenishRow } from '../../types/cashDaily';

/** 操作が済んだとき親へ知らせる種類（親が「保存しました」などを出す） */
export type EntryAction = 'saved' | 'deleted' | 'restored';

interface Props {
  rows: readonly ReplenishRow[];
  cancelled: readonly CancelledReplenishRow[];
  disabled?: boolean;
  onEditLine?: (id: number | string, line: number, count: number) => Promise<TopActionResult>;
  onDeleteLine?: (id: number | string, line: number) => Promise<TopActionResult>;
  onRestoreLine?: (id: number | string, line: number) => Promise<TopActionResult>;
  onDelete?: (id: number | string) => Promise<TopActionResult>;
  onRestore?: (id: number | string) => Promise<TopActionResult>;
  onDone?: (action: EntryAction) => void;
  /** 直しかけで保存していない枚数があるかが変わったとき（② の小窓が黙って閉じないために使う） */
  onDirtyChange?: (dirty: boolean) => void;
}

const signedYen = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${yen(Math.abs(n))}`;
const KIND_STYLE: Record<ReplenishKind, string> = {
  IN: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300',
  OUT: 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200',
  EXCHANGE: 'bg-violet-100 text-violet-800 dark:bg-violet-950/40 dark:text-violet-200',
};
const denomOf = (l: ReplenishLine) => CASH_DAILY_DENOMS[DENOM_KEYS.indexOf(l.denomination)];

/**
 * ② の記録（D 草稿 v3）。見出しを押すと面額の行が開き、行ごとに枚数を直す・消す・戻す。
 * 消した行・消した記録は灰色の取消線で残り、「元に戻す」で戻る。旧い記録（行を持たない）は面額の増減だけ見せる。
 */
export default function ReplenishEntries({ rows, cancelled, disabled, onEditLine, onDeleteLine, onRestoreLine, onDelete, onRestore, onDone, onDirtyChange }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Set<string>>(new Set());
  /** 直しかけの行: `${id}:${line}` → 入力中の枚数 */
  const [editing, setEditing] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const dirty = unsavedLineEdits(editing, rows);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const run = async (call: (() => Promise<TopActionResult>) | undefined, action: EntryAction, after?: () => void) => {
    if (!call) return;
    setBusy(true);
    const r = await call();
    setBusy(false);
    if (r.kind === 'ok') { after?.(); onDone?.(action); }
  };
  const toggle = (key: string) => setOpen(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const off = disabled || busy;

  if (rows.length === 0 && cancelled.length === 0) {
    return <span className="text-xs text-content-tertiary" data-testid="replenish-empty">{t('cashDaily.b2rec.empty')}</span>;
  }

  const kindBadge = (kind: ReplenishKind, id: number | string) => (
    <span data-testid={`replenish-kind-${id}`} data-kind={kind} className={`rounded px-1.5 text-[11px] font-bold ${KIND_STYLE[kind]}`}>
      {t(`cashDaily.b2rec.badge.${kind}` as TranslationKey)}
    </span>
  );
  const chips = (delta: ReplenishRow['delta'] | null) => {
    const list = replenishChips(delta);
    if (list === null) return <span className="text-xs text-content-tertiary">{t('cashDaily.b2.noBreakdown')}</span>;
    return (
      <div className="flex flex-wrap gap-x-1.5 gap-y-1" data-testid="replenish-chips">
        {list.map(c => (
          <span key={c.key} data-sign={c.count < 0 ? 'minus' : 'plus'}
            className={`rounded-md bg-surface-alt px-2 text-xs tabular-nums ${c.count < 0 ? 'text-red-700 dark:text-red-300' : 'text-emerald-800 dark:text-emerald-300'}`}>
            {t(`cashDaily.denomName.${c.denom}` as TranslationKey)} {c.count < 0 ? '−' : '+'}{Math.abs(c.count).toLocaleString('ja-JP')}
          </span>
        ))}
      </div>
    );
  };

  const lineRow = (e: ReplenishRow, l: ReplenishLine) => {
    const key = `${e.id}:${l.line}`;
    const draft = editing[key];
    const changed = draft !== undefined && draft !== l.count;
    const denom = denomOf(l);
    const sign = l.direction === 'IN' ? 1 : -1;
    return (
      <div key={l.line} data-testid={`replenish-line-${e.id}-${l.line}`} data-deleted={l.deleted ? 'true' : undefined}
        className={`flex flex-wrap items-center gap-1.5 py-0.5 text-[13px] ${l.deleted ? 'text-content-tertiary' : 'text-content'}`}>
        <span className={`w-16 text-[11px] font-bold ${l.direction === 'IN' ? 'text-blue-700 dark:text-blue-300' : 'text-amber-800 dark:text-amber-200'}`}>
          {t(l.direction === 'IN' ? 'cashDaily.b2rec.badge.IN' : 'cashDaily.b2rec.badge.OUT')}
        </span>
        <span className={`w-14 ${l.deleted ? 'line-through' : ''}`}>{t(`cashDaily.denomName.${denom}` as TranslationKey)}</span>
        {l.deleted ? (
          <>
            <span className="tabular-nums line-through">{l.count.toLocaleString('ja-JP')}{t('cashDaily.b2rec.unit')}</span>
            <span className="rounded bg-surface-alt px-1.5 text-[11px]">{t('cashDaily.b2rec.deleted')}</span>
            <button type="button" disabled={off} onClick={() => void run(onRestoreLine && (() => onRestoreLine(e.id, l.line)), 'restored')}
              data-testid={`replenish-line-restore-${e.id}-${l.line}`}
              className="ml-auto min-h-8 rounded-md border border-line px-2 text-xs font-bold text-content-secondary">{t('cashDaily.b2rec.restore')}</button>
          </>
        ) : (
          <>
            <input type="text" inputMode="numeric" value={String(draft ?? l.count)} disabled={off}
              aria-label={`${t(`cashDaily.denomName.${denom}` as TranslationKey)} ${t('cashDaily.b2rec.unit')}`}
              data-testid={`replenish-line-count-${e.id}-${l.line}`}
              onChange={ev => setEditing(prev => ({ ...prev, [key]: parseCount(ev.target.value) }))}
              className="h-8 w-16 rounded-md border border-line bg-surface-card px-1.5 text-right tabular-nums" />
            <span className="text-xs text-content-secondary">{t('cashDaily.b2rec.unit')}</span>
            {changed && (
              <>
                <span className="text-xs tabular-nums text-content-secondary">{l.count} → {draft}</span>
                <button type="button" disabled={off || !lineCountValid(draft)} data-testid={`replenish-line-save-${e.id}-${l.line}`}
                  onClick={() => void run(onEditLine && (() => onEditLine(e.id, l.line, draft)), 'saved',
                    () => setEditing(prev => { const n = { ...prev }; delete n[key]; return n; }))}
                  className="min-h-8 rounded-md bg-blue-600 px-2 text-xs font-bold text-white disabled:opacity-40">{t('cashDaily.b2rec.lineSave')}</button>
                <button type="button" disabled={off} data-testid={`replenish-line-cancel-${e.id}-${l.line}`}
                  onClick={() => setEditing(prev => { const n = { ...prev }; delete n[key]; return n; })}
                  className="min-h-8 rounded-md px-2 text-xs font-bold text-blue-700 dark:text-blue-300">{t('cashDaily.b2rec.lineCancel')}</button>
              </>
            )}
            <span className="ml-auto text-xs tabular-nums text-content-secondary">{signedYen(sign * l.count * denom)}</span>
            <button type="button" disabled={off} data-testid={`replenish-line-delete-${e.id}-${l.line}`}
              onClick={() => void run(onDeleteLine && (() => onDeleteLine(e.id, l.line)), 'deleted')}
              className="min-h-8 rounded-md px-2 text-xs font-bold text-red-700 dark:text-red-300">{t('cashDaily.b2rec.lineDelete')}</button>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {rows.map(e => {
        const key = String(e.id);
        const expanded = open.has(key);
        const kind = rowKind(e);
        const reason = shownReason(e.notes);
        return (
          <div key={key} className="flex flex-col gap-1 border-b border-dashed border-line pb-2 last:border-b-0 last:pb-0" data-testid={`replenish-row-${e.id}`}>
            <button type="button" onClick={() => toggle(key)} aria-expanded={expanded} data-testid={`replenish-toggle-${e.id}`}
              className="flex flex-wrap items-center gap-1.5 text-left text-[13px] text-content-secondary">
              <span aria-hidden className="w-3 text-content-tertiary">{expanded ? '▾' : '▸'}</span>
              <span>{clockTime(e.time)}</span>
              {kindBadge(kind, e.id)}
              <span>{e.operator}</span>
              <b className={`ml-auto tabular-nums ${e.amount < 0 ? 'text-red-700 dark:text-red-300' : 'text-content'}`}>{signedYen(e.amount)}</b>
            </button>
            {reason && <span className="pl-4 text-xs text-content-tertiary">{t('cashDaily.b2.reasonShown', { reason })}</span>}
            {expanded && (
              <div className="flex flex-col pl-4" data-testid={`replenish-lines-${e.id}`}>
                {e.lines && e.lines.length > 0 ? e.lines.map(l => lineRow(e, l)) : chips(e.delta)}
                {onDelete && (
                  <button type="button" disabled={off} onClick={() => void run(() => onDelete(e.id), 'deleted')} data-testid={`replenish-delete-${e.id}`}
                    className="mt-1 self-start min-h-8 rounded-md border border-red-300 px-2 text-xs font-bold text-red-700 dark:border-red-800 dark:text-red-300">{t('cashDaily.b2rec.deleteAll')}</button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {cancelled.map(c => (
        <div key={`x-${c.id}`} className="flex flex-col gap-1 border-b border-dashed border-line pb-2 text-content-tertiary last:border-b-0 last:pb-0" data-testid={`replenish-cancelled-${c.id}`}>
          <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="w-3" />
            <span>{clockTime(c.time)}</span>
            {kindBadge(rowKind({ delta: c.delta }), c.id)}
            <span>{c.operator}</span>
            <span className="rounded bg-surface-alt px-1.5 text-[11px] font-bold">{t('cashDaily.b2rec.deleted')}</span>
            <b className="ml-auto tabular-nums line-through">{signedYen(c.amount)}</b>
            {c.restorable !== false && onRestore && (
              <button type="button" disabled={off} onClick={() => void run(() => onRestore(c.id), 'restored')} data-testid={`replenish-restore-${c.id}`}
                className="min-h-8 rounded-md border border-line px-2 text-xs font-bold text-content-secondary">{t('cashDaily.b2rec.restore')}</button>
            )}
          </div>
          {c.reason && <span className="pl-4 text-xs" data-testid={`replenish-cancelled-reason-${c.id}`}>{t('cashDaily.b2.reasonShown', { reason: c.reason })}</span>}
          <div className="pl-4 opacity-70">{chips(c.delta)}</div>
        </div>
      ))}
    </>
  );
}
