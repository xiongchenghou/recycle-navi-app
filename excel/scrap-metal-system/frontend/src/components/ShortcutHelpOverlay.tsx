import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import { useScaleStore } from '../hooks/useScaleLive';
import { scaleLiveOn } from '../utils/scaleTake';
import { useAuthStore } from '../stores/useAuthStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { SHORTCUT_ACTIONS, SHORTCUT_LABEL_KEY, comboParts, scaleSmallKeyLabel, shortcutLive } from '../utils/orderShortcuts';

/**
 * グローバルショートカットヘルプ
 *
 * 入力欄以外で `?` (Shift+/) を押すとモーダル表示。Escape / 背景クリックで閉じる。
 * Layout に常駐し全ページで有効。
 */

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[1.75rem] px-1.5 py-0.5 rounded-md border border-line bg-surface-alt text-content text-[11px] font-semibold shadow-sm">
      {children}
    </kbd>
  );
}

export default function ShortcutHelpOverlay() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  // 秤の行は開関が ON のときだけ（OFF なら一覧も今までどおり）
  const scaleOn = useScaleStore((st) => scaleLiveOn(st.both));
  const liveGate = useOrderShortcutStore((st) => st.gate);
  // 開単 ☰ のショートカットは本人の設定を読む（大王 2026-10-26）。本人のキーが当たる固定キーは「あなたの設定が優先」
  const userBindings = useOrderShortcutStore((st) => st.bindings);
  const loadShortcuts = useOrderShortcutStore((st) => st.load);
  const operatorId = useAuthStore((st) => st.operatorId);
  useEffect(() => { if (open && operatorId != null) void loadShortcuts(operatorId); }, [open, operatorId, loadShortcuts]);
  const userRows = SHORTCUT_ACTIONS.flatMap((id) => {
    const combo = userBindings[id];
    // 秤の開関が OFF の間は効かないキーを並べない（F8・F9 はもとの働き）
    return combo && shortcutLive(id, liveGate) ? [{ keys: comboParts(combo), desc: t(SHORTCUT_LABEL_KEY[id]) }] : [];
  });
  const userCombos = new Set(Object.values(userBindings).filter((c): c is string => !!c));
  const shortcutGroups = [
    {
      title: t('shortcutSettings.help.group'),
      mine: true,
      rows: userRows.length ? userRows : [{ keys: [] as string[], desc: t('shortcutSettings.help.none') }],
    },
    {
      title: t('shortcuts.group.general'),
      rows: [
        { keys: ['?'], desc: t('shortcuts.toggle') },
        { keys: ['Esc'], desc: t('shortcuts.closeDialog') },
      ],
    },
    {
      title: t('shortcuts.group.tabs'),
      rows: [
        { keys: ['Ctrl', 'N'], desc: t('shortcuts.newTab') },
        { keys: ['Ctrl', 'D'], desc: t('shortcuts.duplicateTab') },
        { keys: ['Ctrl', 'Tab'], desc: t('shortcuts.nextTab') },
        { keys: ['Ctrl', 'Shift', 'Tab'], desc: t('shortcuts.prevTab') },
        { keys: ['Ctrl', 'S'], desc: t('shortcuts.save') },
      ],
    },
    {
      title: t('shortcuts.group.items'),
      rows: [
        { keys: ['F2'], desc: t('shortcuts.productList') },
        { keys: ['Space'], desc: t('shortcuts.productListEmpty') },
        { keys: ['Enter'], desc: t('shortcuts.forward') },
        { keys: ['Shift', 'Enter'], desc: t('shortcuts.backward') },
        { keys: ['↑', '↓', '←', '→'], desc: t('shortcuts.moveCell') },
        { keys: ['Ctrl', 'N'], desc: t('shortcuts.registerCustomer') },
        ...(scaleOn ? [
          ...(scaleSmallKeyLabel(userBindings, liveGate) === 'F9' ? [{ keys: ['F9'], desc: t('shortcuts.scaleSmall') }] : []),
          { keys: ['Shift', 'F9'], desc: t('shortcuts.scaleTruck') },
          { keys: ['Ctrl', 'Shift', 'D'], desc: t('shortcuts.scaleCopy') },
        ] : []),
      ],
    },
    {
      title: t('shortcuts.group.history'),
      rows: [{ keys: ['Esc'], desc: t('shortcuts.historyEscape') }],
    },
  ];

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!open || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        setOpen(false);
        return;
      }

      if (open && e.key === 'Tab' && !e.defaultPrevented) {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        )).filter(element => element.tabIndex >= 0
          && !element.closest('[hidden], [aria-hidden="true"]')
          && getComputedStyle(element).display !== 'none'
          && getComputedStyle(element).visibility !== 'hidden');
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) {
          e.preventDefault();
          dialog.focus({ preventScroll: true });
        } else if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!e.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
        return;
      }

      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
      if (isEditable) return;
      e.preventDefault();
      if (!open) {
        previousFocusRef.current = document.activeElement instanceof HTMLElement
          ? document.activeElement : null;
      }
      setOpen(!open);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      const previous = previousFocusRef.current;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* backdrop (クリックで閉じる) */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setOpen(false)}
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] cursor-default"
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('shortcuts.dialog')}
        className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-surface-card border border-line shadow-2xl"
      >
        <div className="sticky top-0 flex items-center justify-between px-5 py-3.5 border-b border-line bg-surface-card rounded-t-2xl">
          <h2 className="text-sm font-bold text-content flex items-center gap-2">
            <svg className="w-4 h-4 text-content-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <rect x="3" y="6" width="18" height="12" rx="2" strokeLinecap="round" strokeLinejoin="round" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M7 10h.01M11 10h.01M15 10h.01M17 10h.01M7 14h10" />
            </svg>
            {t('shortcuts.title')}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('ui.common.close')}
            className="w-7 h-7 max-md:min-w-touch max-md:min-h-touch flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover hover:text-content transition-colors"
          >
            ✕
          </button>
        </div>

        <div className="px-5 py-4 space-y-5">
          {shortcutGroups.map((group) => (
            <div key={group.title}>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-content-tertiary mb-2">
                {group.title}
              </h3>
              <div className="space-y-1.5">
                {group.rows.map((row, i) => {
                  const overridden = !('mine' in group) && userCombos.has(row.keys.join('+'));
                  return (
                  <div key={i} className="flex items-center justify-between gap-4 py-1" data-overridden={overridden ? 'true' : undefined}>
                    <span className={`text-sm text-content-secondary${overridden ? ' line-through opacity-60' : ''}`}>
                      {row.desc}{overridden && <span className="no-underline"> {t('shortcutSettings.help.overridden')}</span>}
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {row.keys.map((k, ki) => (
                        <span key={ki} className="flex items-center gap-1">
                          {ki > 0 && <span className="text-content-tertiary text-[10px]">+</span>}
                          <Kbd>{k}</Kbd>
                        </span>
                      ))}
                    </span>
                  </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-line text-xs text-content-tertiary">
          {t('shortcuts.hintBefore')} <Kbd>?</Kbd> {t('shortcuts.hintAfter')}
        </div>
      </div>
    </div>
  );
}
