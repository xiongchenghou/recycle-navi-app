import type { CounterIdExitRequest } from '../api/counter';
import type { TranslationKey } from '../i18n/types';
import type { CounterIdExitRoute } from './counterIdExit';

/**
 * 「証明書がないお客様です」の札（大王 2026-10-17 草稿 v2・問答卡「照草稿做」）。
 *
 * <p>客は OCR で<b>知らせるだけ</b>（09-18「操作員が主導」）。道を選ぶのは PC の操作員で、
 * その道は今までの 2 本（客が書く／代わりに打つ）と旧写しの採用だけ —— 新しい道は作らない。
 * 「PC で読む」は草稿 v2 で外した（PC には読み取り機を置かない）。</p>
 *
 * <p>判断はここだけ。札の部品は並べて押させるだけ。</p>
 */

/** 札の 1 行が押されたら何をするか */
export type NoIdCueAction = 'STORED_COPY' | 'CUSTOMER_INPUT' | 'OPERATOR_INPUT' | 'RETRY';

/** 画面右上に積む札 1 枚 */
export interface NoIdCueCard {
  sessionId: string;
  tabKey: string;
  plateNo: string | null;
  /** 手元のタブが持っている客の名前（後端は名前を送らない・裁定 B-5） */
  customerName: string | null;
  requestedAt: string | null;
  recommended: NoIdCueAction | null;
  storedCopy: boolean;
}

export interface NoIdCueChoice {
  action: NoIdCueAction;
  recommended: boolean;
  labelKey: TranslationKey;
  descKey: TranslationKey;
  testId: string;
}

const RECOMMENDABLE: readonly NoIdCueAction[] = ['STORED_COPY', 'CUSTOMER_INPUT', 'OPERATOR_INPUT'];

function recommendedOf(value: string | null | undefined): NoIdCueAction | null {
  return RECOMMENDABLE.find((a) => a === value) ?? null;
}

/**
 * 輪詢の答えに札を合わせる。
 *
 * <ul>
 *   <li>手元に開いているタブの受付だけ（別の PC が起こした受付は出さない）</li>
 *   <li>後端が出さなくなった受付（道を選んだ・読めた・署名した・期限切れ）は下ろす —— 押しても効かない札を残さない</li>
 *   <li>「あとで」で下ろしたものは同じ知らせで二度と出さない（頁を読み直すまで）</li>
 *   <li>🔴 時間では消さない</li>
 * </ul>
 */
export function syncNoIdCueCards(input: {
  cards: readonly NoIdCueCard[];
  dismissed: ReadonlySet<string>;
  requests: CounterIdExitRequest[] | null | undefined;
  tabs: readonly { id: string; customerName?: string | null }[];
}): { cards: NoIdCueCard[]; added: number } {
  const { cards, dismissed, requests, tabs } = input;
  const openTabIds = new Set(tabs.map((x) => x.id));
  const pending = (requests ?? []).filter((r) => r.pcTabKey != null && openTabIds.has(r.pcTabKey));
  const byId = new Map(pending.map((r) => [r.sessionId, r]));

  // 残す札も、おすすめと旧写しの有無は最新の答えに合わせる（客を選び直せば変わる）
  const kept = cards.filter((c) => byId.has(c.sessionId)).map((c) => {
    const r = byId.get(c.sessionId)!;
    const recommended = recommendedOf(r.recommended);
    const storedCopy = r.storedCopy === true;
    return c.recommended === recommended && c.storedCopy === storedCopy ? c : { ...c, recommended, storedCopy };
  });
  const known = new Set(kept.map((c) => c.sessionId));
  const fresh: NoIdCueCard[] = pending
    .filter((r) => !known.has(r.sessionId) && !dismissed.has(r.sessionId))
    .map((r) => {
      const name = tabs.find((x) => x.id === r.pcTabKey)?.customerName?.trim();
      return {
        sessionId: r.sessionId,
        tabKey: r.pcTabKey as string,
        plateNo: r.plateNo ?? null,
        customerName: name ? name : null,
        requestedAt: r.requestedAt ?? null,
        recommended: recommendedOf(r.recommended),
        storedCopy: r.storedCopy === true,
      };
    });
  return { cards: [...kept, ...fresh], added: fresh.length };
}

/**
 * 札に並べる道。並びは草稿 v2 のまま（写し → 客が書く → 代わりに打つ → 読み直す）。
 * 「前回の写しを使う」は旧写しが使える客にだけ出す。おすすめは<b>印を付けるだけ</b> —— どれでも押せる。
 */
export function noIdCueChoices(card: Pick<NoIdCueCard, 'recommended' | 'storedCopy'>): NoIdCueChoice[] {
  const all: Omit<NoIdCueChoice, 'recommended'>[] = [
    { action: 'STORED_COPY', labelKey: 'noIdCue.storedCopy', descKey: 'noIdCue.storedCopyHint', testId: 'no-id-cue-stored-copy' },
    { action: 'CUSTOMER_INPUT', labelKey: 'noIdCue.customerInput', descKey: 'noIdCue.customerInputHint', testId: 'no-id-cue-customer' },
    { action: 'OPERATOR_INPUT', labelKey: 'noIdCue.operatorInput', descKey: 'noIdCue.operatorInputHint', testId: 'no-id-cue-operator' },
    { action: 'RETRY', labelKey: 'noIdCue.retry', descKey: 'noIdCue.retryHint', testId: 'no-id-cue-retry' },
  ];
  return all
    .filter((c) => c.action !== 'STORED_COPY' || card.storedCopy)
    // 写しが出ていないのに写しを勧めない（後端と前端の答えがずれた瞬間の保険）
    .map((c) => ({ ...c, recommended: c.action === card.recommended && (c.action !== 'STORED_COPY' || card.storedCopy) }));
}

/**
 * F8 で跳ぶ先（署名の受け取りの次・印刷待ちの前）。<b>いま居るタブの札は飛ばす</b> ——
 * もうその受付に居るので、F8 は次の用事（印刷待ち等）へ回す。
 */
export function noIdF8Target(input: {
  cards: readonly NoIdCueCard[];
  openTabIds: readonly string[];
  currentTabId: string | null;
}): string | null {
  const { cards, openTabIds, currentTabId } = input;
  return cards.find((c) => c.tabKey !== currentTabId && openTabIds.includes(c.tabKey))?.tabKey ?? null;
}

/** 札で選んだ道を、その受付の受付条が受け取ったとき何をするか */
export interface NoIdCueEffect {
  /** 受付の道を決めて OCR へ伝える（今までの「拿不出证件」の窓と同じ 1 本） */
  route: CounterIdExitRoute | null;
  /** 「代わりに打つ」の入力窓を開く */
  openOperatorInput: boolean;
  /** 旧写しの帯を出し直す（使えれば自動採用・目視照合なら操作員が顔を見て押す） */
  storedCopy: boolean;
}

export function noIdCueEffect(action: NoIdCueAction): NoIdCueEffect {
  switch (action) {
    case 'CUSTOMER_INPUT': return { route: 'CUSTOMER_INPUT', openOperatorInput: false, storedCopy: false };
    case 'OPERATOR_INPUT': return { route: 'OPERATOR_INPUT', openOperatorInput: true, storedCopy: false };
    case 'STORED_COPY': return { route: null, openOperatorInput: false, storedCopy: true };
    // 読み直す: 何も変えない（OCR は読み取り画面のまま。札を下ろすだけ）
    default: return { route: null, openOperatorInput: false, storedCopy: false };
  }
}

/** 札から受付条へ渡す頼みが古すぎないか（跳んだ先の受付条がもう居ないときに残り続けない） */
export const NO_ID_CUE_PENDING_TTL_MS = 30_000;

export function noIdCuePendingFresh(at: number, now: number): boolean {
  return now - at >= 0 && now - at <= NO_ID_CUE_PENDING_TTL_MS;
}
