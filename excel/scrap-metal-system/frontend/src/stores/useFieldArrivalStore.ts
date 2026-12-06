import { create } from 'zustand';
import type { FieldPlateNoticeKind } from '../utils/fieldPlateNotice';

/** 外場から届いた来場の札（大王 2026-10-12: 内場の操作を奪わず、友好的に知らせるだけ） */
export interface FieldArrivalCard {
  workId: string;
  tabId: string;
  plateNo: string;
}

/**
 * 外場で消された来場の青い一行（D 草稿 v5 ③）。PC が手を入れていないタブは黙って閉じ、ここに残す。× で消える。
 * by＝消した端末・人の名（分からなければ null）
 */
export interface FieldDeletedNotice {
  workId: string;
  plateNo: string;
  at: number;
  by: string | null;
  /** 数秒で自然に消す（戻したまま閉じた札を外場が消した・大王 10-24）。無ければ × まで残る */
  autoDismissMs?: number;
  /** PC から回した来場を外場が外した: 伝票は PC に残る（橙の札・OK で閉じる・D 草稿 7ZMZzo P6） */
  kept?: boolean;
}

/** 外場が車番を直した橙の一行（大王 11-01 ①）。押せば消える。同じ来場は新しい 1 本だけ */
export interface FieldPlateNotice {
  workId: string;
  from: string;
  to: string;
  kind: FieldPlateNoticeKind;
}

interface FieldArrivalStoreState {
  cards: FieldArrivalCard[];
  plateNotices: FieldPlateNotice[];
  addPlateNotice: (notice: FieldPlateNotice) => void;
  dismissPlateNotice: (workId: string) => void;
  deleted: FieldDeletedNotice[];
  addDeleted: (notice: FieldDeletedNotice) => void;
  dismissDeleted: (workId: string) => void;
  add: (card: FieldArrivalCard) => void;
  /** 「あとで」・開いた・タブが閉じられた。同じ来場の札は 1 枚だけ */
  dismiss: (workId: string) => void;
}

export const useFieldArrivalStore = create<FieldArrivalStoreState>((set, get) => ({
  cards: [],
  deleted: [],
  plateNotices: [],
  addPlateNotice: (notice) => set({ plateNotices: [...get().plateNotices.filter((n) => n.workId !== notice.workId), notice] }),
  dismissPlateNotice: (workId) => set({ plateNotices: get().plateNotices.filter((n) => n.workId !== workId) }),
  addDeleted: (notice) => {
    if (get().deleted.some((d) => d.workId === notice.workId)) return;
    set({ deleted: [...get().deleted, notice], cards: get().cards.filter((c) => c.workId !== notice.workId) });
    if (notice.autoDismissMs) setTimeout(() => get().dismissDeleted(notice.workId), notice.autoDismissMs);
  },
  dismissDeleted: (workId) => set({ deleted: get().deleted.filter((d) => d.workId !== workId) }),
  add: (card) => {
    if (get().cards.some((c) => c.workId === card.workId)) return;
    set({ cards: [...get().cards, card] });
  },
  dismiss: (workId) => set({ cards: get().cards.filter((c) => c.workId !== workId) }),
}));
