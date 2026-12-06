import { useEffect, useRef, useState, useCallback } from 'react';
import { getHistory, removeHistory, clearHistory } from '../utils/searchHistory';
import { useI18n } from '../i18n/useI18n';

interface Props {
  storageKey: string;
  visible: boolean;
  onSelect: (term: string) => void;
  onClose: () => void;
  /** refresh trigger — increment to re-read localStorage */
  refreshKey?: number;
}

export default function SearchHistoryDropdown({ storageKey, visible, onSelect, onClose, refreshKey = 0 }: Props) {
  const { t } = useI18n();
  const [items, setItems] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  // Load history when visible or refreshKey changes
  useEffect(() => {
    if (visible) {
      setItems(getHistory(storageKey));
    }
  }, [visible, storageKey, refreshKey]);

  // Close on outside click
  const handleMouseDown = useCallback((e: MouseEvent) => {
    if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
      onClose();
    }
  }, [onClose]);

  useEffect(() => {
    if (visible) {
      document.addEventListener('mousedown', handleMouseDown);
      return () => document.removeEventListener('mousedown', handleMouseDown);
    }
  }, [visible, handleMouseDown]);

  const handleRemove = (e: React.MouseEvent, term: string) => {
    e.stopPropagation();
    removeHistory(storageKey, term);
    setItems(prev => prev.filter(item => item !== term));
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    clearHistory(storageKey);
    setItems([]);
    onClose();
  };

  if (!visible || items.length === 0) return null;

  return (
    <div
      ref={containerRef}
      style={{ animation: 'searchHistoryIn 0.15s ease-out' }}
      className="absolute left-0 right-0 top-full mt-1 z-50 bg-surface-card border border-line rounded-lg shadow-lg overflow-hidden"
    >
      <ul role="listbox" aria-label={t('searchHistory.label')} className="max-h-60 overflow-y-auto py-1">
        {items.map(term => (
          <li
            key={term}
            role="option"
            aria-selected={false}
            tabIndex={0}
            onClick={() => onSelect(term)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(term); } }}
            className="flex items-center gap-2 px-3 py-1.5 text-sm text-content cursor-pointer hover:bg-surface-hover group"
          >
            {/* Clock icon */}
            <svg className="w-3.5 h-3.5 text-content-tertiary shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="flex-1 truncate">{term}</span>
            {/* Remove button */}
            <button
              type="button"
              onClick={e => handleRemove(e, term)}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-content-tertiary hover:text-content transition-opacity"
              title={t('searchHistory.remove')}
              aria-label={t('searchHistory.removeTerm', { term })}
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-3 py-1.5">
        <button
          type="button"
          onClick={handleClear}
          className="text-xs text-content-secondary hover:text-red-500 transition-colors"
        >
          {t('searchHistory.clear')}
        </button>
      </div>
    </div>
  );
}
