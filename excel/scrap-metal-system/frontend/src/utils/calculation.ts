/**
 * 计算逻辑 — 与后端SlipService同步
 *
 * ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)  ※Web の口径: 四捨五入保留2位・1 回だけ丸める
 *   （Excel(VBA) はダスト引を丸めない。VBA 同期伝票は Excel の金額をそのまま保存する）
 * 品目金額 = Math.floor(正味重量 × 単価)  → 截断取整
 * 消費税   = Math.round(合計 × 10 / 110)  → 四舍五入到整数（仕入 PURCHASE = 内税）
 *          = Math.round(税抜合計 × 税率 / 100) （販売 SALE = 外税・伝票につき1回丸め）
 */

/**
 * 浮動小数点の2進誤差を有効数字12桁で除去する。
 * 例: 0.29×100 = 28.999999999999996 → 29、0.705×100 = 70.49999999999999 → 70.5
 * これが無いと後端(BigDecimal)と1円ズレるケースがある。
 */
function fixFloat(n: number): number {
  return Number(n.toPrecision(12));
}

/** 小数保留2位四舍五入（BigDecimal HALF_UP と一致） */
function round2(n: number): number {
  return Math.round(fixFloat(n * 100)) / 100;
}

/** ダスト引計算: Round(baseWeight × dustRate / 100, 2) — Web の口径（Excel(VBA) は丸めない） */
export function calcDustDeduction(baseWeight: number, dustRate: number, _unitPrice: number): number {
  if (!dustRate || dustRate <= 0) return 0;
  const raw = baseWeight * dustRate / 100;
  return round2(raw);
}

/**
 * ダスト引 kg から率(%)を逆算する — 上の calcDustDeduction の逆方向。
 *
 * 現場は「率」で決めるとは限らない。山を見て「これは 50kg くらい泥」と
 * 重さで見当をつけることがあるので、率と kg のどちらからでも入れられるようにする。
 *
 * <b>保存されるのは率のまま</b>（kg は派生値のまま）。総重量を打ち直せば kg が
 * 追随するという関係を壊さないため、逆算しても保存の向きは変えない。
 *
 * 小数 4 桁まで残すのは、逆算した率で kg を計算し直したとき元の kg に戻すため:
 *   100kg ÷ 900kg → 11.1111% → Round(900 × 11.1111/100, 2) = 100.00 ✓
 * dust_rate は NUMERIC(10,4) なのでこの桁数はそのまま保存できる。
 */
export function calcDustRateFromDeduction(baseWeight: number, dustDeduction: number): number {
  if (!(baseWeight > 0) || !(dustDeduction > 0)) return 0;
  const raw = dustDeduction / baseWeight * 100;
  // 率の上限は 100%（後端 MAX_DUST_RATE / DB の CHECK と同じ域）
  return Math.min(100, Math.round(fixFloat(raw * 10000)) / 10000);
}

/** 正味重量計算（負の値は0に制限） */
export function calcNetWeight(
  grossWeight: number,
  emptyWeight: number,
  dustDeduction: number,
  weightDeduction: number
): number {
  return Math.max(0, round2(grossWeight - emptyWeight - dustDeduction - weightDeduction));
}

/**
 * 5円の倍数へ向下（-∞方向）取整する。買い(PURCHASE)専用（大王の裁定 2026-08-21）。
 * 後端 SlipTaxCalculator.roundDownToFive と同値。
 */
export function roundDownToFive(n: number): number {
  return Math.floor(fixFloat(n / 5)) * 5;
}

/**
 * 品目金額計算（截断取整 — VBA Int() / BigDecimal FLOOR と一致）。
 *
 * @param applyFiveYenRounding 買い(PURCHASE)をさらに5円の倍数へ向下取整するか
 *   （大王の裁定 2026-08-21）。既定 false — 後端 `SlipLineCalculator.compute`（旧 `calculateAndBuildItem`）と同じ理由で、
 *   「本当に画面から新規保存される買い伝票」の呼び出し元だけが明示的に true を渡す。
 *   {@link SlipRecoveryModal}（欠番補完 = 後端は createFromVba 相当で通す）のような
 *   VBA 相当の経路は既定の false のままにして、画面プレビューと保存結果を一致させる。
 */
export function calcItemAmount(
  netWeight: number,
  unitPrice: number,
  applyFiveYenRounding = false
): number {
  const floored = Math.floor(fixFloat(netWeight * unitPrice));
  return applyFiveYenRounding ? roundDownToFive(floored) : floored;
}

/**
 * 消費税計算（内税方式 = 仕入 PURCHASE 専用）。
 * 単価が税込で決まるので税込合計から逆算する。税率 10 固定 — VBA 由来で変更厳禁。
 * 後端 SlipTaxCalculator.internalTax と同値。
 */
export function calcTax(totalAmount: number): number {
  return Math.round(fixFloat(totalAmount * 10 / 110));
}

/** 会社既定の消費税率(%)。後端 SlipTaxCalculator.DEFAULT_TAX_RATE と同値 */
export const DEFAULT_TAX_RATE = 10;

/**
 * 税率(%)の正規化。未指定・非数・負値・100超は会社既定に落とす。
 * 後端 SlipTaxCalculator.normalizeRate と同じ域（DB の CHECK と同じ）。
 */
function normalizeRate(taxRatePercent?: number | null): number {
  if (taxRatePercent == null || !Number.isFinite(taxRatePercent)
      || taxRatePercent < 0 || taxRatePercent > 100) {
    return DEFAULT_TAX_RATE;
  }
  return taxRatePercent;
}

/** 販売の負単価（値引き）も後端の HALF_UP と揃える。仕入の歴史式には適用しない。 */
function roundSaleTax(value: number): number {
  const fixed = fixFloat(value);
  const rounded = Math.round(Math.abs(fixed));
  return fixed < 0 && rounded !== 0 ? -rounded : rounded;
}

/**
 * 販売(外税)の消費税 = Round(税抜合計 × 税率 / 100)。
 *
 * 販売の単価は税抜（鉄 ¥49/kg 税抜）で、買い手がその上に消費税を乗せて払う。
 * **丸めは伝票につき 1 回だけ** — 行ごとに丸めると明細数だけ誤差が積もる
 * （15円の行が3つ: 行ごと 2×3=6円 / 伝票で 1回 45×10% =4.5→5円。後者が正）。
 *
 * 後端 SlipTaxCalculator.externalTax と 1 円もズレてはならない。
 */
export function calcSaleTax(totalExcludingTax: number, taxRatePercent?: number | null): number {
  return roundSaleTax(totalExcludingTax * normalizeRate(taxRatePercent) / 100);
}

/**
 * 伝票の合計と消費税をまとめて出す。呼び出し側は slipType を渡すだけでよい。
 * 後端 SlipTaxCalculator.compute と同値。
 *
 * @param itemAmountSum 明細金額(floor 済み)の和。仕入では全行、販売では EXCL 行
 * @param inclusiveAmountSum 販売の INCL 行金額の和（未指定は0）。原価は変換しない
 * @returns totalAmount は仕入・販売とも常に**税込**（実際にやり取りする金額）。
 *          税抜額が要る場所は どちらの方式でも totalAmount - taxAmount で取れる
 */
export function calcSlipTotals(
  slipType: 'PURCHASE' | 'SALE' | null | undefined,
  itemAmountSum: number,
  taxRatePercent?: number | null,
  inclusiveAmountSum = 0,
): { totalAmount: number; taxAmount: number } {
  if (slipType === 'SALE') {
    const exclusiveTax = calcSaleTax(itemAmountSum, taxRatePercent);
    const rate = normalizeRate(taxRatePercent);
    const inclusiveTax = roundSaleTax(inclusiveAmountSum * rate / (100 + rate));
    return { totalAmount: itemAmountSum + exclusiveTax + inclusiveAmountSum, taxAmount: exclusiveTax + inclusiveTax };
  }
  // 仕入: 明細金額の和がそのまま税込合計。税はそこから逆算。
  // 買いはさらに5円へ向下取整してから逆算する（大王の裁定 2026-08-21）——
  // 明細は既に5円単位だが、金額のみの調整行（取整対象外）が混ざると和が
  // 5の倍数から外れるので、ここでもう一度floorする安全網（後端と同じ順序）。
  const roundedSum = roundDownToFive(itemAmountSum);
  return { totalAmount: roundedSum, taxAmount: calcTax(roundedSum) };
}

/**
 * 5円向下取整で切り捨てられた額（1〜4円）。0 は「画面に出すことが何も無い」。
 *
 * <p>口径そのものは {@link calcSlipTotals} が持ち、ここは同じ {@link roundDownToFive} を
 * 使って差を取るだけ — 第二の実装を作らない。</p>
 *
 * <p><b>なぜ合計まで受け取るのか</b>: 画面の合計は保存後に後端の応答で上書きされる
 * 経路がある（SlipForm の markSaved）。明細の和だけから額を出すと、合計が別の理由で
 * 動いていたときに「5円未満切捨」という嘘の説明が出る。<b>画面に出ている
 * 「明細の和 − 合計」がちょうど取整額であるときだけ名乗る</b>ので、表示される数字は
 * 常にその画面の中で検算できる。説明できない差には黙って 0 を返す。</p>
 *
 * @param itemAmountSum 明細金額(floor 済み)の単純和 — {@link calcSlipTotals} へ渡すものと同じ
 * @param totalAmount   画面に出ている合計（税込）
 */
/**
 * 調整行（運賃・ダスト費のような「金額だけの行」）の入力額を、伝票の口径へ丸める。
 *
 * <p>大王の裁定 2026-09-16。以前はここを素通しにしていたため、
 * <b>行に ¥12,345,678 と出ているのに伝票合計は ¥12,345,675</b> という、
 * 行と合計が違う数字になっていた（合計側 {@link calcSlipTotals} は無条件に
 * 取整するのに、この行だけ取整を通らなかった）。</p>
 *
 * <p>⚠️ 打った額が変わるので、<b>呼び出し側は変化を画面で名乗ること</b>。
 * 3,003 円の運賃は 3,000 円になる — 黙って変えると実費と伝票がずれた理由が誰にも分からない。</p>
 *
 * <p>口径そのものは {@link roundDownToFive}（後端 SlipTaxCalculator と同値）を使い回す。
 * 販売は 5円取整の対象外なのでそのまま返す（そもそも調整行を受け付けない）。</p>
 */
export function roundAdjustmentAmount(
  amount: number,
  slipType: 'PURCHASE' | 'SALE' | null | undefined,
): number {
  if (slipType === 'SALE') return amount;
  return roundDownToFive(amount);
}

export function fiveYenRoundingCut(
  slipType: 'PURCHASE' | 'SALE' | null | undefined,
  itemAmountSum: number,
  totalAmount: number,
): number {
  // 売りは5円取整の対象外（大王の裁定 2026-08-21）。合計は税を足した額なので差の意味も違う
  if (slipType === 'SALE') return 0;
  const cut = itemAmountSum - roundDownToFive(itemAmountSum);
  return cut > 0 && itemAmountSum - cut === totalAmount ? cut : 0;
}

/**
 * 完整行计算。
 * @param applyFiveYenRounding {@link calcItemAmount} と同じ — 既定 false
 */
export function calculateLine(
  grossWeight: number,
  emptyWeight: number,
  dustRate: number,
  weightDeduction: number,
  unitPrice: number,
  applyFiveYenRounding = false
) {
  const baseWeight = grossWeight - emptyWeight;
  const dustDeduction = calcDustDeduction(baseWeight, dustRate, unitPrice);
  const netWeight = calcNetWeight(grossWeight, emptyWeight, dustDeduction, weightDeduction);
  const amount = calcItemAmount(netWeight, unitPrice, applyFiveYenRounding);

  return { dustDeduction, netWeight, amount };
}
