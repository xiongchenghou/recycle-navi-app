import { formatPayLaterDate } from './payLater';
import type { TranslateParams, TranslationKey } from '../i18n';
import { fiveYenRoundingCut } from './calculation';
import { canPrintSlip, isSaleSlipType } from './slipActionOptions';
/**
 * 伝票フォームの「注記行」に何を出すか。
 *
 * <p>高さの決まった常駐行（`--slip-note-h`）に、その伝票について<b>いま言うべき 1 件</b>だけを出す。
 * 行の出現・消滅で上のボタンや備考が上下しないように、中身が空でも行は残る。</p>
 *
 * <p><b>なぜ純関数にしたか</b>: この判定は JSX の中に直書きされていて、
 * <b>伝票がロックされているかを一度も見ていなかった</b>。結果、
 * <b>作廃した伝票を開くと「印紙代 ¥200 を徴収してください」と赤太字で指示していた</b>
 * （2026-08-08、打印窓の査読で発覚。書いたのは当方）。
 * 取り消した取引に対する集金の指示なので、現場が従うと実害が出る。</p>
 *
 * <p>同じ盲目が二度と埋もれないよう、判断をここへ出してテストで固定する。</p>
 */

/**
 * 収入印紙（印紙税）が要る金額かどうか。
 *
 * <p><b>境目は「5万円以上」。</b> 印紙税法 別表第一 第17号の非課税は
 * 「受取金額が5万円<b>未満</b>」なので、<b>ちょうど5万円は課税</b>される。
 * 2026-08-16 まで画面も紙も {@code > 50000} で、ちょうど5万円の伝票を
 * 取りこぼしていた（＝印紙を貼り忘れる側の誤り）。</p>
 *
 * <p><b>後端 {@code util/StampDutyRule.java} と同じ境目。</b> 画面の警告と
 * 紙の印字がずれると現場が判断できなくなるので、閾値を動かすときは必ず両方。</p>
 */
export const STAMP_DUTY_TAXABLE_FROM = 50000;

export function requiresRevenueStamp(totalAmount: number | null | undefined): boolean {
  return typeof totalAmount === 'number' && totalAmount >= STAMP_DUTY_TAXABLE_FROM;
}

/**
 * 「印刷は成功しましたか？」の確認に印紙代の案内を添えるか（Q-20260926-13・大王 09-26）。
 *
 * <p>「印刷成功」を押すと、そのまま出納帳への記入（＝支払）へ進む。注記行の赤字は
 * 伝票を打っている間は目に入るが、支払の直前には視線が紙と現金へ移っていて読まれない ——
 * だから<b>支払へ進む関門そのもの</b>にもう一度出す。注記行の案内は消さない（両方で言う）。</p>
 *
 * <p>規則は注記行（`resolveSlipNote`）と同じ 3 つ。ここに別の閾値を書かない:</p>
 * <ul>
 *   <li>境目は `requiresRevenueStamp`（5万円<b>以上</b>・後端 `StampDutyRule` と同じ）</li>
 *   <li>現金払いだけ —— 振込・月結・後日払いには出さない（大王 10-31・{@link isCashPayment}）</li>
 *   <li>販売には出さない —— その場で受取書が無い（2026-08-17 大王裁定）</li>
 *   <li>作廃には出さない —— 取り消した取引への集金指示は実害（2026-08-08）。判定は `canPrintSlip`</li>
 * </ul>
 * <p>印刷済・記帳済の刷り直しでも出すのは注記行と同じ理由（印刷しただけの伝票は未徴収のことがある）。</p>
 */
export function shouldRemindRevenueStamp(slip: {
  totalAmount?: number | null;
  slipType?: string | null;
  slipStatus?: string | null;
  paymentMethod?: string | null;
}): boolean {
  return canPrintSlip(slip.slipStatus)
    && !isSaleSlipType(slip.slipType)
    && isCashPayment(slip.paymentMethod)
    && requiresRevenueStamp(slip.totalAmount);
}

/**
 * 印紙代を案内する支払方法か —— 現金だけ（未指定は現金扱い・POST /slips の既定と同じ）。
 * 大王 10-31 問答卡「只有现金才提」: 振込・月結・後日払いは今日その場で現金を渡さないので言わない。
 * 後端の帳簿（`CashSpentService.stampDeduction`）も現金だけ引いている —— 画面だけ別の口径にしない。
 */
export function isCashPayment(paymentMethod: string | null | undefined): boolean {
  return !paymentMethod || paymentMethod === 'CASH';
}

/** 画面の見た目としての伝票の状態（`utils/slipTabState.ts` の TabVisualState と同じ語彙） */
export type NoteVisualState = string;

export interface SlipNoteInput {
  /** 合計が印紙税の課税額（5万円）以上か — `requiresRevenueStamp` で判定する */
  amountWarning: boolean;
  /** 合計金額（本文に出す） */
  totalAmount: number;
  slipType?: string | null;
  paymentMethod?: string | null;
  /** 顧客マスタに居るか（月結・振込の可否） */
  customerId?: number | null;
  /** 画面の状態。'void' のときは「これから何をするか」を一切言わない */
  visualState?: NoteVisualState | null;
  /**
   * 明細金額(floor 済み)の単純和。5円未満切捨が起きたかを {@link fiveYenRoundingCut} で
   * 判定するためだけに使う。渡さない呼び出し元の挙動は従来どおり（説明は出ない）。
   */
  itemAmountSum?: number | null;
  /**
   * 情報未提供の差し引き（扣税）。0・未指定 = 引いていない。
   *
   * <p>🔴 <b>{@link SlipNoteInput#totalAmount} は引いた後</b>なので、5円切捨の判定には
   * 使えない —— 明細の和と数千円ずれるため {@link fiveYenRoundingCut} が黙って 0 を返し、
   * 「5円未満を切り捨てました」の説明が<b>消える</b>。引く前の合計を別に受け取る。</p>
   */
  deductionAmount?: number | null;
  deductionRate?: number | null;
  /** 差し引いた後の消費税。紙の「消費税 13,171 の 20%」の 13,171 */
  taxAmount?: number | null;
  /** 差し引く前の税込合計。未指定なら totalAmount（＝引いていない伝票） */
  totalBeforeDeduction?: number | null;
  /** 後日払いのお支払予定日（yyyy-MM-dd）。後日払いのときだけ意味を持つ */
  payLaterDueDate?: string | null;
  /**
   * 伝票に入らない単価未入力の行の数（`countUnpricedItems`）。品名と重量はあるのに単価が無く
   * 金額 0 の行は保存しない（大王 2026-09-27「有品名、有重量、有金额」）—— 黙って落とさずここで言う。
   */
  unpricedCount?: number | null;
}

export interface SlipNote {
  text: string;
  /** 文字色のクラス */
  cls: string;
  icon: string;
}

/**
 * 店員がその場で従う注記（赤字＝印紙代・実際の支払額・マイナス合計など）か。
 * 備考を一行に並べる幅（備考欄一行化・D 草稿 10-19 大王点頭）では、これだけは「…」で切らずに全文を出す。
 */
export function isUrgentSlipNote(note: SlipNote | null | undefined): boolean {
  return !!note && /(^|\s)text-red-/.test(note.cls);
}

/**
 * 注記を 1 件だけ決める。出すものが無ければ null（行は空のまま高さを保つ）。
 *
 * <p><b>作廃では null を返す。</b> 注記はどれも「これから何が起きるか / 何をすべきか」を
 * 言う文で、取り消した取引には<b>どれも当てはまらない</b>:</p>
 * <ul>
 *   <li>「印紙代を徴収してください」→ 集金の指示。従うと実害</li>
 *   <li>「記帳時に買掛金へ計上」→ 起こらないことの予告</li>
 *   <li>「販売（入金）」→ 入らない金の予告</li>
 * </ul>
 * <p>作廃であることは状態スタンプとタブの後退表現が既に言っているので、
 * ここで言い直す必要も無い。</p>
 *
 * <p>⚠️ <b>印刷済・記帳済では今までどおり出す。</b> 印刷しただけの伝票は印紙代が
 * まだ未徴収のことがあるし、記帳済のそれは「もう集めた分の再掲」で害が無い。
 * 止めるのは作廃だけ — 広く止めると、必要な指示まで消える。</p>
 */
/** 画面文言の解決子。React の外なので hook は使えず、呼び出し側の t を受け取る（slipTypeGuard と同じ作法） */
export type SlipNoteT = (key: TranslationKey, params?: TranslateParams) => string;

export function resolveSlipNote(input: SlipNoteInput, t: SlipNoteT): SlipNote | null {
  if (input.visualState === 'void') return null;

  // 合計がマイナス = 値引行が本体を上回っている。口径上は許容（運賃・ダスト費の控除運用）
  // だが、気づかず確定すると「客に金を渡すはずが貰う伝票」になるため最優先で注記する
  // （2026-09-01 実測 L-03。ブロックはしない — 意図的な訂正伝票もこの形になる）。
  if (input.totalAmount < 0) {
    return {
      text: `合計がマイナスです（値引が本体を上回っています: ¥${input.totalAmount.toLocaleString()}）`,
      cls: 'text-red-600 dark:text-red-400 font-bold',
      icon: '⚠',
    };
  }

  // 後日払い（大王 2026-09-27）: 今日は現金を渡さない —— 習慣で現金を数えて渡す事故を止めるのが先。
  // 印紙代の案内より上に置く: 印紙代は<b>支払う日</b>に現金払いと同じく案内する（支払画面が出す）ので、
  // 開単の今日「¥200 を徴収してください」と言うと、渡さない金から引けと言うことになる。
  if (input.paymentMethod === 'PAY_LATER' && input.slipType !== 'SALE' && input.payLaterDueDate) {
    return {
      text: t('slip.note.payLater', { due: formatPayLaterDate(input.payLaterDueDate) }),
      cls: 'text-amber-600 dark:text-amber-400 font-bold',
      icon: '⚠',
    };
  }

  // ⚠️ **印紙の案内は仕入だけ。**
  //    印紙税は「金銭の受取書」に課される。開単時に現金を渡すのは仕入で、
  //    販売は後日の振込/月結なのでその場に受取書は無い。
  //    紙(PdfService.java の `!isSale && StampDutyRule.required(...)`)は既に販売を除いていて、
  //    **画面だけが金額しか見ておらず「¥200 を徴収してください」と出していた**
  //    ＝ 従業員が売り先から取らなくてよい 200 円を取りに行く経路だった（2026-08-17 大王裁定）。
  //    振込・月結も言わない（大王 10-31「只有现金才提」・後端の帳簿と同じ口径）。
  if (input.amountWarning && input.slipType !== 'SALE' && isCashPayment(input.paymentMethod)) {
    return {
      text: t('slip.note.stampDuty', { total: `¥${input.totalAmount.toLocaleString()}` }),
      cls: 'text-red-600 dark:text-red-400 font-bold',
      icon: '⚠',
    };
  }
  // 単価未入力の行は伝票に入らない。打ったつもりの品目が紙から消えるので、
  // 金額の説明（扣税・5円切捨）や予告より先に言う。実害に近い上の 2 つ（マイナス合計・印紙代）には譲る
  const unpriced = input.unpricedCount ?? 0;
  if (unpriced > 0) {
    return {
      text: t('slip.note.unpricedRows', { count: String(unpriced) }),
      cls: 'text-amber-700 dark:text-amber-400 font-bold',
      icon: '⚠',
    };
  }

  // 買いの合計は5円の倍数へ向下取整している（大王の裁定 2026-08-21）。通常行は行の段階で
  // 5円へ落ちるので和も5の倍数になり差は出ないが、**金額だけの調整行（取整の対象外）**が
  // 混ざると合計が明細の和より最大4円少なくなる。画面はこれを一言も言っておらず、
  // 2026-09-16 に**裁定した大王本人が計算バグとして報告した** — 現場にはもっと分からない。
  // 口径は据え置き、黙っていた画面のほうを直す（大王の裁定 2026-09-16）。
  //
  // 予告にすぎない案内（販売・月結・顧客未登録）より**先**に出す:
  // これは「いま画面に出ている数字」の説明で、操作者が手を止めるのはこちら。
  // 実害に近い警告（マイナス合計・印紙代の徴収）には譲る。
  // 情報未提供の差し引き（扣税・裁定 60-3 / 64-0）。
  // 🔴 <b>紙に印るのと同じ一文</b>を先に画面へ出す —— 操作員は客へ渡す紙に何が書かれるかを、
  //    印刷する前に見ておける。
  // 印紙代（実害＝集金の指示）には譲る。譲っても額そのものは小札と金額欄に出ているので何も失わない。
  const cut = input.deductionAmount ?? 0;
  if (cut > 0) {
    const rate = input.deductionRate ?? 0;
    return {
      text: t('slip.note.transitionalDeduction', {
        cut: cut.toLocaleString(),
        // 🔴 紙と同じ「消費税 NN の MM%」。NN は<b>引いた後</b>の税額（裁定 64-0）——
        //    引く前の税額を出すと、客が紙で見る数字と 1 桁目から違う
        tax: (input.taxAmount ?? 0).toLocaleString(),
        shortfall: String(100 - rate),
        rate: String(rate),
      }),
      cls: 'text-red-600 dark:text-red-400 font-bold',
      icon: '⚠',
    };
  }

  if (input.itemAmountSum != null) {
    // 表示層の slipType は緩い string。計算層（4か所同期の calculation.ts）の型は
    // 緩めずに、ここで寄せる。**振り分けは上の印紙の判定と同じ「SALE か否か」**
    // —— 二つの判定が違う語彙を持つと、区分が増えた日に片方だけ置き去りになる。
    // 🔴 突き合わせる相手は<b>引く前</b>の合計。引いた後を渡すと差が数千円になり、
    //    fiveYenRoundingCut は「0〜4 円のとき」しか名乗らないので黙って 0 を返す（説明が消える）
    const roundingCut = fiveYenRoundingCut(
      input.slipType === 'SALE' ? 'SALE' : 'PURCHASE', input.itemAmountSum,
      input.totalBeforeDeduction ?? input.totalAmount);
    if (roundingCut > 0) {
      return {
        text: t('slip.note.fiveYenRounded', { cut: String(roundingCut) }),
        cls: 'text-amber-600 dark:text-amber-400',
        icon: 'ⓘ',
      };
    }
  }

  if (input.slipType === 'SALE') {
    return {
      text: t('slip.note.saleNoLedger'),
      cls: 'text-orange-600 dark:text-orange-400',
      icon: 'ⓘ',
    };
  }
  if (input.paymentMethod === 'MONTHLY' || input.paymentMethod === 'TRANSFER') {
    return {
      text: t('slip.note.monthlyPayable'),
      cls: 'text-amber-600 dark:text-amber-400',
      icon: 'ⓘ',
    };
  }
  if (!input.customerId) {
    return {
      text: t('slip.note.monthlyNeedsCustomer'),
      cls: 'text-content-tertiary',
      icon: 'ⓘ',
    };
  }
  return null;
}

/**
 * 合計金額の見せ方。
 *
 * <p>5万円以上は黄色で強調している（印紙代の合図）。だが強調は<b>ロック状態を見ていなかった</b>ので、
 * 作廃伝票の金額が有効伝票と 1 ピクセルも変わらない太い黄色で出ていた
 * （売掛金窓の査読指摘）。<b>作廃では取消線に替える</b> — 新しい色相を足さないので
 * 配色憲法にも触れない。</p>
 */
export function slipTotalEmphasisClass(
  totalAmount: number,
  visualState?: NoteVisualState | null
): string {
  // decoration-2 は打印窓の実装から取り込んだ — 細い取消線は大きな数字の上で見落とす
  if (visualState === 'void') return 'line-through decoration-2 opacity-75';
  return requiresRevenueStamp(totalAmount) ? 'text-yellow-200' : '';
}
