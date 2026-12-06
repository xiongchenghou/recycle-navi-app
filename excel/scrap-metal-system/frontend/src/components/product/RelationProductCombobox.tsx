import { useEffect, useId, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import type { Product } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { rankRelationCandidates, readRecentRelationIds, rememberRelationId } from '../../utils/relationCandidates';
import { PANE_POPUP_ATTR } from '../../utils/productBoard';

/**
 * 「関連価格（基準商品）」を選ぶ、<b>打って絞れる</b>選択欄（大王 2026-10-06「原生の下拉は何十件も一番下まで引くのが大変」）。
 *
 * <ul>
 *   <li>打つと絞る — 開単頁の品名検索と同じ規則（かな・ローマ字・全半角。{@link rankRelationCandidates}）</li>
 *   <li>同じ分類を先、最近選んだ物を前に。各行に単価。先頭は常に「関連なし」</li>
 *   <li>↑↓で動かし Enter で選ぶ。Esc は<b>開いている間だけ</b>この欄が受ける（閉じていれば親の「編集を取り消す」へ届く）</li>
 * </ul>
 *
 * <p>候補の面板は body 直下へ出す（編集行は横スクロールの表の中で、そのまま絶対配置すると切れる）。</p>
 */
interface Props {
  products: readonly Product[];
  /** 編集中の商品（自分は候補に出さない・同分類の判定に使う） */
  self: Product;
  /** 選択中の基準商品 id。'' = 関連なし */
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
  /** 閉じているとき Enter/Esc を親（編集の保存・取消）へ渡す */
  onKeyDownWhenClosed?: (event: React.KeyboardEvent) => void;
}

const NONE = '__none__';

export default function RelationProductCombobox({ products, self, value, onChange, ariaLabel, className = '', onKeyDownWhenClosed }: Props) {
  const { t, locale } = useI18n();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<number[]>(() => readRecentRelationIds());
  const [rect, setRect] = useState<{ left: number; top: number; width: number; bottom: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = useMemo(() => products.find(p => String(p.id) === value) ?? null, [products, value]);
  const ranked = useMemo(
    () => rankRelationCandidates(products, { selfId: self.id, selfCategory: self.category, recentIds: recent, query }),
    [products, self.id, self.category, recent, query]);
  // 先頭は「関連なし」。選択肢の番号 0 = 関連なし、1.. = ranked
  const optionCount = ranked.length + 1;

  const label = (p: Product) => `${p.name}（¥${p.unitPrice.toLocaleString(locale)}）`;
  const shown = open ? query : (selected ? label(selected) : '');

  const place = () => {
    const r = inputRef.current?.getBoundingClientRect();
    if (r) setRect({ left: r.left, top: r.top, width: r.width, bottom: r.bottom });
  };
  /**
   * 開いた直後・入力のたびに、どの行を強調する（Enter で選ぶ）か。
   * 🔴 「連動しない」を既定にしない（A 審 #589 P1）: 既に関連のある商品で「sus」と打って Enter すると
   * 関係が黙って消え、保存で改価の依存が消えた。「連動しない」は明示して選ぶ（行を押す・↑で動かす）物。
   * - 入力あり: 最初の一致（無ければ -1 ＝ Enter は何もしない）
   * - 入力なし: いま選んでいる行（関連なしなら先頭）。選び直さない限り Enter で値は変わらない
   */
  const initialActive = (list: readonly Product[], typed: string): number => {
    if (typed.trim() !== '') return list.length > 0 ? 1 : -1;
    if (value === '') return 0;
    const at = list.findIndex(p => String(p.id) === value);
    return at >= 0 ? at + 1 : -1;
  };
  const openList = () => { place(); setActive(initialActive(ranked, '')); setOpen(true); };
  const close = () => { setOpen(false); setQuery(''); };

  useEffect(() => {
    if (!open) return undefined;
    const reposition = () => place();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => { window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true); };
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const choose = (index: number) => {
    if (index === 0) {
      if (value !== '') onChange('');
    } else {
      const picked = ranked[index - 1];
      if (picked) {
        setRecent(rememberRelationId(picked.id));
        if (String(picked.id) !== value) onChange(String(picked.id));
      }
    }
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // 変換中・変換確定（Safari は確定の Enter が keyCode 229）の Enter では選ばない
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); openList(); return; }
      onKeyDownWhenClosed?.(event);
      return;
    }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => (i + 1) % optionCount); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => (i < 0 ? optionCount - 1 : (i - 1 + optionCount) % optionCount)); }
    // 強調する行が無い（一致が無い）ときの Enter は何もしない。外側（編集の保存）へも渡さない
    else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (active >= 0) choose(active); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') { close(); }
  };

  const optionId = (i: number) => `${listId}-opt-${i}`;
  const rowClass = (i: number) => `flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm ${
    i === active ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200' : 'text-content hover:bg-surface-hover'}`;

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        placeholder={selected || open ? undefined : t('productList.relation.none')}
        value={shown}
        className={className}
        onFocus={openList}
        onClick={() => { if (!open) openList(); }}
        onChange={event => {
          // 閉じたまま打つと、ラベル（「名前（¥単価）」）の後ろへ文字が足される。足した分だけを検索語にする
          const typed = !open && event.target.value.startsWith(shown) ? event.target.value.slice(shown.length) : event.target.value;
          if (!open) place();
          setOpen(true);
          setQuery(typed);
          setActive(initialActive(rankRelationCandidates(products, { selfId: self.id, selfCategory: self.category, recentIds: recent, query: typed }), typed));
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {open && rect && ReactDOM.createPortal(
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          // body へ出しても、価格表の編集欄の「外」には数えない（押したら欄が閉じて選べなくなる）
          {...{ [PANE_POPUP_ATTR]: '' }}
          // 入力欄の下。画面の下が足りなければ上へ開く（編集行は画面の下の方にもある）
          className="fixed z-[9999] max-h-72 overflow-y-auto rounded-lg border border-line bg-surface-card py-1 shadow-xl"
          style={rect.bottom + 288 > window.innerHeight && rect.top > 288
            ? { left: rect.left, width: Math.max(rect.width, 280), bottom: window.innerHeight - rect.top + 4 }
            : { left: rect.left, width: Math.max(rect.width, 280), top: rect.bottom + 4 }}
          // 入力欄の blur より先に選べるよう、面板の押下では焦点を動かさない
          onMouseDown={event => event.preventDefault()}
        >
          {/* 選択肢のキー操作は入力欄（role=combobox）が受ける（↑↓・Enter）。行そのものは押下の的 */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
          <li id={optionId(0)} role="option" aria-selected={active === 0} data-option={NONE}
            className={rowClass(0)} onMouseEnter={() => setActive(0)} onClick={() => choose(0)}>
            <span>{t('productList.relation.none')}</span>
            {value === '' && <span aria-hidden="true">✓</span>}
          </li>
          {ranked.map((p, i) => (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <li key={p.id} id={optionId(i + 1)} role="option" aria-selected={active === i + 1} data-option={p.id}
              className={rowClass(i + 1)} onMouseEnter={() => setActive(i + 1)} onClick={() => choose(i + 1)}>
              <span className="min-w-0 flex-1 truncate">
                {p.name}
                <span className={`ml-2 text-xs ${i + 1 === active ? 'text-blue-700 dark:text-blue-200' : 'text-content-tertiary'}`}>{p.category}</span>
              </span>
              <span className={`shrink-0 tabular-nums text-xs ${i + 1 === active ? 'text-blue-700 dark:text-blue-200' : 'text-content-secondary'}`}>
                ¥{p.unitPrice.toLocaleString(locale)}{String(p.id) === value ? ' ✓' : ''}
              </span>
            </li>
          ))}
          {ranked.length === 0 && query.trim() !== '' && (
            <li role="presentation" className="px-3 py-2 text-xs text-content-tertiary">{t('productList.relation.noMatch')}</li>
          )}
        </ul>,
        document.body,
      )}
    </>
  );
}
