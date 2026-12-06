package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;

/**
 * 伝票 1 行の計算と、伝票 1 枚の合計・税の編成。<b>純関数</b>（DB も主档も読まない）。
 *
 * <p>2026-10-05 に {@code SlipService.calculateAndBuildItem} / {@code computeItemTotals}（private）から
 * <b>そのまま搬出</b>した。式・丸め・順序・例外の文言は 1 文字も変えていない —— 正式伝票と一時計量票が
 * <b>同じ 1 つの実装</b>を呼ぶためだけの移動（同じ規則の実装を 2 つ生やさない）。
 * 搬出前後で結果が変わらないことは {@code SlipLineDifferentialTest}（2,488 入力の基線 CSV と逐位比較）と
 * {@code SlipLineGoldenVectorsTest}（手計算 33 例）が固定する。</p>
 *
 * <pre>
 * 基礎重量 = max(総重 − 皮重, 0)
 * ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)   // 丸めは一回だけ・基礎重量を超えない
 * 正味     = 総重 − 皮重 − ダスト引 − 重量引       // 負なら拒否
 * 金額     = floor(正味 × 単価)                    // 買い(Web 経路)は 5 円の倍数へ向下、売りは 1 円 floor
 * </pre>
 *
 * <p>⚠️ 同期箇所（CLAUDE.md「計算ルール」）: 前端 {@code utils/calculation.ts} の {@code calculateLine()} と
 * {@code useSlipTabStore.updateTabItem()}。ここを変えるなら両端同時に。</p>
 */
public final class SlipLineCalculator {

    private SlipLineCalculator() {}

    private static final BigDecimal HUNDRED = new BigDecimal("100");
    /** ダスト率の上限(%)。0〜100 の外は入力ミスとして拒否する */
    public static final BigDecimal MAX_DUST_RATE = new BigDecimal("100");
    /** 重量の上限(kg)。DECIMAL(10,1) に収まる範囲 */
    public static final BigDecimal MAX_WEIGHT = new BigDecimal("99999.9");
    /** 単価の絶対値の上限(円)。負値は値引き行として許容する */
    public static final BigDecimal MAX_UNIT_PRICE = new BigDecimal("9999999");
    /** 金額のみの調整行の絶対値の上限(円) */
    public static final BigDecimal MAX_MANUAL_AMOUNT = new BigDecimal("9999999");

    /** 1 行の入力。{@code CreateSlipItemRequest} の計算に関わる項目だけ（null は「未指定」） */
    public record Input(String productName, BigDecimal grossWeight, BigDecimal emptyWeight, BigDecimal dustRate,
                        BigDecimal weightDeduction, BigDecimal unitPrice, BigDecimal amount, String priceTaxMode) {
    }

    /**
     * 1 行の計算結果。{@code adjustment} は「金額のみの調整行」（運賃・ダスト費の控除）だったか。
     * 値はそのまま {@code SlipItem} の同名列へ入れる。
     */
    public record Line(BigDecimal grossWeight, BigDecimal emptyWeight, BigDecimal dustRate, BigDecimal dustDeduction,
                       BigDecimal weightDeduction, BigDecimal netWeight, BigDecimal unitPrice, String priceTaxMode,
                       BigDecimal amount, boolean adjustment) {
    }

    /** 合計の編成に要る行の情報（金額と税区分だけ） */
    public record TaxLine(BigDecimal amount, String priceTaxMode) {
    }

    /** null と 0（0.0 等の scale 違いを含む）を同じ「空」として扱う */
    public static boolean isZero(BigDecimal v) {
        return v == null || v.signum() == 0;
    }

    // ========== 範囲検証 ==========

    /** 範囲検証（VBA経路は @Valid を通らないため、サービス層でも必ず検査する） */
    public static void validateRanges(int lineNo, Input req) {
        checkWeightRange(lineNo, req.productName(), "総重量", req.grossWeight());
        checkWeightRange(lineNo, req.productName(), "空車重量", req.emptyWeight());
        checkWeightRange(lineNo, req.productName(), "重量引", req.weightDeduction());

        BigDecimal dustRate = req.dustRate();
        if (dustRate != null
                && (dustRate.compareTo(BigDecimal.ZERO) < 0 || dustRate.compareTo(MAX_DUST_RATE) > 0)) {
            throw new IllegalArgumentException(String.format(
                    "ダスト率は 0〜100 の範囲で指定してください（品目%d: %s, 入力=%s）",
                    lineNo, req.productName(), dustRate.toPlainString()));
        }

        BigDecimal unitPrice = req.unitPrice();
        if (unitPrice != null && unitPrice.abs().compareTo(MAX_UNIT_PRICE) > 0) {
            throw new IllegalArgumentException(String.format(
                    "単価は -9,999,999〜9,999,999 の範囲で指定してください（品目%d: %s, 入力=%s）",
                    lineNo, req.productName(), unitPrice.toPlainString()));
        }
    }

    private static void checkWeightRange(int lineNo, String productName, String label, BigDecimal value) {
        if (value == null) return;
        if (value.compareTo(BigDecimal.ZERO) < 0 || value.compareTo(MAX_WEIGHT) > 0) {
            throw new IllegalArgumentException(String.format(
                    "%sは 0〜99999.9 の範囲で指定してください（品目%d: %s, 入力=%s）",
                    label, lineNo, productName, value.toPlainString()));
        }
    }

    // ========== 核心计算逻辑 ==========
    // ⚠️ 必须与VBA完全一致！

    /**
     * @param applyFiveYenRounding 買い(PURCHASE)の品目金額を5円の倍数へ向下取整するか（大王の裁定
     *                             2026-08-21）。Web 経路(create/update)は true、VBA 経路は false —
     *                             Excel 側にこの規則が無いため、套用すると現場の紙とDBの金額が
     *                             食い違う。売り(SALE)は常に対象外（呼び出し元に関係なく1円floorのまま）
     */
    public static Line compute(int lineNo, Input req, String slipType, boolean applyFiveYenRounding) {
        // 範囲検証（VBA経路は @Valid を通らないため、サービス層でも必ず検査する）
        validateRanges(lineNo, req);
        String priceMode = applyFiveYenRounding && "SALE".equals(slipType)
                ? PriceTaxMode.normalize(req.priceTaxMode()) : "EXCL";

        BigDecimal grossWeight = req.grossWeight() != null ? req.grossWeight() : BigDecimal.ZERO;
        BigDecimal emptyWeight = req.emptyWeight() != null ? req.emptyWeight() : BigDecimal.ZERO;
        BigDecimal weightDeduction = req.weightDeduction() != null ? req.weightDeduction() : BigDecimal.ZERO;
        BigDecimal unitPrice = req.unitPrice() != null ? req.unitPrice() : BigDecimal.ZERO;
        BigDecimal dustRateRaw = req.dustRate() != null ? req.dustRate() : BigDecimal.ZERO;

        // 0.5 「金額のみの調整行」— 運賃・ダスト費のような控除を、重量を持たない 1 行で表す。
        //     重量群・ダスト率・単価がすべて 0 で金額だけが 0 でない形は、
        //     この計算からは絶対に生まれない（floor(0×p) も floor(n×0) も 0）。
        //     だからこの形自体が署名になり、DB 列も移行番号も要らない。
        //
        //     ⚠️ **それ以外の行に amount が来たら黙って無視せず例外で拒む。**
        //     無視すると画面の額と保存額が食い違い、その差額のまま現金が動く —
        //     このシステムで最も高くついた事故の型（ダスト率の既定値上書きと同じ）。
        boolean allZero = isZero(grossWeight) && isZero(emptyWeight)
                && isZero(weightDeduction) && isZero(unitPrice) && isZero(dustRateRaw);
        if (req.amount() != null && req.amount().signum() != 0) {
            if (!allZero) {
                throw new IllegalArgumentException(String.format(
                        "金額を直接指定できるのは重量・単価が空の調整行だけです（品目%d: %s）。",
                        lineNo, req.productName()));
            }
            // 販売は外税なので、入れた額に後から税が乗る＝「その額そのもの」を入れたい
            // 控除の用途と食い違う。前端も断っているが、**保存経路は 2 本ある**うえに
            // 顧客を買家にすると取引区分が自動で販売へ変わるので、ここを最終防衛線にする。
            if ("SALE".equals(slipType)) {
                throw new IllegalArgumentException(String.format(
                        "販売伝票では金額だけの調整行は使えません（外税のため額が変わります）（品目%d: %s）。",
                        lineNo, req.productName()));
            }
            BigDecimal manual = req.amount();
            if (manual.stripTrailingZeros().scale() > 0) {
                throw new IllegalArgumentException(String.format(
                        "調整行の金額は整数で指定してください（品目%d: %s）。", lineNo, req.productName()));
            }
            if (manual.abs().compareTo(MAX_MANUAL_AMOUNT) > 0) {
                throw new IllegalArgumentException(String.format(
                        "調整行の金額が上限（±%s円）を超えています（品目%d: %s）。",
                        MAX_MANUAL_AMOUNT.toPlainString(), lineNo, req.productName()));
            }
            /*
             * 調整行（運賃・ダスト費の控除）の金額も、通常行と<b>同じ 5円取整を通す</b>
             * （大王の裁定 2026-09-16）。
             *
             * ⚠️ ここを素通しにしていた頃は、行に ¥12,345,678 と出ているのに伝票合計は
             * ¥12,345,675 という<b>行と合計が違う数字</b>になっていた。合計側
             * （SlipTaxCalculator.compute）は無条件に取整するのに、この行だけ
             * 取整を通らなかったため。通常行は下で同じ条件を通っている。
             *
             * 条件も通常行と一字一句そろえる — 買い(PURCHASE)かつ Web 経路のときだけ。
             * VBA 経路が対象外なのは Excel 側に 5円規則が無いから（既存の裁定）。
             */
            BigDecimal amount = applyFiveYenRounding && !SlipTaxCalculator.isSale(slipType)
                    ? SlipTaxCalculator.roundDownToFive(manual)
                    : manual.setScale(0, RoundingMode.UNNECESSARY);
            return new Line(BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO,
                    BigDecimal.ZERO, BigDecimal.ZERO, priceMode, amount, true);
        }

        // 1. ダスト率は「届いた値がすべて」。未指定(null)は 0% として確定する。
        //    品目マスタの既定値を当てるのは入力画面の仕事 —
        //    品目を選んだ瞬間に欄へ入り、操作者の目に見え、消せる。
        //    ここで裏から当て直してはいけない。
        //
        //    かつてここは null → 品目マスタ既定 へ落としていた。現場は
        //    「混ざり物が無いのでダスト欄を消す」= 0% のつもりで操作し、画面も 0% で
        //    ¥80,400 を表示するのに、保存だけがマスタ 5% を当てて ¥76,380 で確定していた。
        //    画面は保存結果を表示に戻さないので、差額 ¥4,020 を上乗せした現金が払われる。
        //    その伝票は「実際にお金が出た伝票」として当日の締めに入るため、締めが現金と
        //    合わなくなり、ずれは必ず「実際のほうが少ない」向きに出ていた。
        //
        //    手入力値の 0〜100 検査は validateRanges に残っている。
        BigDecimal dustRate = req.dustRate() != null ? req.dustRate() : BigDecimal.ZERO;

        // 2. ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)  ※Web の口径: 四捨五入保留2位
        //    （Excel(VBA) はダスト引を丸めない。VBA 同期伝票は buildItemFromVba が Excel の値を使う）
        BigDecimal baseWeight = grossWeight.subtract(emptyWeight);
        if (baseWeight.compareTo(BigDecimal.ZERO) < 0) {
            baseWeight = BigDecimal.ZERO;
        }
        BigDecimal dustDeduction = BigDecimal.ZERO;
        if (dustRate.compareTo(BigDecimal.ZERO) > 0) {
            // 🔴 丸めは**一回だけ**（前端 utils/calculation.ts の calcDustDeduction と同じ口径）。
            // 以前は scale 4 → scale 2 の二段だった。基礎重量 × 率 / 100 が小数 5 桁以上になると
            // （小数 1 桁の重量 × 小数 2 桁の率で既に起きる。kg から逆算した率は 4 桁）、
            // 二段のほうが 0.01kg 大きくなり、正味重量 → 品目金額 → 5 円向下 と伝わって
            // **画面と DB が 5 円ずれる**。実測（2026-09-21 検収）: 総重量 1010.9 / 率 5.55% / 単価 100
            //   1010.9 × 5.55 / 100 = 56.10495
            //   二段 = 56.1050 → 56.11 → 正味 954.79 → ¥95,475（DB）
            //   一段 = 56.10           → 正味 954.80 → ¥95,480（画面）
            dustDeduction = baseWeight.multiply(dustRate).divide(HUNDRED, 2, RoundingMode.HALF_UP);
            if (dustDeduction.compareTo(baseWeight) > 0) {
                dustDeduction = baseWeight;
            }
        }

        // 3. 正味重量 = 総重量 - 皮重 - ダスト引 - 重量引
        BigDecimal netWeight = grossWeight
                .subtract(emptyWeight)
                .subtract(dustDeduction)
                .subtract(weightDeduction);

        // 正味重量が負になる入力（皮重 > 総重量 等）は保存を拒否する。
        // フロント側 calculation.ts は 0 にクランプして表示するため、
        // 黙って負額伝票が落ちるのを防ぐにはここで弾く必要がある。
        if (netWeight.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException(
                    String.format("正味重量が負です（品目%d: %s）。総重量・空車重量・引きの入力を確認してください。",
                            lineNo, req.productName()));
        }

        // 4. 品目金額 = Int(正味重量 × 単価)  ⚠️ 截断取整（VBA Int()函数）
        //    買い(PURCHASE)だけ、Web 経路(applyFiveYenRounding)では5円の倍数へさらに向下取整する
        //    （大王の裁定 2026-08-21・「不能亏」＝買いは少なく払う方向）。売りは対象外
        BigDecimal rawAmount = netWeight.multiply(unitPrice);
        BigDecimal amount = (applyFiveYenRounding && !SlipTaxCalculator.isSale(slipType))
                ? SlipTaxCalculator.roundDownToFive(rawAmount)
                : rawAmount.setScale(0, RoundingMode.FLOOR);

        return new Line(grossWeight, emptyWeight, dustRate, dustDeduction, weightDeduction, netWeight,
                unitPrice, priceMode, amount, false);
    }

    // ========== 伝票 1 枚の合計・税 ==========

    /**
     * 販売の混在税区分を、保存・更新・預検で同じ伝票単位に集計する。
     *
     * @param sum   明細金額の単純和（仕入では税込合計・販売では税抜合計）
     * @param lines 各行の金額と税区分（販売・Web 経路のときだけ読む）
     * @param web   Web 経路か（買いの 5 円取整・販売の行別税区分はこの経路だけ）
     */
    public static SlipTaxCalculator.Totals totalsOf(String type, BigDecimal sum, List<TaxLine> lines,
                                                    BigDecimal rate, boolean web) {
        if (!web || !SlipTaxCalculator.isSale(type)) return SlipTaxCalculator.compute(type, sum, rate, web);
        BigDecimal incl = BigDecimal.ZERO;
        if (lines != null) for (TaxLine line : lines) {
            if (PriceTaxMode.inclusive(line.priceTaxMode()) && line.amount() != null) incl = incl.add(line.amount());
        }
        return SlipTaxCalculator.mixedSale(sum.subtract(incl), incl, rate);
    }
}
