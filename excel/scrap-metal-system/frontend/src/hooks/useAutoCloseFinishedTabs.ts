import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { SlipTabState } from '../types';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { isAutoClosableTab, tabsDueForAutoClose, trackFinishedAt } from '../utils/finishedTabs';
import type { TranslateParams, TranslationKey } from '../i18n';

/** 期限を見に行く間隔。5 分の期限に対して十分細かく、描画には効かない */
const CHECK_INTERVAL_MS = 15_000;
/** 閉じる前に「残す」を押せる間 */
export const AUTO_CLOSE_GRACE_MS = 10_000;

/**
 * 済んだ伝票のタブを、済んでから一定時間後に自動で閉じる（Q-20260927-05）。
 *
 * <p>閉じる<b>前に</b>トーストで知らせ、「残す」を押せばそのタブはこの頁の間もう閉じない。
 * 今見ているタブは閉じない（{@link tabsDueForAutoClose}）。閉じる瞬間にもう一度、
 * まだ在って・まだ済んでいて・今見ていないかを確かめる（知らせてから 10 秒の間に編集へ戻した等）。</p>
 */
export function useAutoCloseFinishedTabs(
  tabs: readonly SlipTabState[],
  enabled: boolean,
  closeTab: (tabId: string) => void,
  t: (key: TranslationKey, params?: TranslateParams) => string,
): void {
  const finishedAt = useRef(new Map<string, number>());
  const kept = useRef(new Set<string>());
  const pending = useRef(false);
  const closeRef = useRef(closeTab);
  closeRef.current = closeTab;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    finishedAt.current = trackFinishedAt(tabs, finishedAt.current, Date.now());
  }, [tabs]);

  useEffect(() => {
    if (!enabled) return;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      if (pending.current) return;
      const due = tabsDueForAutoClose(finishedAt.current, Date.now(),
        useSlipTabStore.getState().activeTabId, kept.current);
      if (due.length === 0) return;
      pending.current = true;
      let keep = false;
      toast(tRef.current('ui.tab.autoClosePending', { count: String(due.length) }), {
        duration: AUTO_CLOSE_GRACE_MS,
        action: {
          label: tRef.current('ui.tab.autoCloseKeep'),
          onClick: () => { keep = true; due.forEach(id => kept.current.add(id)); },
        },
      });
      graceTimer = setTimeout(() => {
        pending.current = false;
        if (keep) return;
        const state = useSlipTabStore.getState();
        for (const id of due) {
          const tab = state.tabs.find(x => x.id === id);
          if (!tab || !isAutoClosableTab(tab) || id === useSlipTabStore.getState().activeTabId) continue;
          closeRef.current(id);
        }
      }, AUTO_CLOSE_GRACE_MS);
    }, CHECK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      if (graceTimer) clearTimeout(graceTimer);
      pending.current = false;
    };
  }, [enabled]);
}
