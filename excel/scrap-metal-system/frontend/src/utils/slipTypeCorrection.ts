/**
 * 取引区分（仕入 / 売鉄）の表示と訂正可否。
 *
 * <p><b>背景</b>: Excel(VBA) は買いと売りを区別できない。印刷テンプレートが 1 枚しかなく、
 * 同期の JSON にも売買の項目が無い。後端は顧客マスタの売り先フラグから推定するが、
 * フラグを後から立てても<b>既に保存された伝票は仕入のまま残る</b>。
 * その取りこぼしを人が見つけて直すための画面ロジック。</p>
 *
 * <p><b>なぜ純関数に出すのか</b>: 取引履歴・伝票入力の画面にはレンダリングテストが無い。
 * 条件を JSX に直接書くと誰も守れない（CLAUDE.md「並行窓口の作法」⑦）。
 * ここに出してテストで固定する。</p>
 */

import type { Slip } from '../types';
import { calcSlipTotals, DEFAULT_TAX_RATE } from './calculation';

/** 取引履歴の絞り込み値。SUSPECT は後端の疑似区分で、伝票に保存される値ではない。 */
export type SlipTypeFilter = '' | 'PURCHASE' | 'SALE' | 'SUSPECT';

/** 訂正できる区分（SUSPECT は絞り込み専用なので含まない） */
export type CorrectableSlipType = 'PURCHASE' | 'SALE';

export interface SlipTypeFace {
  label: '仕入' | '売鉄';
  /** 配色の役割名。実際のクラスは呼び出し側が持つ（色の正本は画面側） */
  tone: 'purchase' | 'sale';
}

/**
 * 伝票の取引区分の顔。
 *
 * <p>未指定・null は<b>仕入</b>に倒す — V3 で列を足したとき既存行に DEFAULT が
 * 回らず古い伝票は NULL のままで、全システムが COALESCE(slip_type,'PURCHASE') で
 * 読んでいる。ここだけ「不明」を作ると画面と帳簿が食い違う。</p>
 */
export function slipTypeFace(slipType?: string | null): SlipTypeFace {
  return slipType === 'SALE'
    ? { label: '売鉄', tone: 'sale' }
    : { label: '仕入', tone: 'purchase' };
}

/** 絞り込みの選択肢。値域の正本はここ。 */
export const SLIP_TYPE_FILTER_OPTIONS: readonly { value: SlipTypeFilter; label: string }[] = [
  { value: '', label: '全取引' },
  { value: 'PURCHASE', label: '仕入' },
  { value: 'SALE', label: '売鉄' },
  { value: 'SUSPECT', label: '要確認（売り先なのに仕入）' },
];

export interface CorrectionVerdict {
  allowed: boolean;
  /** 不可のときだけ入る。画面にそのまま出せる日本語 */
  reason?: string;
  /**
   * 売鉄へ直すと同時に支払方法を現金へ直す（元の支払方法）。売伝票に月結・振込は無いので、
   * 以前はボタンごと消えて理由も出なかった（大王 2026-10-13「一步改好」）。画面は確認で
   * 「現金へ直します」と述べてから、支払方法 → 区分の順に 2 回送る。
   */
  switchPaymentToCash?: 'MONTHLY' | 'TRANSFER';
}

/**
 * この伝票の取引区分を訂正してよいか。
 *
 * <p>後端 {@code SlipService.correctSlipType} のガードと同じ判断を先出しするだけで、
 * <b>権威は後端</b>（画面を通さない経路があるため）。ここで塞ぐのは、押せないボタンを
 * 見せないため。</p>
 *
 * <p>記帳済みを外すのは、買掛金と在庫が立っている世界には触らないという裁定。
 * 印刷済みは<b>通す</b> — Excel 同期の伝票は全部これなので、ここを閉じると
 * 機能そのものが成立しない。</p>
 */
export function canCorrectSlipType(
  slip: Pick<Slip, 'status' | 'paymentMethod' | 'slipType'>,
  role: string | null | undefined,
  target?: CorrectableSlipType
): CorrectionVerdict {
  if (role !== 'ADMIN') {
    return { allowed: false, reason: '取引区分の訂正は管理者のみ行えます。' };
  }
  if (slip.status === 'VOID') {
    return { allowed: false, reason: '作廃済みの伝票は訂正できません。先に復元してください。' };
  }
  if (slip.status === 'LEDGER_CONFIRMED') {
    return {
      allowed: false,
      reason: '記入済みの伝票は訂正できません。先に出納帳の記録を取り消してください。',
    };
  }
  const current: CorrectableSlipType = slip.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  if (target && target === current) {
    return { allowed: false, reason: `既に${slipTypeFace(target).label}です。` };
  }
  // 売鉄へ訂正するときだけ支払方法を見る。売伝票に月結・振込は無く、後端は
  // 「後払いの約束を黙って消さない」ために弾く。
  const goingToSale = target ? target === 'SALE' : current === 'PURCHASE';
  if (goingToSale && slip.paymentMethod && slip.paymentMethod !== 'CASH') {
    // 印刷済みの月結・振込だけは、支払方法の変更（mark-printed の支払区分）が効くので一緒に直せる。
    // 後日払いは紙に「未払」を刷ってあり後端が支払区分で変えない／未印刷は印刷済みへ落とす口しか無い
    if (slip.status === 'PRINTED' && (slip.paymentMethod === 'MONTHLY' || slip.paymentMethod === 'TRANSFER')) {
      return { allowed: true, switchPaymentToCash: slip.paymentMethod };
    }
    return {
      allowed: false,
      reason: '支払方法が現金以外の伝票は売鉄へ訂正できません。先に支払方法を直してください。',
    };
  }
  return { allowed: true };
}

/** 訂正すると今どちらになるか（現在の逆） */
export function oppositeSlipType(slipType?: string | null): CorrectableSlipType {
  return slipType === 'SALE' ? 'PURCHASE' : 'SALE';
}

/**
 * 訂正後の金額を先読みする。
 *
 * <p>計算は {@link calcSlipTotals}（後端 {@code SlipTaxCalculator.compute} と同値。
 * CLAUDE.md が挙げる 4 つの同期位置のひとつ）に通す — ここに別式を書けば 5 つ目の
 * 口径が生まれ、画面の予告と実際の保存額が食い違う。</p>
 *
 * <p>元にするのは<b>明細金額の和</b>。保存済みの合計は仕入なら 5 円へ向下取整された
 * 後の値で、それを税抜額として扱うと取整の誤差が税額へ乗る（後端も明細和から
 * 立て直している）。明細を持たない呼び出し元には {@code null} を返し、
 * 呼び出し側は具体額を約束しない文面に落とす。</p>
 *
 * <p>売鉄へ訂正するときの税率は<b>既定の 10% で見積もる</b>。後端は顧客ごとの
 * 税率（{@code customers.sales_tax_rate}）を優先するため、そこが 10% 以外の顧客では
 * 予告が外れる。文面に税率を明示してあるので、外れたことがその場で分かる。
 * 仕入へ戻すときは内税固定なので税率は効かない。</p>
 */
export function previewCorrectedTotal(
  slip: Partial<Pick<Slip, 'items' | 'taxRate'>>,
  target: CorrectableSlipType
): { totalAmount: number; taxAmount: number } | null {
  const items = slip.items;
  if (!items || items.length === 0) return null;
  const itemAmountSum = items.reduce((sum, item) => sum + Number(item?.amount ?? 0), 0);
  return calcSlipTotals(target, itemAmountSum, target === 'SALE' ? DEFAULT_TAX_RATE : undefined);
}

/**
 * 確認ダイアログの本文。
 *
 * <p><b>金額がいくらからいくらへ動くかを必ず書く。</b> 仕入は内税・売鉄は外税なので、
 * 区分を訂正すると合計そのものが変わる（大王の裁定 2026-09-02 — それ以前の
 * 「金額は据え置く」= 裁定A を撤回）。印刷済みの紙とのズレはここでしか気づけない。</p>
 *
 * <p>伝票日も出す — 提出済みの月を訂正すると税理士へ渡した数字が遡って動くため、
 * 操作者がその場で気づけるようにする。</p>
 */
export function describeSlipTypeCorrection(
  slip: Pick<Slip, 'slipNo' | 'transactionDate' | 'customerName' | 'totalAmount' | 'slipType'>
    & Partial<Pick<Slip, 'items' | 'taxRate'>>,
  target: CorrectableSlipType
): string {
  const from = slipTypeFace(slip.slipType).label;
  const to = slipTypeFace(target).label;
  const date = (slip.transactionDate ?? '').slice(0, 10);
  const yen = (n: number) => `¥${Number(n ?? 0).toLocaleString()}`;
  const before = yen(slip.totalAmount ?? 0);
  const preview = previewCorrectedTotal(slip, target);
  const money = preview
    ? `金額 ${before} → ${yen(preview.totalAmount)}（` +
      (target === 'SALE'
        ? `明細の ${yen(preview.totalAmount - preview.taxAmount)} を税抜と見なし、外税 ${DEFAULT_TAX_RATE}% を加えます`
        : '明細の額をそのまま税込と見なし、内税を逆算します')
      + '）'
    : '金額は税の口径（仕入＝内税 / 売鉄＝外税）に合わせて再計算されます。';
  const tail =
    target === 'SALE'
      ? '売掛金（回収待ち）に計上されます。'
      : '売掛金から取り除かれ、仕入に戻ります。';
  return (
    `伝票 No.${slip.slipNo}（${date} ${slip.customerName ?? ''} ${before}）を` +
    `「${from}」から「${to}」へ訂正します。\n` +
    `${money}\n${tail}`
  );
}

export interface BatchCorrectionPlan {
  /** 実際に訂正が走る伝票 */
  targets: Slip[];
  /** 訂正できない伝票と、その理由 */
  blocked: { slip: Slip; reason: string }[];
  /** ボタンを押せるか（対象が 1 枚以上あるとき） */
  enabled: boolean;
}

/**
 * 一括訂正の下見。押す前に「何枚が通って、何枚がなぜ落ちるか」を出すための計算。
 *
 * <p>後端は 1 枚ずつ独立に判定して部分成功を返すので、ここで落ちる分を先に見せておかないと
 * 「20 枚選んだのに 14 枚しか変わらなかった」が理由なしで起きる。</p>
 */
export function planBatchCorrection(
  slips: Slip[],
  role: string | null | undefined,
  target: CorrectableSlipType
): BatchCorrectionPlan {
  const targets: Slip[] = [];
  const blocked: { slip: Slip; reason: string }[] = [];
  for (const slip of slips) {
    const verdict = canCorrectSlipType(slip, role, target);
    if (verdict.allowed && verdict.switchPaymentToCash) {
      // 一括の後端は支払方法を変えないので、ここで外して 1 枚ずつの経路へ回す
      blocked.push({ slip, reason: '支払方法が現金以外です。1 枚ずつ訂正すれば現金へ一緒に直せます。' });
    } else if (verdict.allowed) {
      targets.push(slip);
    } else {
      blocked.push({ slip, reason: verdict.reason ?? '訂正できません。' });
    }
  }
  return { targets, blocked, enabled: targets.length > 0 };
}

/** {@link correctWithPaymentSwitch} の結果。画面はこれで出す文言を選ぶ。 */
export type PaymentSwitchCorrectionOutcome<T> =
  | { kind: 'ok'; result: T }
  /** 切り替えなしで訂正が拒まれた */
  | { kind: 'failed'; error: unknown }
  /** 現金へ直せなかった（区分は訂正していない） */
  | { kind: 'switchFailed'; error: unknown }
  /** 訂正が拒まれたので支払方法を元へ戻した */
  | { kind: 'reverted'; error: unknown }
  /** 訂正が拒まれ、戻すのにも失敗した（支払方法は現金のまま残っている） */
  | { kind: 'revertFailed'; error: unknown; revertError: unknown };

/**
 * 印刷済みの月結・振込を売鉄へ訂正する 2 段の手順。
 *
 * <p>① 支払方法を現金へ（「修改付款方式」と同じ口）→ 読み直して現金になったことと版数を確かめる
 * ② その版数で区分を訂正。②は前端で判定できない後端の門（拆单の一員・支払済みの買掛金・
 * 派生出荷など）で拒まれ得る。拒まれたまま放置すると「買取のまま・現金・印刷済み」になり、
 * 出納帳の未記入に並んで記入されると日結の現金が 1 枚分ずれる。だから②が落ちたら
 * 支払方法を元へ戻す。</p>
 */
export async function correctWithPaymentSwitch<T>(deps: {
  switchFrom?: 'MONTHLY' | 'TRANSFER';
  version: number | undefined;
  setPayment: (paymentType: string) => Promise<unknown>;
  reload: () => Promise<{ paymentMethod?: string | null; version?: number }>;
  correct: (version: number | undefined) => Promise<T>;
}): Promise<PaymentSwitchCorrectionOutcome<T>> {
  const { switchFrom } = deps;
  let version = deps.version;
  if (switchFrom) {
    let switched = false;
    let stillOriginal = false;
    try {
      await deps.setPayment('CASH');
      switched = true;
      const fresh = await deps.reload();
      stillOriginal = fresh.paymentMethod === switchFrom;
      if (fresh.paymentMethod !== 'CASH') throw new Error('payment method is not CASH after switch');
      version = fresh.version;
    } catch (error) {
      // 現金への書き込みは通ったのに読み直しで確かめられなかった → 現金のまま残っているかもしれないので戻す
      if (switched && !stillOriginal) {
        try {
          await deps.setPayment(switchFrom);
        } catch (revertError) {
          return { kind: 'revertFailed', error, revertError };
        }
      }
      return { kind: 'switchFailed', error };
    }
  }
  try {
    return { kind: 'ok', result: await deps.correct(version) };
  } catch (error) {
    if (!switchFrom) return { kind: 'failed', error };
    try {
      await deps.setPayment(switchFrom);
      return { kind: 'reverted', error };
    } catch (revertError) {
      return { kind: 'revertFailed', error, revertError };
    }
  }
}
