package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.text.NumberFormat;
import java.util.Locale;

/**
 * 伝票の紙に刷る「言葉」を、仕入と販売で出し分ける。
 *
 * <p><b>なぜ要るか。</b> PDF 生成が取引区分を見ていたのは<b>表題と収入印紙だけ</b>で、
 * 明細表・税の行・敬称は売買で完全に同一だった。税の口径は V25 以降
 * <b>仕入＝内税／販売＝外税</b>と分かれているのに、紙がそれを知らないまま
 * 「単価(税込)」と刷り続けていた（2026-08-17 大王が実物を見て指摘）。</p>
 *
 * <p>実害はこう出る: 販売で「単価(税込) ¥120 × 8,776kg = ¥1,053,120」と刷られているのに
 * 税込額計は ¥1,158,432。<b>買主から見ると「税込120と書いてあるのに、なぜ請求が違うのか」になる。</b></p>
 *
 * <p>⚠️ <b>判定を描画コードに直書きしない</b>ためにここへ集めた。
 * PDF はバイト列でしか確かめられず目視が要るので、
 * <b>言葉の出し分けだけでも純関数にしてテストで固定する</b>のが目的。</p>
 */
public final class SlipPrintLabels {

    private SlipPrintLabels() {}

    /** 販売か。⚠️ null は仕入扱い（旧スナップショットに slipType が無いため）。既存の判定と同じ */
    public static boolean isSale(String slipType) {
        return "SALE".equals(slipType);
    }

    /**
     * 単価列の見出し。
     *
     * <p>仕入は税込単価、販売は税抜単価（`SlipTaxCalculator` の口径）。
     * <b>ここが「単価(税込)」固定だったのが今回いちばん重い誤り。</b></p>
     */
    public static String unitPriceHeader(boolean isSale) {
        return isSale ? "単価(税抜)" : "単価(税込)";
    }

    /**
     * 金額列の見出し。
     *
     * <p>金額 = 正味重量 × 単価 なので、単価の建て方がそのまま金額の意味になる。
     * 見出しが「金額」だけだと、<b>同じ列名で中身が税込だったり税抜だったりする</b>。</p>
     */
    public static String amountHeader(boolean isSale) {
        return isSale ? "金額(税抜)" : "金額(税込)";
    }

    public static String priceBasis(com.scrapmetalrecycling.dto.SlipPrintDTO data) {
        if (!isSale(data.getSlipType()) || data.getTaxRate() == null) return "EXCL";
        boolean incl = data.getItems() != null && data.getItems().stream().anyMatch(i -> PriceTaxMode.inclusive(i.getPriceTaxMode()));
        boolean excl = data.getItems() == null || data.getItems().stream().anyMatch(i -> !PriceTaxMode.inclusive(i.getPriceTaxMode()));
        return incl ? (excl ? "MIXED" : "INCL") : "EXCL";
    }
    public static String unitPriceHeader(boolean sale, String basis) {
        return sale && "MIXED".equals(basis) ? "単価" : sale && "INCL".equals(basis) ? "単価(税込)" : unitPriceHeader(sale);
    }
    public static String amountHeader(boolean sale, String basis) {
        return sale && "MIXED".equals(basis) ? "金額" : sale && "INCL".equals(basis) ? "金額(税込)" : amountHeader(sale);
    }
    public static String modeSuffix(String basis, String mode) {
        if ("INCL".equals(basis)) return "(込)";
        return "MIXED".equals(basis) ? (PriceTaxMode.inclusive(mode) ? "(込)" : "(抜)") : "";
    }

    /**
     * 消費税の行の見出し。
     *
     * <p>「内」は<b>その額が合計に含まれている</b>という意味。外税の販売では税は足すものなので
     * 「内」は誤り。</p>
     *
     * <p>⚠️ <b>税率も埋め込みだった。</b> 大王「8% の取引は実在する」（2026-08-17）。
     * 伝票には `Slip.taxRate` として実値が在るのに紙へ渡っておらず、
     * <b>8% の伝票が「消費税10%」と刷られ、金額は 8% で計算された額</b>になっていた
     * ＝ 税務書類としての誤記。</p>
     */
    public static String taxLabel(boolean isSale, BigDecimal ratePercent) {
        return (isSale ? "消費税" : "内消費税") + formatRate(ratePercent) + "%";
    }

    /** 販売にだけ出す「税抜合計」の見出し（買主が検算できるようにするため） */
    public static String subtotalLabel() {
        return "税抜合計";
    }

    /** 合計の見出し。仕入は従来どおり「税込額計」、販売は3行になるので「税込合計」 */
    /**
     * 合計欄に 1 行だけ足す「うち調整」（扣税・裁定 60-3 / 64-0）。
     *
     * <p>🔴 <b>明細行にはしない。</b>明細は固定 7 行の器で「行を追加」は無く、8 行目は存在しない。
     * 差し引きを明細にすると 7 行満載の伝票（実測 3.1%／年 578 枚）で黙って消える。</p>
     *
     * <p>🔴 <b>額だけでなく「消費税の何 %」かを刷る</b>（裁定 64-0）。客に説明するとき、
     * 額だけでは何に対する調整なのか分からない。</p>
     *
     * @param deduction 差し引いた額（円・正）
     * @param taxAfter  差し引いた後の消費税（＝紙の「消費税」欄と同じ数）
     * @param ratePercent 経過措置の控除割合(%)。刷るのは 100 − これ
     */
    public static String adjustmentLine(BigDecimal deduction, BigDecimal taxAfter, Integer ratePercent) {
        if (deduction == null || deduction.signum() <= 0) return null;
        String amount = NumberFormat.getIntegerInstance(Locale.JAPAN).format(deduction);
        if (taxAfter == null || taxAfter.signum() <= 0 || ratePercent == null) {
            // 割合が分からない伝票（旧データ）でも額だけは名乗る。黙って消さない
            return "うち調整 −¥" + amount;
        }
        String tax = NumberFormat.getIntegerInstance(Locale.JAPAN).format(taxAfter);
        return "うち調整 −¥" + amount + "（消費税 " + tax + " の " + (100 - ratePercent) + "%）";
    }

    /**
     * 客の紙の備考欄へ足す一文（扣税・裁定 60-2 A 案）。
     *
     * <p>🔴 <b>大白話で書く。</b>法定用語「消費税控除不可分（経過措置 NN%）」は
     * 帳簿と税理士 CSV にだけ入れる —— 客に渡す紙で通じない言葉を使わない。</p>
     *
     * <h2>🔴 長さは紙が決める（実測 2026-09-18・大王裁定）</h2>
     * <p>裁定 60-2 の A 案は 61 字だったが、2026-09-17 夜に<b>紙の左余白が 6mm → 15mm へ</b>
     * 広がった（6 穴を避けるため・別便）。備考の枡がその分狭くなり、61 字は 3 行に折れて
     * <b>一枚も刷れなくなった</b>（強行すると脚注ごと 99mm の崖から落ちて静かに消える）。</p>
     *
     * <p>実測した境目は<b>全角 34〜38 字</b>（38 字は刷れない・34 字は刷れる）。
     * この一文はその中で、<b>三つの意味を全部残せる</b>ものとして大王が選んだ:
     * ①なぜ引いたか ②引いたのは<b>控除できない分</b>であって消費税全部ではない
     * ③次に見せてもらえれば引かない。</p>
     *
     * <p>⚠️ <b>字を足すときは必ず刷って確かめること。</b>数文字で崖を越える。</p>
     *
     * <p>🔴 <b>{@code slips.remarks} には保存しない。</b>あの欄は VARCHAR(255) で
     * 操作員が打つ場所。書き込むと字数上限を奪い、しかも後から外せない。
     * 紙を刷るときに後ろへ足すだけにする。</p>
     */
    public static String deductionRemark() {
        return "本人確認ができず控除できない消費税分を調整。次回ご提示で不要です。";
    }

    public static String totalLabel(boolean isSale) {
        return isSale ? "税込合計" : "税込額計";
    }

    /**
     * 顧客名の敬称。
     *
     * <p>買主は業者（法人）なので「様」は不自然。同じ会社の出荷伝票は既に「御中」を使っている
     * （`ShipmentPdfService`）。仕入先は個人が多いので「様」のまま。</p>
     */
    public static String honorific(boolean isSale) {
        return isSale ? "  御中" : "  様";
    }

    /**
     * 税率を紙に出す形へ。10 → "10"、8.0 → "8"、8.25 → "8.25"。
     *
     * <p>⚠️ <b>null は 10 として扱う。</b> 旧伝票は `taxRate` を持たないことがあり、
     * そこは `SlipTaxCalculator.DEFAULT_TAX_RATE` と同じ既定に倒す
     * （紙に「消費税null%」と出すよりは、これまでどおりの 10 のほうが害が小さい）。</p>
     */
    public static String formatRate(BigDecimal ratePercent) {
        BigDecimal r = ratePercent != null ? ratePercent : SlipTaxCalculator.DEFAULT_TAX_RATE;
        return r.stripTrailingZeros().toPlainString();
    }

    /**
     * 紙に出す宛名。仕入だけ登録番号を添える（大王裁定 2026-09-03）。
     *
     * <p>番号は名前と同じ行に（…）で置く想定で、名前と番号を描画側で別々の {@code Text} に
     * するために分けて返す（番号は敬称と同じ小さい字号で刷るため、名前と同じ箱に混ぜない）。</p>
     */
    public record PrintedCustomerName(String name, String registration) {}

    /**
     * {@link PrintedCustomerName} を組み立てる判定そのもの。
     *
     * <p>適格請求書で相手の登録番号の記載が要るのは、買手が作る<b>仕入側</b>の紙だけ。
     * 販売伝票（相手が発行事業者側）には絶対に出さない。</p>
     *
     * <p>⚠️ <b>これが二重印字の唯一の門。</b> {@code slips.customer_name} の控えには、
     * V35 が保留した14桁の打ち間違い34件・V37 より前の行・web の create/update 経路により、
     * 番号つきの名前が今も入り得る。名前をそのまま出すと
     * 「（株）村井紙業（T1021001000498）（T1021001000498） 様」のように番号が二重に刷られるので、
     * 番号を添えるときは<b>名前から先に旧番号のかたまりを外す</b>（主档の番号が正）。</p>
     *
     * <p>{@code registration} が保存可能な形（{@code T}+半角13桁）でなければ番号は載せない
     * ——税務書類に検証前の文字列を刷らないため。載せないときは名前も一切触らない
     * （掃除は「番号を実際に添えるとき」だけの副作用であって、単独の正規化機能ではない）。</p>
     */
    public static PrintedCustomerName printedCustomerName(
            String customerName, String registration, boolean isSale) {
        String name = nn(customerName);
        if (isSale) {
            return new PrintedCustomerName(name, null);
        }
        String normalized = InvoiceRegistrationNormalizer.normalize(registration);
        if (!InvoiceRegistrationNormalizer.isValid(normalized)) {
            return new PrintedCustomerName(name, null);
        }
        return new PrintedCustomerName(InvoiceRegistrationNormalizer.stripLegacyChunk(name), normalized);
    }

    private static String nn(String s) {
        return s != null ? s : "";
    }
}
