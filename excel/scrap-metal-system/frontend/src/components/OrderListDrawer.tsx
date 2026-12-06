import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SlipTabState } from '../types';
import { useI18n } from '../i18n/useI18n';
import { orderTabCopy } from '../utils/orderTabCopy';
import SlipTypeBadge from './SlipTypeBadge';
import SaleAccountingBadge from './SaleAccountingBadge';
import { saleAccountingFace } from '../utils/saleAccountingFace';
import { plateDetailText, tabIdentityTitle } from '../utils/tabIdentity';

interface Props {
  tabs: SlipTabState[];
  activeTabId: string;
  statusLabel: (tab: SlipTabState) => string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseAll: () => void;
  onCopy: (id: string) => void;
  onRefresh: (id: string) => void;
  onOpenDrafts?: () => void;
  onOpenHistory?: () => void;
  /** 済んだ伝票のタブだけを閉じる。済んだタブが無ければ渡されない（釦を出さない） */
  onCloseFinished?: () => void;
  autoCloseFinished?: boolean;
  onToggleAutoCloseFinished?: (on: boolean) => void;
}

/** Same order and handlers as the tabs; searching never reorders the workbench. */
export default function OrderListDrawer(props: Props) {
  const { t, locale } = useI18n();
  const copy = orderTabCopy(locale);
  const [query, setQuery] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(true);
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  const menuRef = useRef(menuId);
  menuRef.current = menuId;
  const titleId = useId();

  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    // On phones, show the orders without summoning the software keyboard.
    if (window.innerWidth >= 768) searchRef.current?.focus({ preventScroll: true });
    else panelRef.current?.focus({ preventScroll: true });
    const beforeOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (menuRef.current) {
          const trigger = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>('[data-order-menu]') ?? [])]
            .find(button => button.dataset.orderMenu === menuRef.current);
          setMenuId(null);
          trigger?.focus({ preventScroll: true });
        }
        else closeRef.current();
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const controls = [...panelRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = beforeOverflow;
      if (restoreFocus.current && returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
    };
  }, []);

  const needle = query.trim().toLocaleLowerCase();
  const filtered = props.tabs.filter(tab =>
    [tab.customerName, tab.customerNameKana, tab.plateNo, plateDetailText(tab), tab.savedSlipNo,
      t(tab.slipType === 'SALE' ? 'slipType.sale' : 'slipType.purchase')].some(value => String(value ?? '').toLocaleLowerCase().includes(needle))
  );
  const run = (action: () => void) => { props.onClose(); action(); };

  return createPortal(<div className="order-tabs-overlay" role="presentation" onMouseDown={event => {
    if (event.target === event.currentTarget) props.onClose();
  }}>
    <div ref={panelRef} tabIndex={-1} className="order-tabs-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><h2 id={titleId}>{copy.all} <span className="order-tabs-count">{props.tabs.length}</span></h2>
        <button type="button" className="order-tabs-drawer__close" onClick={props.onClose} aria-label={t('ui.common.close')}>×</button>
      </header>
      <input ref={searchRef} className="order-tabs-search" type="search" value={query}
        onChange={event => setQuery(event.target.value)} placeholder={copy.search} aria-label={copy.search}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            panelRef.current?.querySelector<HTMLButtonElement>('.order-tabs-row__select')?.focus();
          }
        }} />
      <p className="order-tabs-drawer__hint">{copy.orderHint}</p>
      <div className="order-tabs-list">
        {filtered.length === 0 && <p className="order-tabs-empty">{copy.empty}</p>}
        {filtered.map(tab => {
          const current = tab.id === props.activeTabId;
          const title = tabIdentityTitle(tab) || t('ui.tab.newSlip');
          return <div className="order-tabs-row" data-current={current} data-order-type={tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE'} key={tab.id}>
            <button type="button" className="order-tabs-row__select" aria-current={current ? 'true' : undefined}
              onClick={() => { restoreFocus.current = current; run(() => props.onSelect(tab.id)); }}>
              <span className="order-tabs-row__name"><SlipTypeBadge compact slipType={tab.slipType} />{title}</span>
              <span className="order-tabs-row__meta">
                <span>{props.statusLabel(tab) || t('ui.tab.newSlip')}</span>
                <SaleAccountingBadge face={saleAccountingFace(tab)} />
                {tab.savedSlipNo && <span>#{tab.savedSlipNo}</span>}
                {current && <span>· {copy.current}</span>}
              </span>
            </button>
            <button type="button" className="order-tabs-row__menu-trigger" data-order-menu={tab.id} aria-label={`${copy.more} · ${title}`}
              aria-expanded={menuId === tab.id} onClick={() => setMenuId(value => value === tab.id ? null : tab.id)}>⋯</button>
            {menuId === tab.id && <div className="order-tabs-row__menu" role="group" aria-label={`${copy.more} · ${title}`}>
              <button type="button" title={copy.sameCustomer} onClick={() => run(() => props.onCopy(tab.id))}>{copy.sameCustomer}</button>
              <button type="button" onClick={() => run(() => props.onRefresh(tab.id))}>{t('nav.tab.refresh')}</button>
              <button type="button" onClick={() => run(() => props.onCloseTab(tab.id))}>{t('nav.tab.close')}</button>
              <button type="button" onClick={() => run(() => props.onCloseOthers(tab.id))}>{t('nav.tab.closeOthers')}</button>
            </div>}
          </div>;
        })}
      </div>
      <footer>
        {props.onOpenDrafts && <button type="button" onClick={() => run(props.onOpenDrafts!)}>{t('ui.tab.draftList')}</button>}
        {props.onOpenHistory && <button type="button" onClick={() => run(props.onOpenHistory!)}>{t('ui.history.title')}</button>}
        {props.onCloseFinished && <button type="button" title={t('ui.tab.closeFinishedTitle')}
          onClick={() => run(props.onCloseFinished!)}>{t('ui.tab.closeFinished')}</button>}
        <button type="button" onClick={() => run(props.onCloseAll)}>{t('nav.tab.closeAll')}</button>
        {props.onToggleAutoCloseFinished && <label className="order-tabs-autoclose">
          <input type="checkbox" checked={props.autoCloseFinished ?? true}
            onChange={e => props.onToggleAutoCloseFinished!(e.target.checked)} />
          <span>{t('ui.tab.autoCloseSetting')}</span>
        </label>}
      </footer>
    </div>
  </div>, document.body);
}
