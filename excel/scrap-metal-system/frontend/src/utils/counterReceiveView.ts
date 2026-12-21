import type { TranslationKey } from '../i18n/types';
import type { CounterDrinkPay } from './counterDrinkPerk';
import type { CounterReceipt } from './counterReceipt';

/**
 * 「確定する」を押した後の「お受け取り」画面（大王 2026-12-21 問答卡「全按推荐做」・草稿 PdJywwsAKPCoebN57Umim6 の 1）。
 * 裁定 264（緑の帯）と 232（明細の表を常に出す）を改める。表は消さず「明細を見る」で開ける。
 *
 * <p>🔴 判断はここだけ（JSX に書かない）。画面が言うのは<b>系統が知っている事実だけ</b>:
 * 確定した／PC が伝票の印刷を出した（{@code autoCloseSeconds} が届く）の 2 つ。「印刷しています」「お金を用意しています」は
 * 系統には分からないので言わない（刷れていないのに刷っていると言わない）。</p>
 */
export type CounterReceiveStepState = 'done' | 'now' | 'todo';
export type CounterReceiveSide = 'drink' | 'price' | 'review' | null;

export interface CounterReceiveView {
  labelKey: TranslationKey;
  /** 大きい字。現金は差し引き後の<b>実際に渡す額</b>、それ以外は伝票の合計（どちらも PC の字のまま） */
  amount: string;
  /** お客様から頂く便（ゴミ代が買取額を超えた） */
  collect: boolean;
  steps: { key: 'check' | 'print' | 'hand'; labelKey: TranslationKey; state: CounterReceiveStepState }[];
  message: { key: TranslationKey; params?: { n: number } }[];
  /** 右の席。一度に 1 つだけ。null は右の席ごと出さず真ん中へ寄せる */
  side: CounterReceiveSide;
  /** 下の行の右端。どちらも無ければ空の席 */
  foot: 'nextFaster' | 'drink' | null;
}

export interface CounterReceiveInput {
  /** 客が「確定する」を押し、PC を待っている（拆単の「係員を待つ」は含めない） */
  confirmed: boolean;
  slipType?: string | null;
  total?: string;
  receipt: CounterReceipt;
  /** お礼の声と同じ出どころ（{@code counterDrinkPay}）。声と画面で口径を分けない */
  pay: CounterDrinkPay;
  /** null は PC がまだ印刷を出していない */
  autoCloseSeconds: number | null | undefined;
  /** 旧版の特典・明細待ちの機台へ戻る便は、今までの帯のまま */
  bandTaken: boolean;
  drink: boolean;
  /** 正中の大枠が流れている間は右の席に止め絵を置く（大枠がそこへ縮む） */
  drinkBigBox: boolean;
  priceCard: boolean;
  review: boolean;
  /** 初めての客か。分からない（null）便は言わない */
  firstVisit: boolean | null;
}

export function counterReceiveView(i: CounterReceiveInput): CounterReceiveView | null {
  if (!i.confirmed || i.bandTaken || i.slipType === 'SALE' || !i.total) return null;
  const collect = i.receipt.pay?.key === 'collect';
  const cash = i.receipt.pay?.key === 'cash' && i.pay === 'CASH';
  const printed = i.autoCloseSeconds != null;
  const side: CounterReceiveSide = i.drink && i.drinkBigBox ? 'drink'
    : i.priceCard ? 'price'
      : i.drink ? 'drink'
        : i.review ? 'review' : null;
  return {
    labelKey: collect ? 'counterTablet.details.receipt.collect' : cash ? 'counterTablet.receive.labelCash' : 'counterTablet.receive.labelOther',
    amount: i.receipt.pay?.amount ?? i.total,
    collect,
    steps: [
      { key: 'check', labelKey: 'counterTablet.receive.stepCheck', state: 'done' },
      { key: 'print', labelKey: 'counterTablet.receive.stepPrint', state: printed ? 'done' : 'now' },
      { key: 'hand', labelKey: cash ? 'counterTablet.receive.stepHand' : 'counterTablet.receive.stepHandSlip', state: printed ? 'now' : 'todo' },
    ],
    message: printed
      ? [
        { key: cash ? 'counterTablet.receive.bringCash' : 'counterTablet.receive.bringSlip' },
        { key: 'counterTablet.details.closesIn', params: { n: i.autoCloseSeconds! } },
      ]
      : [{ key: 'counterTablet.receive.preparing' }, { key: 'counterTablet.receive.waitHere' }],
    side,
    foot: i.drink && side === 'price' ? 'drink' : i.firstVisit === true ? 'nextFaster' : null,
  };
}

/** 半角 1 字の幅（字の大きさに対する比）。数字と ¥ は等幅・区切りは半分 */
const AMOUNT_EM = (text: string) => [...text].reduce((w, c) => w + (/[,.\s]/.test(c) ? 0.32 : 0.64), 0);

/** 金額の字の大きさ。席に入る一番大きい字（上限 88・下限 40）—— 8 桁でも折れない・はみ出さない */
export function counterReceiveAmountPx(amount: string, seatW: number): number {
  const fit = Math.floor(seatW / Math.max(1, AMOUNT_EM(amount)));
  return Math.max(40, Math.min(88, fit));
}

/** 左右の席の幅。縦長の画面は上下に積む（右の席も全幅） */
export function counterReceiveSeats(colW: number, narrow: boolean, hasSide: boolean): { stacked: boolean; leftW: number; gap: number } {
  const inner = Math.max(280, Math.min(colW, 1024) - 48);
  const gap = Math.round(Math.max(16, Math.min(28, colW * 0.024)));
  if (!hasSide || narrow) return { stacked: narrow, leftW: inner, gap };
  return { stacked: false, leftW: Math.floor((inner - gap) * (1.35 / 2.35)), gap };
}
