import { create } from 'zustand';
import { slipDraftApi } from '../api/slipDrafts';
import type { SlipDraft } from '../types';
import { keepIfSame } from '../utils/sameContent';

/**
 * 全員の「⏸ 第 N 回待ち」（V179・大王 2026-10-24「全员可见」）。
 *
 * <p>開単頁の「⏸ 待合算 N」・車号の知らせ・別の PC へ移ったタブの検知が同じ一覧を読む。
 * 取り直しは開単頁が 30 秒ごと＋画面に戻ったとき＋待ち・続けて入れる・取りやめの直後。
 * 取れなかったときは前の一覧を残す（知らせが一瞬消えて点滅しない）。</p>
 */
interface PendingWeighState {
  rows: SlipDraft[];
  loaded: boolean;
  refresh: () => Promise<void>;
}

let inflight: Promise<void> | null = null;

export const usePendingWeighStore = create<PendingWeighState>((set, get) => ({
  rows: [],
  loaded: false,
  refresh: () => {
    if (inflight) return inflight;
    inflight = slipDraftApi.pending()
      .then(res => {
        // 中身が同じなら書かない（30 秒ごとに新しい配列を入れると、開単頁全体が静置でも描き直される）
        const rows = keepIfSame(get().rows, Array.isArray(res.data) ? res.data : []);
        if (rows !== get().rows || !get().loaded) set({ rows, loaded: true });
      })
      .catch(() => { /* 前の一覧を残す */ })
      .finally(() => { inflight = null; });
    return inflight;
  },
}));
