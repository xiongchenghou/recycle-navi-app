import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';
import { orderTabCopy } from '../utils/orderTabCopy';
import { clearTabBlock, requestClearTab } from '../utils/clearTabSignal';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { tabMenuShortcutLabel, type TabMenuItemId } from '../utils/orderShortcuts';

interface Props {
  x: number;
  y: number;
  tabId: string;
  onClose: () => void;
  onCloseTab: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseAll: () => void;
  onCopy: (tabId: string) => void;
  onCopyFull?: (tabId: string) => void;
  onRefresh: (tabId: string) => void;
  /** 管理者だけに渡す（外場のタブ）。後端も ADMIN を確かめる */
  onForceDelete?: (tabId: string) => void;
}

export default function TabContextMenu({
  x, y, tabId, onClose, onCloseTab, onCloseOthers, onCloseAll, onCopy, onCopyFull, onRefresh, onForceDelete,
}: Props) {
  const { t, locale } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const clearBlock = clearTabBlock(useSlipTabStore(s => s.tabs.find(x => x.id === tabId)));
  const [position, setPosition] = useState({ left: x, top: y });
  // 右に出すキーは本人の設定（☰「ショートカット」で録る・裁定 234〔仮番〕）＋本頁の固定キー
  const bindings = useOrderShortcutStore(s => s.bindings);
  const key = (item: TabMenuItemId) => tabMenuShortcutLabel(bindings, item) ?? undefined;

  useLayoutEffect(() => {
    const fit = () => {
      const bounds = ref.current?.getBoundingClientRect();
      setPosition({
        left: Math.max(8, Math.min(x, window.innerWidth - (bounds?.width ?? 240) - 8)),
        top: Math.max(8, Math.min(y, window.innerHeight - (bounds?.height ?? 280) - 8)),
      });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [x, y]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const escHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', escHandler);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', escHandler);
    };
  }, [onClose]);

  // Adjust position to stay in viewport
  const style: React.CSSProperties = {
    position: 'fixed',
    left: position.left,
    top: position.top,
    zIndex: 100,
    maxWidth: 'calc(100vw - 16px)',
    maxHeight: 'calc(100dvh - 16px)',
    overflowY: 'auto',
  };

  const items: { label: string; shortcut?: string; action: () => void; disabledNote?: string; danger?: boolean }[] = [
    { label: t('nav.tab.close'), shortcut: key('close'), action: () => onCloseTab(tabId) },
    { label: t('nav.tab.closeOthers'), shortcut: key('closeOthers'), action: () => onCloseOthers(tabId) },
    { label: t('nav.tab.closeAll'), shortcut: key('closeAll'), action: () => onCloseAll() },
    { label: '---', action: () => {} },
    { label: orderTabCopy(locale).sameCustomer, shortcut: key('sameCustomer'), action: () => onCopy(tabId) },
    ...(onCopyFull ? [{ label: t('nav.tab.copyFull'), shortcut: key('copyFull'), action: () => onCopyFull(tabId) }] : []),
    { label: t('nav.tab.refresh'), shortcut: key('refresh'), action: () => onRefresh(tabId) },
    { label: t('nav.tab.clear'), shortcut: key('clear'), action: () => requestClearTab(tabId), disabledNote: clearBlock ? t(clearBlock === 'saving' ? 'nav.tab.clearSaving' : 'nav.tab.clearLocked') : undefined },
    ...(onForceDelete ? [
      { label: '---', action: () => {} },
      { label: t('fieldForce.menu'), action: () => onForceDelete(tabId), danger: true },
    ] : []),
  ];

  return createPortal(
    <div ref={ref} style={style} className="bg-surface-card rounded-xl shadow-2xl border border-line py-2 w-max min-w-[240px]">
      {items.map((item, i) =>
        item.label === '---' ? (
          <div key={i} className="border-t border-line my-1.5" />
        ) : (
          <button
            key={i}
            title={item.disabledNote ?? item.label}
            disabled={!!item.disabledNote}
            onClick={() => { item.action(); onClose(); }}
            className="w-full text-left px-5 py-3 text-base text-content hover:bg-surface-hover hover:text-blue-500 transition-colors flex items-center justify-between disabled:cursor-not-allowed disabled:text-content-tertiary disabled:hover:bg-transparent disabled:hover:text-content-tertiary"
          >
            <span className={`min-w-0 whitespace-normal ${item.danger ? 'font-bold text-red-600 dark:text-red-400' : ''}`}>{item.label}{item.danger && <span className="ml-2 rounded bg-surface-hover px-1.5 text-xs font-bold text-content-secondary">{t('fieldForce.admin')}</span>}{item.disabledNote && <span className="block text-xs">{item.disabledNote}</span>}</span>
            {item.shortcut && <span className="text-sm text-content-tertiary ml-6 shrink-0 whitespace-nowrap">{item.shortcut}</span>}
          </button>
        )
      )}
    </div>, document.body
  );
}
