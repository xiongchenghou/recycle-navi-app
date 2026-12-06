package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.Locale;

/**
 * {@link SaleCorrectionDiff.Change} を紙に刷る日本語の 1 文にする（売上明細書・社内用の「変更の記録」）。
 *
 * <p>画面の経緯（前端 {@code utils/saleLedgerHistory.ts} の {@code detailOf} と {@code saleLedger.hist.*} の日本語）と
 * <b>同じ言い回し</b>にしてある —— 画面で読んだ文と紙の文が違うと、綴じた紙を後で画面と突き合わせる人が迷う。
 * 紙は言語を切り替えない（業務の出力は日本語）ので、ここは日本語だけを持つ。</p>
 */
public final class SaleCorrectionSentences {

    private SaleCorrectionSentences() {}

    public static String ja(SaleCorrectionDiff.Change c) {
        String name = c.line() == null ? nn(c.name()) : nn(c.name()) + "（" + c.line() + " 行目）";
        return switch (c.kind()) {
            case "removed" -> name + " " + kg(c.kg()) + " kg の行を消した";
            case "added" -> name + " " + kg(c.kg()) + " kg の行を足した";
            case "split" -> (c.parent() == null ? "—" : c.parent()) + " のうち " + kg(c.kg()) + " kg を " + name + " に分けた";
            case "rename" -> "「" + (c.fromName() == null ? "—" : c.fromName()) + "」を「" + name + "」に変えた";
            case "taxMode" -> name + ("INCL".equals(c.mode()) ? " の単価を税込にした" : " の単価を税抜にした");
            case "price" -> name + " の単価 " + price(c.from()) + " → " + price(c.to()) + " 円";
            case "gross" -> name + " の総重量 " + kg(c.from()) + " → " + kg(c.to()) + " kg";
            case "empty" -> name + " の空車 " + kg(c.from()) + " → " + kg(c.to()) + " kg";
            case "dust" -> name + " のダスト " + kg(c.from()) + " → " + kg(c.to()) + " kg";
            case "deduction" -> name + " の引き " + kg(c.from()) + " → " + kg(c.to()) + " kg";
            // 知らない種類を黙って捨てない（後で種類を足した人が、紙に出ていないことに気づける）
            default -> name + "（" + c.kind() + "）";
        };
    }

    /** 重さ: 小数 1 桁は必ず・2 桁目は在るときだけ（2,200.0 ／ 31.25） */
    public static String kg(BigDecimal v) {
        return new DecimalFormat("#,##0.0#", DecimalFormatSymbols.getInstance(Locale.ROOT)).format(v == null ? BigDecimal.ZERO : v);
    }

    /** 単価: 端数が在るときだけ小数（48 ／ 48.5） */
    public static String price(BigDecimal v) {
        return new DecimalFormat("#,##0.##", DecimalFormatSymbols.getInstance(Locale.ROOT)).format(v == null ? BigDecimal.ZERO : v);
    }

    private static String nn(String s) {
        return s == null || s.isBlank() ? "—" : s.strip();
    }
}
