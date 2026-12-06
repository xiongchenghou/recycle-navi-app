// a11y: 残存する jsx-a11y 警告は意図的に許容 — 地域ピッカー(plate-popup-close 相互排他制御)のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { PLATE_REGIONS } from '../utils/plateValidation';
import { usePlateSuggestions } from '../hooks/usePlateSuggestions';
import { searchRegions } from '../utils/plateSearch';
import { useI18n } from '../i18n/useI18n';


export default function MiniRegionPicker({ value, onSelect, label, compact, highlight }: { value: string; onSelect: (r: string) => void; label?: string; compact?: boolean; highlight?: boolean }) {
 const { t } = useI18n();
 const [open, setOpen] = useState(false);
 const [search, setSearch] = useState('');
 const [pos, setPos] = useState({ top: 0, left: 0 });
 const triggerRef = useRef<HTMLButtonElement>(null);
 const popupRef = useRef<HTMLDivElement>(null);
 const inputRef = useRef<HTMLInputElement>(null);

 const openPopup = () => {
  // Close other plate popups first
  window.dispatchEvent(new Event('plate-popup-close'));
  if (triggerRef.current) {
   const rect = triggerRef.current.getBoundingClientRect();
   const pw = Math.min(300, window.innerWidth - 16), ph = 320;
   let left = rect.left;
   let top = rect.bottom + 2;
   if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
   if (left < 8) left = 8;
   if (top + ph > window.innerHeight - 8) { top = rect.top - ph - 2; if (top < 8) top = 8; }
   setPos({ top, left });
  }
  setOpen(true);
  setSearch('');
 };

 useEffect(() => {
  if (open) setTimeout(() => inputRef.current?.focus(), 50);
 }, [open]);

 // Listen for plate-popup-close from other pickers → close
 useEffect(() => {
  if (!open) return;
  const handler = () => setOpen(false);
  window.addEventListener('plate-popup-close', handler);
  return () => window.removeEventListener('plate-popup-close', handler);
 }, [open]);

 // Click outside → close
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

 // 探し方は utils/plateSearch.ts の 1 本（PC の車牌詳細・iPad と共有）
 const matched = new Set(searchRegions(search));
 // 「よく使う」は真のデータから（店全体の多い順・BOARD #45）
 const suggestedRegions = usePlateSuggestions().regions;
 const matchRegion = (region: string): boolean => matched.has(region);

 const filtered = search
  ? PLATE_REGIONS.map(g => ({
    ...g,
    regions: g.regions.filter(r => matchRegion(r) || g.area.includes(search))
   })).filter(g => g.regions.length > 0)
  : PLATE_REGIONS;
 const frequentFiltered = search
  ? suggestedRegions.filter(r => matchRegion(r))
  : suggestedRegions;

 return (
  <>
   <button
    ref={triggerRef}
    type="button"
    onClick={openPopup}
    className={compact
     ? `px-1.5 py-0.5 text-xs rounded transition-colors flex items-center gap-0.5 ${highlight ? 'bg-green-600 text-white' : 'bg-surface-alt text-content hover:bg-green-100 dark:hover:bg-green-900/20'}`
     : 'px-2 max-md:min-h-touch md:h-[36px] text-sm md:text-xs border border-line rounded-md bg-surface-input text-content text-center min-w-[72px] flex items-center gap-1 hover:border-blue-400 transition-colors cursor-pointer'
    }
   >
    <span>{value || label || <span className="text-content-tertiary">{t('plateUi.region')}</span>}</span>
    <svg className="w-3 h-3 text-content-tertiary shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
   </button>
   {open && ReactDOM.createPortal(
    <div
     ref={popupRef}
     role="dialog"
     aria-label={t('plateUi.regionSelect')}
     data-mini-region-picker
     className="fixed z-[9999] w-[calc(100vw-16px)] max-w-[300px] bg-surface-card rounded-xl shadow-2xl border border-line overflow-hidden"
     style={{ top: pos.top, left: pos.left }}
      onPointerDown={e => e.preventDefault()}
    >
     {/* よく使う地域 — 最上部 */}
     {frequentFiltered.length > 0 && (
      <div className="p-2 border-b border-line">
       <div className="flex flex-wrap gap-1">
        {value && (
         <button
          onClick={() => { onSelect(''); setOpen(false); }}
          className="px-1.5 py-0.5 text-xs max-md:min-h-touch max-md:min-w-touch max-md:text-sm rounded-md text-red-500 hover:bg-red-50 dark:hover:bg-red-900/10 transition-colors"
          title={t('plateUi.regionClear')}
         >✕</button>
        )}
        {frequentFiltered.map(r => (
         <button
          key={r}
          onClick={() => { onSelect(r); setOpen(false); }}
          className={`px-2 py-1 text-xs max-md:min-h-touch max-md:min-w-touch max-md:text-sm rounded-md transition-colors font-medium ${r === value ? 'bg-green-600 text-white' : 'bg-surface-alt text-content hover:bg-surface-hover'}`}
         >{r}</button>
        ))}
       </div>
      </div>
     )}
     <div className="p-2 border-b border-line">
      <input
       ref={inputRef}
       value={search}
       onChange={e => setSearch(e.target.value)}
       placeholder={t('plateUi.regionSearch')}
       className="w-full px-2 py-1.5 text-xs bg-surface-alt text-content rounded-md border border-line outline-none focus:ring-1 focus:ring-blue-400"
      />
     </div>
     <div className="max-h-[200px] overflow-y-auto p-2 space-y-1.5">
      {filtered.map(g => (
       <div key={g.area}>
        <div className="text-[10px] font-bold text-content-tertiary uppercase tracking-wider px-1 mb-0.5">{g.area}</div>
        <div className="flex flex-wrap gap-1">
         {g.regions.map(r => (
          <button
           key={r}
           onClick={() => { onSelect(r); setOpen(false); }}
           className={`px-2 py-0.5 text-xs max-md:min-h-touch max-md:min-w-touch max-md:text-sm rounded-md transition-colors ${r === value ? 'bg-green-600 text-white' : 'bg-surface-alt text-content hover:bg-surface-hover'}`}
          >{r}</button>
         ))}
        </div>
       </div>
      ))}
      {filtered.length === 0 && frequentFiltered.length === 0 && <div className="py-3 text-center text-content-secondary text-xs">{t('plateUi.noMatch')}</div>}
     </div>
    </div>,
    document.body
   )}
  </>
 );
}
