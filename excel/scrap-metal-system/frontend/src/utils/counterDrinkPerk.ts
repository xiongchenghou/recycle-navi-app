import type { CounterPageCue } from './counterPageVoice';
import { parseCounterDisplay } from './counterTablet';

/**
 * 「飲み物のご案内」（大王 2026-10-23 問答卡・10-25 D 草稿 PT5S3ZeR4ecoE2WtxxG9Fn 方案 A で明細頁へ前倒し）。
 *
 * <p>店では 5,000 円以上の買取のお客様に、取引の後でうしろの冷蔵庫の飲み物を勧めている
 * （来た人数ぶん・同行の方の分も）。iPad の明細頁で「確定する」を押した直後に、下の釦の帯をその場で
 * 小さな動画＋一文へ差し替えて案内する（表・合計は動かさない＝裁定 111。PC の「出納帳へ記入」まで出したまま＝裁定 66）。</p>
 *
 * <ul>
 *   <li>出す条件＝<b>買取だけ</b>・<b>束の合計</b>（続き伝票は全部の合計）が 5,000 円以上（ちょうどは出す）。販売は出さない</li>
 *   <li>完了画面はふだんの 8 秒・p18 に戻した（10-23 の 15 秒の飲み物版は 10-25 に退役）</li>
 *   <li>文と声は支払方法で分ける: 現金＝「伝票と代金」・振込／月結／後払い＝「伝票」だけ。読めない便は「伝票」（人数は言わない）</li>
 *   <li>声は 10-25 から明細頁の「確定する」直後に言う（{@code p17_drink_cash}＝現金・{@code p17_drink_slip}＝現金以外・
 *       `counterPageVoice.ts`）。完了頁の声はいつもの p18 に戻した（旧 p18_drink は退役）</li>
 * </ul>
 *
 * <p>種別・合計が読めない便は<b>出さない</b>（推測で出さない）。判断材料は客が「確定する」で確かめた明細。</p>
 */
export const DRINK_PERK_MIN_YEN = 5_000;
/** 完了画面を出しておく長さ（飲み物の便も同じ・10-25） */
export const DONE_FACE_MS = 8_000;

/** 表示用の金額（例 ¥12,345）を円へ。読めなければ null */
function yen(total: string | undefined): number | null {
  if (!total) return null;
  const m = /^¥(-?[\d,]+)$/.exec(total.trim());
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * 客が確認した明細（displayJson）が飲み物のご案内の対象か。
 *
 * @param corporateQuick 客が確認した受付が法人の快速受付か。快速は買取だけが送れる
 *   （`SlipForm.openCorporateQuick` が販売を弾く）が、表示 JSON は mode・summary を持たないので
 *   受付の印（`receptionMode`）で買取とみなす（A 査読 #1068 ①）
 */
export function counterDrinkPerk(displayJson: string | null | undefined, corporateQuick = false): boolean {
  const d = parseCounterDisplay(displayJson);
  if (d.mode === 'SALE') return false;
  if (d.summary?.slipType !== 'PURCHASE' && !corporateQuick) return false;
  const total = yen(d.total);
  return total != null && total >= DRINK_PERK_MIN_YEN;
}

/** 客が確認した明細の合計（円・束の合計）。読めなければ null */
export function counterDrinkTotalYen(displayJson: string | null | undefined): number | null {
  return yen(parseCounterDisplay(displayJson).total);
}

/** 係員が持って来る物: 現金＝伝票と代金・それ以外＝伝票だけ */
export type CounterDrinkPay = 'CASH' | 'SLIP';

/**
 * 支払方法 → 文の分かれ目。PC が送った支払方法（{@code paymentMethod}）を先に見て、無ければ
 * 印紙代の行（現金の買取 5 万円以上だけに来る＝{@code counterStampLine}）があれば現金。
 * どちらも無い便（法人の快速は後端が鍵を落とす・旧い PC）は「伝票」だけを言う —— 代金を約束して持って来ないより安全。
 */
export function counterDrinkPay(displayJson: string | null | undefined): CounterDrinkPay {
  const d = parseCounterDisplay(displayJson);
  if (d.paymentMethod) return d.paymentMethod === 'CASH' ? 'CASH' : 'SLIP';
  // 鍵はあるが知らない値（parseCounterDisplay が落とす）は印紙の行で推さず「伝票」—— 代金を約束しない
  if (hasPaymentMethodKey(displayJson)) return 'SLIP';
  return d.stampDuty ? 'CASH' : 'SLIP';
}

function hasPaymentMethodKey(displayJson: string | null | undefined): boolean {
  if (!displayJson) return false;
  try {
    const raw: unknown = JSON.parse(displayJson);
    return typeof raw === 'object' && raw !== null && 'paymentMethod' in raw;
  } catch {
    return false;
  }
}

export type CounterDrinkCue = Extract<CounterPageCue, 'p17_drink_cash' | 'p17_drink_slip'>;

export interface CounterDrinkNotice {
  pay: CounterDrinkPay;
  /** 「確定する」の直後に 1 回だけ言う声（`counterPageVoice.ts`） */
  cue: CounterDrinkCue;
  /** 帯の一文（声と同じ言葉） */
  textKey: 'counterTablet.details.drinkCash' | 'counterTablet.details.drinkSlip';
}

export type CounterThanksCue = Extract<CounterPageCue, 'p17_thanks_cash' | 'p17_thanks_slip'>;

/**
 * 頁の声の入力のうち「確定する」直後のお礼の分（大王 2026-10-26）。CounterTabletPage はこれを
 * そのまま pageCueInput へ広げる —— 判断を JSX 側に書かないため（買取は PC 待ち・販売は署名まで確定した後）。
 */
export function counterConfirmThanksInput(i: {
  displayJson: string | null | undefined;
  sale: boolean;
  saleConfirmed: boolean;
  awaitingPc: boolean;
  /** 5 万以上の特典が下の帯を持っている（盆を取っている最中も含む）。その間は特典の声を待ち、お礼を言わない */
  perkHoldsBand?: boolean;
}): { thanksCue: CounterThanksCue | null; saleConfirmed: boolean } {
  const due = i.sale ? i.saleConfirmed : i.awaitingPc && !i.perkHoldsBand;
  return {
    thanksCue: due ? counterThanksCue(i.displayJson, i.sale) : null,
    saleConfirmed: i.sale && i.saleConfirmed,
  };
}

/**
 * 飲み物の便でない客が「確定する」を押し終えた直後のお礼（大王 2026-10-26 問答卡「先关掉，再补一句」）。
 * 完了頁の p18 は PC の記入（販売は印刷完了）を待って出るので、客が帰った後に鳴っていた。
 * 飲み物の便（{@link counterDrinkNotice} が null でない）は呼び手が先に言うので、ここは重ねる判断を持たない。
 * 販売は客が払う側なので「お金」を言わない。買取は {@link counterDrinkPay} と同じ分け方（読めなければ伝票だけ）。
 */
export function counterThanksCue(displayJson: string | null | undefined, sale: boolean): CounterThanksCue {
  const d = parseCounterDisplay(displayJson);
  // 販売は受付の印（画面が販売の流れを出している）・表示 JSON のどちらで分かっても「伝票」だけ
  if (sale || d.mode === 'SALE' || d.summary?.slipType === 'SALE') return 'p17_thanks_slip';
  return counterDrinkPay(displayJson) === 'CASH' ? 'p17_thanks_cash' : 'p17_thanks_slip';
}

/** 確定した明細が飲み物の便なら、帯の文と声を返す。対象外は null（明細頁はいつもどおり） */
export function counterDrinkNotice(displayJson: string | null | undefined, corporateQuick = false): CounterDrinkNotice | null {
  if (!counterDrinkPerk(displayJson, corporateQuick)) return null;
  const pay = counterDrinkPay(displayJson);
  return pay === 'CASH'
    ? { pay, cue: 'p17_drink_cash', textKey: 'counterTablet.details.drinkCash' }
    : { pay, cue: 'p17_drink_slip', textKey: 'counterTablet.details.drinkSlip' };
}
