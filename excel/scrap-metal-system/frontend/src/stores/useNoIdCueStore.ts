import { create } from 'zustand';
import type { CounterIdExitRequest } from '../api/counter';
import { noIdCuePendingFresh, syncNoIdCueCards, type NoIdCueAction, type NoIdCueCard } from '../utils/counterNoIdCue';

/**
 * 「証明書がないお客様です」の札の束と、札で選んだ道の受け渡し（大王 2026-10-17 草稿 v2）。
 * 判断は `utils/counterNoIdCue.ts` が持つ —— ここは結果を持ち回るだけ。
 *
 * <p>札は Layout に居て、道を実際に送るのはその伝票タブの受付条。だから札は「頼み」を
 * ここへ置いて跳ぶだけで、受付条が自分の受付の頼みを 1 回だけ受け取る。</p>
 */
interface NoIdCueStoreState {
  cards: NoIdCueCard[];
  /** 「あとで」で下ろした受付。同じ知らせで二度と出さない（頁を読み直すまで） */
  dismissed: Set<string>;
  /** 直近の新着で音が鳴らせなかった（画面にまだ誰も触れていない） */
  soundLocked: boolean;
  /** 札で選ばれ、受付条がまだ受け取っていない道 */
  pending: { sessionId: string; action: NoIdCueAction; at: number } | null;
  /** @returns 新たに足した枚数 */
  sync: (requests: CounterIdExitRequest[] | null | undefined,
         tabs: readonly { id: string; customerName?: string | null }[]) => number;
  dismiss: (sessionId: string) => void;
  setSoundLocked: (locked: boolean) => void;
  /** 札で道を選んだ。札は下ろし、頼みを置く */
  choose: (sessionId: string, action: NoIdCueAction) => void;
  /** 受付条が自分の受付の頼みを受け取る（1 回だけ。古い頼みは捨てる） */
  take: (sessionId: string) => NoIdCueAction | null;
}

export const useNoIdCueStore = create<NoIdCueStoreState>((set, get) => ({
  cards: [],
  dismissed: new Set(),
  soundLocked: false,
  pending: null,
  sync: (requests, tabs) => {
    const { cards, dismissed } = get();
    const next = syncNoIdCueCards({ cards, dismissed, requests, tabs });
    const same = next.cards.length === cards.length && next.cards.every((c, i) => c === cards[i]);
    if (!same) set({ cards: next.cards });
    return next.added;
  },
  dismiss: (sessionId) => {
    const dismissed = new Set(get().dismissed);
    dismissed.add(sessionId);
    set({ dismissed, cards: get().cards.filter((c) => c.sessionId !== sessionId) });
  },
  setSoundLocked: (soundLocked) => set({ soundLocked }),
  choose: (sessionId, action) => {
    get().dismiss(sessionId);
    set({ pending: action === 'RETRY' ? null : { sessionId, action, at: Date.now() } });
  },
  take: (sessionId) => {
    const pending = get().pending;
    if (!pending || pending.sessionId !== sessionId) return null;
    set({ pending: null });
    return noIdCuePendingFresh(pending.at, Date.now()) ? pending.action : null;
  },
}));
