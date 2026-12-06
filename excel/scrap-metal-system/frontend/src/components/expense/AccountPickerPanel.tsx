import { useEffect, useMemo, useRef, useState } from 'react';
import { accountCategoryStyle } from '../../utils/expenseAccounts';
import { groupPreservingOrder, type AccountOption } from './AccountSelect';
import { useI18n } from '../../i18n/useI18n';

/**
 * 科目ピッカーの面板本体 — 商品選択(ProductSelector)の視覚言語の縮小移植。
 *
 * <p>大王の要望(2026-08-07): 「科目を選ぶときも商品選択のような弾出框にしてほしい。
 * そのほうが速く選べる」。67 商品には全画面モーダルが要るが 27 科目には
 * 中型パネルで足りるため、ProductSelector 本体(1246行、dnd/改価/履歴つき)は
 * 複用せず、<b>分類カード+検索+鍵盤導航だけ</b>を持ってくる。</p>
 *
 * <p>portal と定位は殻(AccountSelect)の責務。ここは面板の中身だけ。</p>
 */

/** 「よく使う」の使用回数記録。後端不要のローカル版(ProductSelector の frequent と同思想) */
const RECENT_KEY = 'account-picker-recent';
const RECENT_TOP = 6;

function loadRecent(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function recordAccountUse(id: number): void {
  const rec = loadRecent();
  rec[id] = (rec[id] ?? 0) + 1;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(rec));
  } catch {
    /* 容量超過等は黙って諦める — 記録は補助機能 */
  }
}

interface PanelGroup {
  majorCategory: string;
  accounts: AccountOption[];
  /** よく使う擬似分類だけ true(分類頭の色を固定するため) */
  isRecent?: boolean;
}

export default function AccountPickerPanel({
  accounts,
  value,
  onSelect,
  onClose,
}: {
  accounts: AccountOption[];
  value: number | '';
  onSelect: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  // 鍵盤導航: ProductSelector と同じ2モード(search=検索框 / grid=分類カード内)
  const [focusMode, setFocusMode] = useState<'search' | 'grid'>('search');
  const [focusCatIdx, setFocusCatIdx] = useState(0);
  const [focusItemIdx, setFocusItemIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => searchRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  const groups = useMemo<PanelGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const match = (a: AccountOption) =>
      !q || a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);

    const base: PanelGroup[] = groupPreservingOrder(accounts)
      .map((g) => ({ ...g, accounts: g.accounts.filter(match) }))
      .filter((g) => g.accounts.length > 0);

    // よく使う: 使用回数 top N を擬似分類として先頭に(検索中も母数に混ぜて絞る)
    const rec = loadRecent();
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const recent = Object.entries(rec)
      .map(([id, n]) => ({ a: byId.get(Number(id)), n }))
      .filter((x): x is { a: AccountOption; n: number } => !!x.a && match(x.a))
      .sort((x, y) => y.n - x.n)
      .slice(0, RECENT_TOP)
      .map((x) => x.a);
    if (recent.length > 0) {
      base.unshift({ majorCategory: 'よく使う', accounts: recent, isRecent: true });
    }
    return base;
  }, [accounts, query]);

  // 検索/絞り込みで焦点が範囲外に落ちたら先頭へ戻す
  useEffect(() => {
    if (focusCatIdx >= groups.length) {
      setFocusCatIdx(0);
      setFocusItemIdx(0);
    } else if (groups[focusCatIdx] && focusItemIdx >= groups[focusCatIdx].accounts.length) {
      setFocusItemIdx(0);
    }
  }, [groups, focusCatIdx, focusItemIdx]);

  // 焦点行を可視域へ(ProductSelector の data-fid + scrollIntoView と同法)
  useEffect(() => {
    if (focusMode !== 'grid') return;
    bodyRef.current
      ?.querySelector(`[data-afid="${focusCatIdx}-${focusItemIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [focusMode, focusCatIdx, focusItemIdx]);

  const pick = (a: AccountOption) => {
    recordAccountUse(a.id);
    onSelect(a.id);
  };

  // 鍵盤導航(パネル表示中は window で受ける — ProductSelector と同方式)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // IME 変換中のキーは無視 — 「がそりん」を確定する Enter が
      // grid の「選定」に化けて誤選択になる(実測で再現済み)
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (groups.length === 0) return;

      if (focusMode === 'search') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          searchRef.current?.blur();
          setFocusMode('grid');
          setFocusCatIdx(0);
          setFocusItemIdx(0);
        }
        return;
      }

      const cat = groups[focusCatIdx];
      if (!cat) return;
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          if (focusItemIdx < cat.accounts.length - 1) setFocusItemIdx(focusItemIdx + 1);
          else if (focusCatIdx < groups.length - 1) {
            setFocusCatIdx(focusCatIdx + 1);
            setFocusItemIdx(0);
          }
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (focusItemIdx > 0) setFocusItemIdx(focusItemIdx - 1);
          else if (focusCatIdx > 0) {
            const prev = groups[focusCatIdx - 1];
            setFocusCatIdx(focusCatIdx - 1);
            setFocusItemIdx(prev.accounts.length - 1);
          } else {
            setFocusMode('search');
            searchRef.current?.focus();
          }
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (focusCatIdx < groups.length - 1) {
            setFocusCatIdx(focusCatIdx + 1);
            setFocusItemIdx(0);
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (focusCatIdx > 0) {
            setFocusCatIdx(focusCatIdx - 1);
            setFocusItemIdx(0);
          }
          break;
        case 'Enter': {
          e.preventDefault();
          const a = cat.accounts[focusItemIdx];
          if (a) pick(a);
          break;
        }
        default:
          // 印字文字は検索框へ回す(ProductSelector と同じ「打てば検索」)
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            setFocusMode('search');
            searchRef.current?.focus();
          }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, focusMode, focusCatIdx, focusItemIdx, onClose]);

  return (
    <div className="flex flex-col max-h-[70vh]">
      {/* 検索框 */}
      <div className="p-2 border-b border-line shrink-0">
        <div className="relative">
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocusMode('search');
            }}
            placeholder={t('accountPicker.searchPlaceholder')}
            aria-label={t('accountPicker.searchAria')}
            className="w-full border border-line rounded-lg pl-3 pr-8 py-2 text-sm bg-surface-input text-content focus:ring-2 focus:ring-blue-500 outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label={t('accountPicker.clearSearch')}
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* 分類カード(CSS columns で 1〜3 列自動) */}
      <div ref={bodyRef} className="flex-1 overflow-y-auto p-2 ps-content">
        {groups.length === 0 ? (
          <p className="text-sm text-content-tertiary text-center py-6">
            {t('accountPicker.noResults', { query })}
          </p>
        ) : (
          <div className="ap-columns">
            {groups.map((g, ci) => {
              const style = g.isRecent
                ? { icon: '🔥', gradient: ['#f97316', '#c2410c'] as [string, string] }
                : accountCategoryStyle(g.majorCategory);
              return (
                <div
                  key={g.majorCategory}
                  className="bg-surface-card rounded-xl shadow-sm overflow-hidden border border-line mb-2"
                >
                  <div
                    className="flex items-center gap-1.5 px-3 py-1.5 select-none"
                    style={{
                      background: `linear-gradient(135deg, ${style.gradient[0]}, ${style.gradient[1]})`,
                    }}
                  >
                    <span className="text-sm">{style.icon}</span>
                    <span className="text-xs font-bold text-white tracking-wide">
                      {g.isRecent ? t('accountPicker.recent') : g.majorCategory}
                    </span>
                  </div>
                  <div>
                    {g.accounts.map((a, ii) => {
                      const focused =
                        focusMode === 'grid' && ci === focusCatIdx && ii === focusItemIdx;
                      const selected = a.id === value;
                      return (
                        <button
                          key={`${g.majorCategory}-${a.id}`}
                          type="button"
                          data-afid={`${ci}-${ii}`}
                          onClick={() => pick(a)}
                          className={`w-full flex items-center gap-2 px-3 min-h-[40px] text-left text-sm transition-colors ${
                            focused
                              ? 'accent-blue-bg ring-1 ring-inset ring-blue-300'
                              : selected
                                ? 'bg-surface-alt'
                                : 'hover:bg-surface-hover'
                          }`}
                        >
                          <span className="font-mono text-xs text-content-tertiary w-8 shrink-0">
                            {a.code}
                          </span>
                          <span className="text-content truncate">
                            {a.name}
                            {a.isActive === false ? t('accountPicker.inactiveSuffix') : ''}
                          </span>
                          {selected && <span className="ml-auto text-blue-500 shrink-0">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 鍵盤説明 */}
      <div className="hidden md:flex items-center gap-3 px-3 py-1.5 border-t border-line text-[10px] text-content-tertiary shrink-0">
        <span>
          <kbd className="ps-kbd">↑↓</kbd> {t('accountPicker.keyboard.account')}
        </span>
        <span>
          <kbd className="ps-kbd">←→</kbd> {t('accountPicker.keyboard.category')}
        </span>
        <span>
          <kbd className="ps-kbd">Enter</kbd> {t('accountPicker.keyboard.select')}
        </span>
        <span>
          <kbd className="ps-kbd">Esc</kbd> {t('accountPicker.keyboard.close')}
        </span>
      </div>
    </div>
  );
}
