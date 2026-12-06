import { create } from 'zustand';
import type { CounterSignedArrival } from '../api/counter';
import { syncArrivalCards, type SignedArrivalCard } from '../utils/ipadTabJump';

/**
 * 「署名が届きました」の札の束（大王 2026-09-26）。判断は `syncArrivalCards` が持つ ——
 * ここは結果を持ち回るだけ。
 */
interface SignedArrivalStoreState {
  cards: SignedArrivalCard[];
  /** 「あとで」で下ろした受付。同じ署名で二度と出さない（頁を読み直すまで） */
  dismissed: Set<string>;
  /** 直近の新着で音が鳴らせなかった（画面にまだ誰も触れていない） */
  soundLocked: boolean;
  /** @returns 新たに足した枚数 */
  sync: (arrivals: CounterSignedArrival[] | null | undefined,
         tabs: readonly { id: string; customerName?: string | null }[]) => number;
  dismiss: (sessionId: string) => void;
  setSoundLocked: (locked: boolean) => void;
}

export const useSignedArrivalStore = create<SignedArrivalStoreState>((set, get) => ({
  cards: [],
  dismissed: new Set(),
  soundLocked: false,
  sync: (arrivals, tabs) => {
    const { cards, dismissed } = get();
    const next = syncArrivalCards({ cards, dismissed, arrivals, tabs });
    const same = next.cards.length === cards.length
      && next.cards.every((c, i) => c.sessionId === cards[i].sessionId);
    if (!same) set({ cards: next.cards });
    return next.added;
  },
  dismiss: (sessionId) => {
    const dismissed = new Set(get().dismissed);
    dismissed.add(sessionId);
    set({ dismissed, cards: get().cards.filter((c) => c.sessionId !== sessionId) });
  },
  setSoundLocked: (soundLocked) => set({ soundLocked }),
}));
