import type { CounterDeviceState, CounterSignedArrival } from '../api/counter';
import type { TranslationKey } from '../i18n';

/**
 * 「開単中に、iPad を使っているあの伝票へ一押しで戻る」の判断（大王 2026-09-26）。
 *
 * <p>大王の要求: 老客が iPad で証件を読ませている間に次の伝票を開いても、
 * いつでも一押しで iPad のタブへ戻りたい。署名が届いたら、どの画面に居ても知らせてほしい ——
 * ただし<b>勝手に跳ばない・焦点を奪わない</b>（打っている数字が狂う）。</p>
 *
 * <p>材料は輪詢 1 本（`GET /counter/device-state`）だけ。タブバーの印・状態条・F8・
 * 断られたときの釦・署名の札は、みな<b>同じ 1 つの答え</b>から作る
 * （判断を JSX に書かない。この頁群には描画テストが薄い）。</p>
 */

/** 状態条が言い分ける iPad 側の段。後端の `step` を 3 つに畳む */
export type IpadStepPhase = 'reading' | 'input' | 'signing';

export function ipadStepPhase(step: string | null | undefined): IpadStepPhase {
  if (step === 'SIGNATURE') return 'signing';
  if (step === 'PROFILE' || step === 'DETAILS') return 'input';
  // IDENTITY と未知の値（PENDING の直後など）は「読み取り中」—— 客が最初にすることだから
  return 'reading';
}

export const IPAD_PHASE_KEY: Record<IpadStepPhase, TranslationKey> = {
  reading: 'ipadJump.phase.reading',
  input: 'ipadJump.phase.input',
  signing: 'ipadJump.phase.signing',
};

/** 「iPad へ渡す」の隣に出す状態条の形 */
export type IpadStatusFace =
  /** 出さない（iPad は空いている・判らない） */
  | { kind: 'NONE' }
  /** 🔵 この PC の別タブが使っている。押せば跳ぶ */
  | { kind: 'OTHER_TAB'; tabKey: string; plateNo: string | null; phase: IpadStepPhase }
  /** 🟢 別タブの客の署名が届いた。押せば跳び、「受け取る」へ焦点を置く */
  | { kind: 'SIGNED'; tabKey: string; plateNo: string | null }
  /** このタブ自身が使っている。跳ぶ先が無い */
  | { kind: 'SELF' }
  /**
   * ⚪ 別の PC（または閉じたタブ）が使っている。<b>釦は出さない</b> ——
   * 押しても何も起きない釦は出口が無いのと同じ（`guard-must-offer-an-exit`）。
   */
  | { kind: 'ELSEWHERE'; plateNo: string | null; operatorName: string | null };

/** 後端の時刻は時間帯を書かない JST（`counterBusyNotice.parseJst` と同じ規律） */
function jstMillis(value: string | null | undefined): number {
  if (!value) return 0;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  const ms = new Date(hasZone ? value : `${value}+09:00`).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/** 手元に在るタブへの署名だけを、新しい順に */
function localArrivals(
  arrivals: CounterSignedArrival[] | null | undefined,
  openTabIds: readonly string[],
): CounterSignedArrival[] {
  return (arrivals ?? [])
    .filter((a) => a.pcTabKey != null && openTabIds.includes(a.pcTabKey))
    .slice()
    .sort((a, b) => jstMillis(b.submittedAt) - jstMillis(a.submittedAt));
}

/**
 * 状態条に何を出すか。
 *
 * <p>🔴 <b>署名が届いた別タブを、接客中より先に出す</b> —— 受け取るまで伝票に署名が
 * 結び付かない（刷ると「ごサイン」欄が空で出る）。接客中のほうは iPad 側で客が進めている。</p>
 *
 * <p>このタブ自身の署名は出さない。このタブには受付条が在り、そこに「受け取る」が出ている。</p>
 */
export function resolveIpadStatus(input: {
  state: CounterDeviceState | null | undefined;
  openTabIds: readonly string[];
  currentTabId: string;
}): IpadStatusFace {
  const { state, openTabIds, currentTabId } = input;
  if (!state) return { kind: 'NONE' };

  const signed = localArrivals(state.arrivals, openTabIds)
    .find((a) => a.pcTabKey !== currentTabId);
  if (signed) {
    return { kind: 'SIGNED', tabKey: signed.pcTabKey as string, plateNo: signed.plateNo ?? null };
  }

  const live = state.live;
  if (!live) return { kind: 'NONE' };
  const tabKey = live.pcTabKey ?? null;
  if (tabKey && tabKey === currentTabId) return { kind: 'SELF' };
  if (tabKey && openTabIds.includes(tabKey)) {
    return { kind: 'OTHER_TAB', tabKey, plateNo: live.plateNo ?? null, phase: ipadStepPhase(live.step) };
  }
  return { kind: 'ELSEWHERE', plateNo: live.plateNo ?? null, operatorName: live.operatorName ?? null };
}

/** F8・「このタブへ」・「受け取りへ」が跳ぶ先 */
export interface IpadJumpTarget {
  tabKey: string;
  /** 🟢 署名済みなら跳んだ後に「受け取る」へ焦点を置く */
  focusCollect: boolean;
  /** 🔵 客が明細を確認した印刷待ちなら、跳んだ後に実行釦へ焦点を置く（方案 B・Enter で印刷） */
  focusPrint?: boolean;
}

/**
 * F8 の行き先。<b>どの画面に居ても同じ答え</b>（開単頁の外では currentTabId を渡さない）。
 *
 * <p>署名が届いたものが在ればそちらが先（新しい順）。このタブ自身の署名でも跳ぶ ——
 * 同じタブに居るなら「受け取る」へ焦点が移るだけで、それが操作員の次の一手だから。
 * 次に接客中の別タブ。跳ぶ先が無ければ null（何もしない）。</p>
 */
export function resolveF8Target(input: {
  state: CounterDeviceState | null | undefined;
  openTabIds: readonly string[];
  currentTabId: string | null;
}): IpadJumpTarget | null {
  const { state, openTabIds, currentTabId } = input;
  if (!state) return null;
  const signed = localArrivals(state.arrivals, openTabIds)[0];
  if (signed) return { tabKey: signed.pcTabKey as string, focusCollect: true };
  const tabKey = state.live?.pcTabKey ?? null;
  if (tabKey && tabKey !== currentTabId && openTabIds.includes(tabKey)) {
    return { tabKey, focusCollect: false };
  }
  return null;
}

/* ══════════════════════════════════════════════════════════════════
   署名到着の札
   ══════════════════════════════════════════════════════════════════ */

/** 画面右上に積む札 1 枚 */
export interface SignedArrivalCard {
  sessionId: string;
  tabKey: string;
  plateNo: string | null;
  /** 手元のタブが持っている客の名前（後端は名前を送らない・裁定 B-5） */
  customerName: string | null;
  submittedAt: string | null;
}

/**
 * 輪詢の答えを札の束へ反映する。
 *
 * <ul>
 *   <li>新しく届いた署名 → 札を 1 枚足す（2 件同時なら 2 枚。1 枚にまとめない）</li>
 *   <li>もう未受取でなくなった（受け取った・取り消した） → 札を下ろす。
 *       押しても行き先が無い札を残さない</li>
 *   <li>「あとで」で下ろした札は、同じ署名では<b>二度と出さない</b></li>
 *   <li>手元に無いタブ（別の PC）の署名は札にしない —— 跳べない札は出口にならない</li>
 * </ul>
 *
 * <p>🔴 <b>勝手には消さない</b>（時間で消える札は、手を伸ばす前に出口が消える）。</p>
 *
 * @returns 新しい札の束と、今回<b>新たに</b>足した枚数（鳴らすかどうかの材料）
 */
export function syncArrivalCards(input: {
  cards: readonly SignedArrivalCard[];
  dismissed: ReadonlySet<string>;
  arrivals: CounterSignedArrival[] | null | undefined;
  tabs: readonly { id: string; customerName?: string | null }[];
}): { cards: SignedArrivalCard[]; added: number } {
  const { cards, dismissed, arrivals, tabs } = input;
  const openTabIds = tabs.map((x) => x.id);
  const pending = localArrivals(arrivals, openTabIds);
  const pendingIds = new Set(pending.map((a) => a.sessionId));

  const kept = cards.filter((c) => pendingIds.has(c.sessionId));
  const known = new Set(kept.map((c) => c.sessionId));
  const fresh: SignedArrivalCard[] = pending
    .filter((a) => !known.has(a.sessionId) && !dismissed.has(a.sessionId))
    .slice()
    .reverse() // 古いほうから積む（新しい札が一番上＝最後）
    .map((a) => {
      const tab = tabs.find((x) => x.id === a.pcTabKey);
      const name = tab?.customerName?.trim();
      return {
        sessionId: a.sessionId,
        tabKey: a.pcTabKey as string,
        plateNo: a.plateNo ?? null,
        customerName: name ? name : null,
        submittedAt: a.submittedAt ?? null,
      };
    });
  return { cards: [...kept, ...fresh], added: fresh.length };
}
