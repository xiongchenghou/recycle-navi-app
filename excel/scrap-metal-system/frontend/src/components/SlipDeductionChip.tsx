import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import {
  CUSTOMER_SIDE_REASONS, SHOP_SIDE_REASONS, isShopSideReason,
  type DeductionFace, type NotProvidedReason,
} from '../utils/transitionalDeduction';

/**
 * 情報未提供の差し引きの小札（扣税・裁定 46-2 / 44-2 / 44-3 / 61-2）。
 *
 * <h2>🔴 機械は決めない</h2>
 * <p>条件が揃っていても、押すまで 1 円も動かない。差し引きは<b>客と話した結果</b>であって
 * 自動執行ではない。ここが出しているのは「押したら幾らになるか」だけ。</p>
 *
 * <h2>🔴 理由の 2 系統を混ぜない（裁定 44-3）</h2>
 * <p>客の側（既定で引く）と当店の都合（既定で引かない＝会社が負担）。混ぜると
 * 「iPad をもう 1 台買うか」の信号が永久に見えなくなる。</p>
 *
 * <h2>閉じ方</h2>
 * <p>外を押す・Escape で閉じる。<b>Escape は IME の変換中には効かせない</b>
 *（ひとことを打っている最中に確定の Escape で面ごと消えるため。`ui/Modal` と同じ作法）。</p>
 */

const REASON_KEY: Record<string, TranslationKey> = {
  CUSTOMER_REFUSED: 'slip.deduction.reason.CUSTOMER_REFUSED',
  NO_ID_ON_HAND: 'slip.deduction.reason.NO_ID_ON_HAND',
  CANNOT_WRITE: 'slip.deduction.reason.CANNOT_WRITE',
  CUSTOMER_OTHER: 'slip.deduction.reason.CUSTOMER_OTHER',
  SHOP_BUSY: 'slip.deduction.reason.SHOP_BUSY',
  SYSTEM_DOWN: 'slip.deduction.reason.SYSTEM_DOWN',
  SHOP_OTHER: 'slip.deduction.reason.SHOP_OTHER',
};

export interface SlipDeductionChipProps {
  face: DeductionFace;
  reason?: string | null;
  note?: string | null;
  onChange: (patch: { applied?: boolean; reason?: string | null; note?: string | null }) => void;
}

export default function SlipDeductionChip({ face, reason, note, onChange }: SlipDeductionChipProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const panelId = useId();

  const locked = face.tone === 'locked';
  const applied = face.tone === 'applied';
  const cut = face.cut.toLocaleString();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      // 🔴 変換中の Escape は「変換の取消」。ここで閉じるとひとことが打てない
      if (e.key === 'Escape' && !composing.current) { e.stopPropagation(); setOpen(false); }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const tone = locked
    ? 'border-line bg-surface-alt text-content-tertiary cursor-not-allowed'
    : applied
      ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-700/60 dark:bg-red-900/20 dark:text-red-300'
      : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-300';

  /** 理由を選んだ瞬間の既定（裁定 44-3）。当店都合は会社が負担するので引かない */
  const pickReason = (r: NotProvidedReason) => {
    onChange({ reason: r, applied: !isShopSideReason(r) });
  };

  return (
    <div ref={rootRef} className="slip-deduction-chip relative shrink-0">
      <button
        type="button"
        disabled={locked}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={locked ? t('slip.deduction.locked') : t('slip.deduction.chip.title')}
        onClick={() => setOpen(v => !v)}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 min-h-[var(--slip-btn-h)] text-[11px] font-bold transition-colors ${tone}`}
      >
        {locked && <span aria-hidden>&#128274;</span>}
        <span className="slip-deduction-chip__label">{t(applied || locked ? 'slip.deduction.chip.applied' : 'slip.deduction.chip.available', { cut })}</span>
        {!locked && <span className="opacity-50 text-[9px]" aria-hidden>&#9662;</span>}
      </button>

      {open && !locked && (
        <div
          id={panelId}
          role="dialog"
          /* 結算条の中から開く浮層の印（print-cue.css が開いている間は結算条を切らない） */
          data-settlement-popover=""
          aria-label={t('slip.deduction.dialog.customerSide')}
          /* 合計フッターは画面のいちばん下なので上へ開く。右端に貼ると画面外へ出ない */
          className="absolute bottom-full right-0 z-50 mb-1 w-[320px] rounded-xl border border-line bg-surface shadow-xl"
        >
          <Group
            title={t('slip.deduction.dialog.customerSide')}
            hint={t('slip.deduction.dialog.customerSideHint')}
            reasons={CUSTOMER_SIDE_REASONS}
            selected={reason}
            onPick={pickReason}
            t={t}
          />
          <Group
            title={t('slip.deduction.dialog.shopSide')}
            hint={t('slip.deduction.dialog.shopSideHint')}
            reasons={SHOP_SIDE_REASONS}
            selected={reason}
            onPick={pickReason}
            t={t}
          />
          <div className="px-3 pb-2.5">
            <input
              type="text"
              maxLength={200}
              value={note ?? ''}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onChange={e => onChange({ note: e.target.value })}
              placeholder={t('slip.deduction.dialog.notePlaceholder')}
              className="bg-surface-card text-content w-full rounded-lg border border-line px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line bg-surface-alt px-3 py-2.5 rounded-b-xl">
            <span className={`text-xs font-bold ${applied ? 'text-red-600 dark:text-red-400' : 'text-content-secondary'}`}>
              {t('slip.deduction.dialog.apply')}{' '}
              <span className="tabular-nums">&minus;&yen;{cut}</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={applied}
              aria-label={t('slip.deduction.dialog.apply')}
              onClick={() => onChange({ applied: !applied })}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                applied ? 'bg-red-600' : 'bg-gray-300 dark:bg-gray-600'
              }`}
            >
              <span
                aria-hidden
                className={`absolute top-[3px] h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${
                  applied ? 'left-[26px]' : 'left-[3px]'
                }`}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Group({ title, hint, reasons, selected, onPick, t }: {
  title: string;
  hint: string;
  reasons: readonly string[];
  selected?: string | null;
  onPick: (r: NotProvidedReason) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between border-b border-line bg-surface-alt px-3 py-2 text-[10px] font-bold tracking-wider text-content-tertiary">
        <span>{title}</span>
        <span className="font-semibold tracking-normal">{hint}</span>
      </div>
      <div className="flex flex-col gap-0.5 p-2">
        {reasons.map(r => {
          const on = selected === r;
          return (
            <button
              key={r}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(r as NotProvidedReason)}
              className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                on
                  ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-700/50 dark:bg-red-900/20 dark:text-red-300'
                  : 'border-transparent text-content hover:bg-surface-hover'
              }`}
            >
              <span
                aria-hidden
                className={`h-3 w-3 shrink-0 rounded-full border-[1.5px] ${
                  on ? 'border-red-600 bg-red-600 shadow-[inset_0_0_0_2.5px_#fff]' : 'border-gray-300 dark:border-gray-500'
                }`}
              />
              {t(REASON_KEY[r])}
            </button>
          );
        })}
      </div>
    </div>
  );
}
