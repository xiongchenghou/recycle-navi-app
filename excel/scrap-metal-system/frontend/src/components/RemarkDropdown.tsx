import { useState, useEffect, useRef } from 'react';
import type { CommonRemark } from '../types';
import { remarkApi } from '../api/remarks';
import { getCachedRemarks, setCachedRemarks } from '../utils/remarkStorage';
import { useI18n } from '../i18n/useI18n';

interface Props {
  value: string;
  onChange: (value: string) => void;
  dropUp?: boolean;
  /** ロック済み伝票では入力を止める — 親の pointer-events-none はキーボード
      (Tab フォーカス) を通してしまうため、input 自体を disabled にする必要がある */
  disabled?: boolean;
}

export default function RemarkDropdown({ value, onChange, dropUp, disabled }: Props) {
  const { t } = useI18n();
  const [remarks, setRemarks] = useState<CommonRemark[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Load remarks: try backend first, fallback to IndexedDB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Try cloud first
      try {
        const res = await remarkApi.getAll();
        if (!cancelled) {
          setRemarks(res.data);
          setCachedRemarks(res.data);
        }
      } catch {
        // Fallback to IndexedDB cache
        const cached = await getCachedRemarks();
        if (!cancelled) {
          setRemarks(cached.sort((a, b) => b.useCount - a.useCount));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleSelect = (remark: CommonRemark) => {
    onChange(remark.text);
    setOpen(false);
    // Record usage in background
    remarkApi.recordUse(remark.id).catch(() => {});
  };

  return (
    <div ref={ref} className="relative flex-1 group/remark">
      {/* slip-cell-box: 完了伝票の「紙」モードで枠と地色を落とすための目印（index.css .slip-paper） */}
      <div className="slip-cell-box flex items-center rounded-lg border border-line bg-surface-alt transition-all duration-200 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500">
        <input
          type="text"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-full h-[var(--remark-h)] px-3 text-sm outline-none bg-transparent text-content rounded-l-lg disabled:cursor-not-allowed"
          placeholder={t('slip.remark.placeholder')}
        />
        {value && !disabled && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onChange('');
            }}
            className="shrink-0 w-5 h-5 mx-1 flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-content-tertiary hover:text-content hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors outline-none focus:ring-0 focus-visible:ring-0 opacity-0 group-hover/remark:opacity-100 group-focus-within/remark:opacity-100"
            title={t('slip.remark.clear')}
            tabIndex={-1}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        )}
        {/* 完了伝票（disabled）では ▼ を描かない。押せない操作子を紙の上に残すと
            「編集できそう」に見え、視覚誘導そのものを裏切る。高さは input 側の
            --remark-h が決めているので、消しても幾何は動かない */}
        {!disabled && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            // ⚠️ `md:min-w-0` は使えない —— flex item の既定 `min-width:auto`（min-content）を
//    0 に落とすので、**PC でこのボタンが 38 → 36.7px に潰れた**（1280px 実測）。
//    `max-md:` なら PC 側に宣言が 1 つも出ないので、既定のまま無傷。
          className="px-3 max-md:min-w-touch h-[var(--remark-h)] border-l-2 border-line bg-surface-alt hover:bg-surface-hover text-content-secondary text-xs rounded-r-lg"
            title={t('slip.remark.commonList')}
            tabIndex={-1}
          >
            ▼
          </button>
        )}
      </div>
      {open && remarks.length > 0 && (
        // min-w: 入力欄が狭くてもリストは畳まない（w-full だけだと候補が縦一列に潰れる）
        <div
          /* 結算条の中から開く浮層の印。印刷の合図で結算条を縦に切っている間も、開いている間は切らない（print-cue.css） */
          data-settlement-popover=""
          className={`absolute z-20 left-0 w-full min-w-[18rem] bg-surface-card border border-line rounded-xl shadow-2xl max-h-72 overflow-auto ${dropUp ? 'bottom-full mb-1' : 'mt-1'}`}
        >
          {remarks.map((r) => (
            <button
              key={r.id}
              type="button"
              onMouseDown={() => handleSelect(r)}
              className="w-full flex items-baseline justify-between gap-3 text-left px-4 py-2.5 max-md:min-h-touch max-md:items-center text-sm text-content hover:bg-surface-hover border-b border-line last:border-0"
            >
              <span className="min-w-0 break-words">{r.text}</span>
              <span className="shrink-0 text-xs tabular-nums text-content-tertiary">{t('slip.remark.useCount', { count: r.useCount })}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
