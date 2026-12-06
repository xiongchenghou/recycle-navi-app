import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useIsMobile } from './useIsMobile';
import { focusQuietly } from '../utils/quietFocus';

type EntryField = HTMLInputElement | HTMLTextAreaElement;
interface Cursor { field: EntryField; row?: string; name?: string; start: number | null; end: number | null; direction: 'forward' | 'backward' | 'none' | null }
interface Context { cursor?: Cursor; scroll: Map<HTMLElement, { left: number; top: number }> }

/** Ephemeral view state only. Business values keep their existing store/blur contract. */
export function useOrderTabContext(activeTabId: string, tabIds: readonly string[]) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contexts = useRef(new Map<string, Context>());
  const activeRef = useRef(activeTabId);
  activeRef.current = activeTabId;
  const previousTab = useRef(activeTabId);
  const contextFor = useCallback((id: string) => {
    let context = contexts.current.get(id);
    if (!context) { context = { scroll: new Map() }; contexts.current.set(id, context); }
    return context;
  }, []);
  const rememberField = useCallback((target: EventTarget | null) => {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    if (target.type === 'file' || target.type === 'hidden') return;
    const id = target.closest<HTMLElement>('[data-order-tab-id]')?.dataset.orderTabId;
    if (!id || !rootRef.current?.contains(target)) return;
    contextFor(id).cursor = { field: target, row: target.dataset.entryRow, name: target.dataset.entryField,
      start: target.selectionStart, end: target.selectionEnd, direction: target.selectionDirection };
  }, [contextFor]);
  // The form still owns blur/commit. This hook only captures view state before its layout changes.
  const isMobile = useIsMobile(768, () => rememberField(document.activeElement));
  const previousLayout = useRef(isMobile);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const focus = (event: FocusEvent) => rememberField(event.target);
    const scroll = (event: Event) => {
      if (!(event.target instanceof HTMLElement)) return;
      const id = event.target.closest<HTMLElement>('[data-order-tab-id]')?.dataset.orderTabId;
      if (id !== activeRef.current) return;
      contextFor(id).scroll.set(event.target, { left: event.target.scrollLeft, top: event.target.scrollTop });
    };
    root.addEventListener('focusin', focus, true);
    root.addEventListener('focusout', focus, true);
    root.addEventListener('scroll', scroll, true);
    return () => {
      root.removeEventListener('focusin', focus, true);
      root.removeEventListener('focusout', focus, true);
      root.removeEventListener('scroll', scroll, true);
    };
  }, [contextFor, rememberField]);

  /** Capture caret before blur; existing amount/dust editors commit here before a switch. */
  const prepareSwitch = useCallback(() => {
    const target = document.activeElement;
    rememberField(target);
    if (target instanceof HTMLElement && rootRef.current?.contains(target)) target.blur();
  }, [rememberField]);

  useEffect(() => {
    for (const id of contexts.current.keys()) if (!tabIds.includes(id)) contexts.current.delete(id);
  }, [tabIds]);

  useLayoutEffect(() => {
    const switched = previousTab.current !== activeTabId;
    // 前のタブがもう無い＝下書き復元などでタブが丸ごと入れ替わった。操作員が切り替えた
    // のではないので、最初の欄（車号）へ焦点を置きに行かない。再読込のたびに車号欄へ
    // 焦点が落ちて候補が勝手に開いていたのはこれが起点（大王 2026-09-16）
    const replaced = switched && !tabIds.includes(previousTab.current);
    const changedLayout = previousLayout.current !== isMobile;
    if (!switched && !changedLayout) return;
    previousTab.current = activeTabId;
    previousLayout.current = isMobile;
    const context = contexts.current.get(activeTabId);
    const focusAtChange = document.activeElement;
    const restoreScroll = () => context?.scroll.forEach((value, element) => {
      if (element.isConnected) { element.scrollLeft = value.left; element.scrollTop = value.top; }
    });
    restoreScroll();
    const frame = requestAnimationFrame(() => {
      if (activeRef.current !== activeTabId) return;
      // Touch navigation should not open the software keyboard merely to inspect a slip.
      if (!isMobile && window.innerWidth >= 768 && !document.querySelector('[aria-modal="true"]')) {
        const host = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-order-tab-id]') ?? [])]
          .find(element => element.dataset.orderTabId === activeTabId);
        const old = context?.cursor;
        const visible = (field: EntryField) => !field.disabled && !field.readOnly && field.isConnected && field.getClientRects().length > 0;
        const fields = [...(host?.querySelectorAll<EntryField>('input:not([type="hidden"]):not([type="file"]), textarea') ?? [])];
        const equivalent = old?.name && old.row !== undefined
          ? fields.find(field => field.dataset.entryRow === old.row && field.dataset.entryField === old.name && visible(field)) : undefined;
        const field = old && visible(old.field) ? old.field : equivalent ?? (switched && !replaced ? fields.find(visible) : undefined);
        const focused = document.activeElement;
        // A resize must not reclaim an old editor from a newly chosen control, inside or outside this order.
        if (focused && focused !== document.body && focused !== old?.field
          && (changedLayout || focused !== focusAtChange || host?.contains(focused))) return;
        // Amount/dust onFocus replaces formatted display with its editing draft. Commit that view update before caret restoration.
        // 戻した焦点で候補を開かない（大王 2026-11-22「切回来就自动搜索了」）。開くのは人の操作だけ（utils/quietFocus.ts）
        if (field) flushSync(() => focusQuietly(field, { preventScroll: true }));
        if (field && old && (field === old.field || field === equivalent) && old.start !== null && old.end !== null) {
          field.setSelectionRange(old.start, old.end, old.direction ?? undefined);
          rememberField(field);
        }
      }
      restoreScroll();
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTabId, isMobile, rememberField, tabIds]);

  return { rootRef, prepareSwitch };
}
