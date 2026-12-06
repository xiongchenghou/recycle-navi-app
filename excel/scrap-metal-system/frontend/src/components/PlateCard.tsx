// a11y: 残存する jsx-a11y 警告は意図的に許容 — ナンバープレート型のビジュアルピッカー(ポップアップ相互排他制御あり)のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useEffect, useRef, type ReactNode } from 'react';
import ReactDOM from 'react-dom';
import {
  validatePlateClass,
  filterPlateClass,
  explainPlateClassInput,
  PLATE_REGIONS,
} from '../utils/plateValidation';
import { usePlateSuggestions } from '../hooks/usePlateSuggestions';
import { searchRegions } from '../utils/plateSearch';
import { clampPopup } from '../utils/viewportFit';
import KanaPicker from './KanaPicker';
import {
  PLATE_SLOT_GHOST,
  shouldShowPlateGhost,
  PLATE_GHOST_BOX,
  PLATE_GHOST_TEXT,
} from '../utils/plateFace';
import { useI18n } from '../i18n/useI18n';

interface PlateCardProps {
  region: string;
  plateClass?: string;
  plateKana?: string;
  plateNo: string;
  /** If provided, fields are editable and this is called on save */
  onSave?: (field: 'region' | 'plateClass' | 'plateKana' | 'plateNo', value: string) => Promise<void>;
  disabled?: boolean;
  /** Compact mode: smaller, read-only, no labels — for inline display in lists */
  compact?: boolean;
  /**
   * 面の大きさ（compact でないときだけ）。`lg` = 240×120（顧客詳細の人物カード・新規顧客の見本）、
   * `md` = 184×92（取引履歴の詳細など、横に他の項目が並ぶ所）。既定は md。
   */
  size?: 'md' | 'lg';
}

/**
 * Format plate number like real Japanese plates:
 * 1234 → "12-34", 88 → "・・-88", 8 → "・・-・8"
 */
/** 一連番号を 88-01 の形へ。⚠️ 正本はここ — 写さずに import すること */
export function formatPlateNo(no: string): string {
  if (!no) return '・・-・・';
  const padded = no.padStart(4, '・');
  return padded.slice(0, 2) + '-' + padded.slice(2);
}

/**
 * 車牌の配色 —— 款 2「精致简洁」（大王 2026-10-25 客户页改版 ③④・全系統で統一）。
 * 白い面・細い灰の線・濃い灰の字、かなは小さな丸の中。緑の「本物そっくり」はやめた。
 * ⚠️ OCR 平板・外場の入力鍵盤は別物（ここを変えても動かない）。
 */
const PLATE_FRAME = 'border-[#d2d2d7] dark:border-[#48484a]';
const PLATE_BG = 'bg-white dark:bg-[#1c1c1e]';
/** 地名・分類番号（脇役の灰。白地で 5.1:1） */
const PLATE_TEXT = 'text-[#6e6e73] dark:text-[#a1a1a6]';
/** 一連番号・かな（主役の濃い灰） */
const PLATE_TEXT_NUM = 'text-[#1d1d1f] dark:text-[#f5f5f7]';
/** かなの丸 */
const PLATE_KANA_DOT = 'bg-[#f5f5f7] dark:bg-[#2c2c2e]';
/** 編集できる枠の hover（緑をやめたので中立の灰） */
const PLATE_HOVER = 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]';

const FACE = {
  md: {
    box: 'w-[184px] h-[92px] rounded-[13px] px-3.5 py-2.5',
    top: 'text-[13px]',
    kana: 'w-7 h-7 text-[15px]',
    no: 'text-[38px]',
  },
  lg: {
    box: 'w-[240px] h-[120px] rounded-2xl px-[18px] py-3.5',
    top: 'text-[15px]',
    kana: 'w-[34px] h-[34px] text-[18px]',
    no: 'text-[52px]',
  },
} as const;

/**
 * 一連番号を描く。埋め字の「・」は全角で数字の倍ほど幅を取るので、6 割の大きさで淡く出す
 * （「・・-88」が 240px の面からはみ出さないように。実物の板も点は数字より小さい）。
 */
export function PlateNoText({ value }: { value: string }) {
  const text = formatPlateNo(value);
  const parts = text.split(/(・+)/).filter(Boolean);
  return (
    <>
      {parts.map((part, i) => part.startsWith('・')
        ? <span key={i} aria-hidden="true" className="text-[0.6em] opacity-50">{part}</span>
        : part)}
    </>
  );
}

export default function PlateCard({ region, plateClass, plateKana, plateNo, onSave, disabled, compact, size = 'md' }: PlateCardProps) {
  const { t } = useI18n();
  const editable = !!onSave && !disabled && !compact;

  // ============ Compact mode — 一覧の 1 行（高さ 32px・草稿 B） ============
  if (compact) {
    const head = [region, plateClass].filter(Boolean).join(' ');
    return (
      <span
        data-testid="plate-compact"
        className={`inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-[9px] border ${PLATE_FRAME} ${PLATE_BG} pl-2.5 pr-3 leading-none hover:ring-2 hover:ring-blue-400/60 transition-all cursor-pointer`}
      >
        {head && <span className={`text-[11px] ${PLATE_TEXT}`}>{head}</span>}
        {plateKana && <span className={`text-[13px] font-semibold ${PLATE_TEXT_NUM}`}>{plateKana}</span>}
        <span className={`text-[17px] font-semibold tabular-nums ${PLATE_TEXT_NUM}`}><PlateNoText value={plateNo} /></span>
      </span>
    );
  }

  const face = FACE[size];

  // ============ Full mode (editable plate card) ============
  return (
    <div
      data-testid="plate-face"
      className={`inline-flex flex-col justify-between shrink-0 border ${PLATE_FRAME} ${PLATE_BG} ${face.box} overflow-visible shadow-[0_1px_3px_rgba(0,0,0,0.06)]`}
    >
      {/* 上段: 地名（左）+ 分類番号（右） */}
      <div className={`flex items-center justify-between gap-2 font-medium leading-none ${face.top} ${PLATE_TEXT}`}>
        <div className="min-w-0">
          {editable ? (
            <RegionPicker
              value={region}
              ghost={shouldShowPlateGhost(editable, region)}
              onSelect={async (v) => { await onSave!('region', v); }}
            />
          ) : (
            <span className="whitespace-nowrap">{region || '—'}</span>
          )}
        </div>
        <div>
          {editable ? (
            <PlateField
              value={plateClass || ''}
              placeholder={PLATE_SLOT_GHOST.plateClass}
              ghost={shouldShowPlateGhost(editable, plateClass)}
              width="w-14"
              className={`font-medium ${PLATE_TEXT}`}
              filter={filterPlateClass}
              check={(value) => { const m = validatePlateClass(value); return m ? t(m.key, m.params) : null; }}
              explain={(raw) => { const m = explainPlateClassInput(raw); return m ? t(m.key, m.params) : null; }}
              onSave={async (v) => { await onSave!('plateClass', v); }}
              testId="plate-input-plateClass"
            />
          ) : (
            <span className="tabular-nums">{plateClass || '—'}</span>
          )}
        </div>
      </div>
      {/* 下段: かな（丸の中）+ 一連指定番号（大きく） */}
      <div className="flex items-center gap-3">
        <div className="shrink-0">
          {editable ? (
            <KanaPicker
              value={plateKana || ''}
              size="sm"
              variant="plate"
              placeholder={PLATE_SLOT_GHOST.plateKana}
              onSelect={async (v) => { await onSave!('plateKana', v); }}
            />
          ) : (
            <span className={`flex items-center justify-center rounded-full font-semibold ${face.kana} ${PLATE_KANA_DOT} ${PLATE_TEXT_NUM}`}>{plateKana || '—'}</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {editable ? (
            <PlateField
              value={plateNo}
              placeholder={PLATE_SLOT_GHOST.plateNo}
              ghost={shouldShowPlateGhost(editable, plateNo)}
              width="w-full"
              className={`font-semibold tabular-nums tracking-[-0.5px] leading-none ${face.no}`}
              display={(v) => <PlateNoText value={v} />}
              onSave={async (v) => { await onSave!('plateNo', v); }}
              testId="plate-input-plateNo"
            />
          ) : (
            <span className={`block whitespace-nowrap font-semibold tabular-nums tracking-[-0.5px] leading-none ${face.no} ${PLATE_TEXT_NUM}`}><PlateNoText value={plateNo} /></span>
          )}
        </div>
      </div>
    </div>
  );
}

// ========== PlateField (inline editable) ==========

function PlateField({ value, placeholder, ghost, width, className, filter, check, explain, imeHint, display, onSave, testId }: {
  value: string;
  /** 入力欄の data-testid（見た目の class で探させない） */
  testId?: string;
  placeholder: string;
  /** 空欄を点線の枠で見せる（押せる場所だと分かるように） */
  ghost?: boolean;
  width: string;
  className?: string;
  filter?: (v: string) => string;
  check?: (v: string) => string | null;
  /**
   * 濾過で落ちた字の理由。**filter があると check は綺麗な値しか見ない**ので、
   * 打ち間違いは何も言わずに消える（大王 2026-08-15「打っても無反応」）。
   * ここで理由を受け取り、既にある赤い吹き出しへ流す。
   */
  explain?: (raw: string) => string | null;
  imeHint?: boolean;
  /** 確定済みの値の見せ方（一連番号は埋め字を小さく描くので ReactNode） */
  display?: (v: string) => ReactNode;
  onSave: (v: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  const [error, setError] = useState('');

  useEffect(() => { setVal(value); }, [value]);

  const commit = () => {
    const trimmed = val.trim();
    const err = check ? check(trimmed) : null;
    if (err) { setError(err); return; }
    if (trimmed !== value) onSave(trimmed);
    setEditing(false);
    setError('');
  };

  if (editing) {
    return (
      <div className="relative">
        <input
          autoFocus
          data-testid={testId}
          value={val}
          onChange={e => {
            const raw = e.target.value;
            const v = filter ? filter(raw) : raw;
            setVal(v);
            // 落ちた字の理由を優先する。check は濾過後の綺麗な値しか見ないので
            // 「打ったのに出ない」理由はこちらでしか出せない
            setError(explain?.(raw) || check?.(v) || '');
          }}
          onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setVal(value); setEditing(false); setError(''); } }}
          {...(imeHint ? { style: { imeMode: 'active' } as React.CSSProperties, lang: 'ja' } : {})}
          className={`${width} text-sm bg-transparent border-b-2 ${error ? 'border-red-400 ring-1 ring-red-300/50' : 'border-blue-400'} outline-none text-center py-0.5 text-gray-800 dark:text-gray-100 ${className || ''}`}
        />
        {error && (
          <div className="absolute left-1/2 -translate-x-1/2 top-[calc(100%+4px)] z-50 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-[10px] whitespace-nowrap shadow-lg leading-tight">
            <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-red-600 rotate-45" />
            {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <span
      role="button"
      tabIndex={0}
      onClick={() => { setVal(value); setEditing(true); }}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setVal(value); setEditing(true); } }}
      className={`${width} relative inline-flex items-center justify-center cursor-pointer ${PLATE_HOVER} rounded px-0.5 py-0.5 transition-colors group ${ghost ? PLATE_GHOST_BOX : ''} ${className || ''}`}
    >
      {/* 🔴 折り返さない —— 編集できる面だけ「34-/81」と 2 行に割れていた（2026-11-11 実測・裁定 260）。
          鉛筆は幅を取らない浮き札にして、数字の幅を面の中へ収める */}
      <span className={`whitespace-nowrap ${PLATE_TEXT_NUM}`}>{value ? (display ? display(value) : value) : <span className={`${PLATE_GHOST_TEXT} text-xs`}>{placeholder}</span>}</span>
      <svg aria-hidden="true" className="pointer-events-none absolute -right-1.5 -top-1 w-2.5 h-2.5 text-gray-400 dark:text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
      </svg>
    </span>
  );
}

// ========== RegionPicker (popup) ==========

function RegionPicker({ value, ghost, onSelect }: {
  value: string;
  /** 空欄を点線の枠で見せる（押せる場所だと分かるように） */
  ghost?: boolean;
  onSelect: (region: string) => void;
}) {
  const { t } = useI18n();
  const translatedRegion = t('plateUi.region');
  const regionGhost = translatedRegion === 'plateUi.region' ? PLATE_SLOT_GHOST.region : translatedRegion;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [pos, setPos] = useState({ top: 0, left: 0, width: 440 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const openPopup = () => {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const ph = 420;
      // 左右は共通の純関数へ。ここには右クランプしか無く **左クランプが欠けていた**ので、
      // 375px 幅では left = -73 になり、パネルの左 73px が画面外で永久に届かなかった
      //（fixed なのでスクロールバーも出ず、指で引きずって探すこともできない）。
      // 兄弟の MiniRegionPicker / ClassNumPad / KanaPicker / AccountSelect は
      // 元から両方持っている。2026-08-16 実測。
      const { left, width } = clampPopup({
        triggerLeft: rect.left,
        popupW: 440,
        viewportW: window.innerWidth,
      });
      let top = rect.bottom + 4;
      if (top + ph > window.innerHeight - 8) { top = rect.top - ph - 4; if (top < 8) top = 8; }
      setPos({ top, left, width });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (open) { setSearch(''); setTimeout(() => inputRef.current?.focus(), 50); }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popupRef.current && !popupRef.current.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // 探し方は utils/plateSearch.ts の 1 本（漢字・読み・ローマ字）。「よく使う」は真のデータから（BOARD #45）
  const matched = new Set(searchRegions(search));
  const filtered = search
    ? PLATE_REGIONS.map(g => ({ ...g, regions: g.regions.filter(r => matched.has(r)) })).filter(g => g.regions.length > 0)
    : PLATE_REGIONS;
  const suggested = usePlateSuggestions().regions;
  const frequentFiltered = search ? suggested.filter(r => matched.has(r)) : suggested;

  const handleSelect = (r: string) => { onSelect(r); setOpen(false); };

  return (
    <div ref={triggerRef}>
      <div
        role="button"
        tabIndex={0}
        onClick={openPopup}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPopup(); } }}
        className={`group flex items-center gap-0.5 cursor-pointer rounded px-1 py-0.5 transition-colors ${PLATE_HOVER} ${ghost ? PLATE_GHOST_BOX : ''} ${PLATE_TEXT}`}
      >
        <span>{value || <span className={`${PLATE_GHOST_TEXT} text-xs`}>{regionGhost}</span>}</span>
        <svg className="w-3 h-3 text-gray-400 dark:text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </div>
      {open && ReactDOM.createPortal(
        <div
          ref={popupRef}
          role="dialog"
          aria-label={t('plateUi.regionSelect')}
          className="fixed z-[9999] bg-surface-card rounded-xl shadow-2xl border border-line overflow-hidden"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
          onPointerDown={e => e.stopPropagation()}
        >
          {frequentFiltered.length > 0 && (
            <div className="p-2 border-b border-line">
              <div className="flex flex-wrap gap-1.5 md:gap-1">
                {value && (
                  <button
                    onClick={() => { onSelect(''); setOpen(false); }}
                    className="max-md:min-w-touch max-md:min-h-touch text-base md:px-2 md:py-1 md:text-sm rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/10 transition-colors"
                    title={t('plateUi.regionClear')}
                    aria-label={t('plateUi.regionClear')}
                  >✕</button>
                )}
                {frequentFiltered.map(r => (
                  <button
                    key={r}
                    onClick={() => { onSelect(r); setOpen(false); }}
                    className={`max-md:min-h-touch px-3 text-base md:px-2.5 md:py-1.5 md:text-sm rounded-lg transition-colors font-medium ${
                      r === value ? 'bg-blue-500 text-white' : 'bg-surface-alt text-content hover:bg-surface-hover'
                    }`}
                  >{r}</button>
                ))}
              </div>
            </div>
          )}
          <div className="p-3 border-b border-line">
            <input
              ref={inputRef}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('plateUi.regionSearch')}
              className="w-full max-md:min-h-touch px-3 text-base md:py-2.5 md:text-sm bg-surface-alt text-content rounded-lg border border-line outline-none focus:ring-1 focus:ring-blue-400"
            />
          </div>
          <div className="max-h-[300px] overflow-y-auto p-3 space-y-2.5">
            {value && (
              <button
                onClick={() => { onSelect(''); setOpen(false); }}
                className="w-full text-left max-md:min-h-touch px-3 text-sm md:py-1 md:text-xs text-content-secondary hover:bg-red-50 dark:hover:bg-red-900/10 rounded-lg"
              >{t('plateUi.regionClear')}</button>
            )}
            {filtered.map(g => (
              <div key={g.area}>
                <div className="text-xs font-bold text-content-tertiary uppercase tracking-wider px-1 mb-1">{g.area}</div>
                <div className="flex flex-wrap gap-2 md:gap-1.5">
                  {g.regions.map(r => (
                    <button
                      key={r}
                      onClick={() => handleSelect(r)}
                      className={`max-md:min-h-touch px-3 text-base md:py-1.5 md:text-sm rounded-lg transition-colors ${
                        r === value ? 'bg-blue-500 text-white font-medium' : 'bg-surface-alt text-content hover:bg-surface-hover'
                      }`}
                    >{r}</button>
                  ))}
                </div>
              </div>
            ))}
            {filtered.length === 0 && frequentFiltered.length === 0 && <div className="py-4 text-center text-content-secondary text-sm">{t('plateUi.noMatch')}</div>}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
