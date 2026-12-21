/**
 * 「先に用意できる現金」の合図（大王 2026-12-21「全按推荐做」第 3 批）。
 *
 * <p>客が署名の頁に入った時点で、PC の「お渡しする現金」の格の見出しだけを替える。署名から確認までは
 * 来たことのある客で約 13 秒・初めての客で約 20 秒（実測の中央値）なので、その間に現金を数え始められる。
 * 押す物は無く、保存も印刷も明細の送信も止めない。格は常に在るので、画面は 1px も動かない（裁定 111）。</p>
 *
 * <h2>🔴 額は計算しない・内訳も出さない</h2>
 * <p>額は合計欄と同じ `handOverBox` の数をそのまま使う。紙幣の枚数の見積もりは出さない（裁定 222）。</p>
 *
 * <h2>「金額が変わりました」は、客へ送った後に変わったときだけ</h2>
 * <p>送る前は操作員がまだ明細を打っている最中で、行を足すたびに出すと合図ではなく騒音になる。
 * 送った後に重量や品名を直した伝票は約 14%（実測）。そのときは数え直しが要るので、印刷するまで出したままにする。</p>
 */
import type { CounterSession } from '../api/counter';
import type { TranslationKey } from '../i18n';
import type { HandOverBox } from './slipCashAdjustments';
import { isSubmittableItem } from './slipTabState';
import type { SlipFormItem } from '../types';

export type CashPrep = 'ready' | 'changed';

/** 客へ送った後、最初に合図を出したときの額（受付ごと） */
export interface CashPrepBase { sessionId: string; amount: number }

export interface CashPrepInput {
  live: Pick<CounterSession, 'id' | 'mode' | 'status' | 'step' | 'signedAt' | 'details'> | null | undefined;
  /** この札が受け持つ受付。別の客の受付から借りた合図を出さない */
  sessionId: string | null | undefined;
  /** 別の客の伝票から残った受付（管理だけ） */
  managementOnly: boolean;
  /** 印刷済・記入済・作廃（格はもう「お渡しする現金」の本来の見出しに戻る） */
  slipLocked: boolean;
  /** 明細がまだ揃っていない（空・入力中）。途中の額を「用意できる」と言わない */
  slipIncomplete: boolean;
  isSale: boolean;
  box: HandOverBox;
}

/** 打ちかけの行が残っているか（品名か重量だけ・単価がまだ、など）。空の行は数えない */
export function hasUnfinishedRow(items: SlipFormItem[]): boolean {
  return items.some(it => !!(it.productName || it.grossWeight || it.unitPrice) && !isSubmittableItem(it));
}

/** 合図を出してよい額。出さないときは null */
export function cashPrepAmount(i: CashPrepInput): number | null {
  const s = i.live;
  if (!s || s.id !== i.sessionId || i.managementOnly || s.mode === 'SALE' || i.isSale) return null;
  if (i.slipLocked || i.slipIncomplete) return null;
  if (s.status !== 'IN_PROGRESS' && s.status !== 'COMPLETED') return null;
  if (!s.signedAt && s.step !== 'SIGNATURE') return null;
  return i.box.kind === 'give' && i.box.amount > 0 ? i.box.amount : null;
}

/** 比べる元の額を決める。客へ送るまでは決めず、受付が替わったら決め直す */
export function nextCashPrepBase(base: CashPrepBase | null, i: CashPrepInput): CashPrepBase | null {
  if (base && base.sessionId !== i.sessionId) base = null;
  if (base) return base;
  const amount = cashPrepAmount(i);
  return amount != null && i.sessionId && i.live?.details?.rev ? { sessionId: i.sessionId, amount } : null;
}

export function cashPrep(i: CashPrepInput, base: CashPrepBase | null): CashPrep | null {
  const amount = cashPrepAmount(i);
  if (amount == null) return null;
  return base && base.sessionId === i.sessionId && base.amount !== amount ? 'changed' : 'ready';
}

/** 見出し。続き伝票の束で数えているときは、束の額だと分かる字にする */
export function cashPrepLabelKey(prep: CashPrep, bundle: boolean): TranslationKey {
  if (prep === 'changed') return 'slip.totalBreakdown.prepChangedLabel';
  return bundle ? 'slip.totalBreakdown.prepBundleLabel' : 'slip.totalBreakdown.prepLabel';
}
