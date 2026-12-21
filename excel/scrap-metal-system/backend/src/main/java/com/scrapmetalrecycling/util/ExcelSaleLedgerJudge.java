package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Excel「売鉄記録」表の行の判断（裁定 307・契約 excel-sale-ledger-contract-v1 §3・§5）。DB も時刻も持たない純関数。
 *
 * <ul>
 *   <li>{@link #classify}: 届いた行の新しい値を、同じ本（workbook）の<b>全 clientId の受け入れ済みの値</b>と比べる。
 *       並べ替えは内容を別の行へ移すだけなので、移った内容は必ず誰かの旧い値に在る（→ 並びずれ）。
 *       人が直した数は誰の旧い値にも無い（→ 修正）。</li>
 *   <li>{@link #compare}: 日 × 買主の組で、Excel の行と売り伝票の明細を品名ごとに突き合わせる。</li>
 * </ul>
 * 名前の比較は {@link JapaneseNameNormalizer#identityKey}（記号の全半角・空白）だけ。あいまい照合はしない。
 */
public final class ExcelSaleLedgerJudge {

    private ExcelSaleLedgerJudge() {}

    /** 1 行（契約 §2.1 の数の列。読めなかった格は null・面板は補わない） */
    public record Row(String clientId, Integer excelRow, LocalDate date, String productName,
                      BigDecimal emptyWeight, BigDecimal grossWeight, BigDecimal weight, BigDecimal dustDeduction,
                      BigDecimal netWeight, BigDecimal unitPriceExTax, BigDecimal unitPriceInTax, BigDecimal amount,
                      String companyName, String plateNo) {

        /**
         * 数の列を excel_sale_rows の列の桁（重さ 2・単価 4・金額 0）へ、PostgreSQL の numeric と同じ丸め（ちょうど半分は 0 から遠い方）でそろえる。
         * Excel の金額計は 重さ×単価 の小数のまま届くので、そろえずに DB から読み戻した行と比べると、送るたびに「変わった」になる（2026-12-21 実測）。
         */
        public Row asStored() {
            return new Row(clientId, excelRow, date, productName, fit(emptyWeight, 2), fit(grossWeight, 2), fit(weight, 2),
                    fit(dustDeduction, 2), fit(netWeight, 2), fit(unitPriceExTax, 4), fit(unitPriceInTax, 4), fit(amount, 0),
                    companyName, plateNo);
        }

        private static BigDecimal fit(BigDecimal v, int scale) {
            return v == null ? null : v.setScale(scale, RoundingMode.HALF_UP);
        }
    }

    public enum Kind { ADDED, UNCHANGED, CHANGED, IDENTITY_CHANGED, CONTENT_MISMATCH }

    public static String key(String name) {
        return name == null ? "" : JapaneseNameNormalizer.identityKey(name);
    }

    private static String num(BigDecimal v) {
        return v == null ? "∅" : v.stripTrailingZeros().toPlainString();
    }

    /** 比べる中身（契約 §3「旧値」の 11 列）。Excel の行番号と clientId は入れない */
    static String content(Row r) {
        return String.join("|", r.date() == null ? "∅" : r.date().toString(), key(r.productName()),
                num(r.grossWeight()), num(r.weight()), num(r.dustDeduction()), num(r.netWeight()),
                num(r.unitPriceExTax()), num(r.unitPriceInTax()), num(r.amount()), key(r.companyName()),
                r.plateNo() == null ? "∅" : r.plateNo().trim(), num(r.emptyWeight()));
    }

    public static String hash(Row r) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(content(r).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 日付・会社・品名（これが変わったら人に聞く） */
    public static String identity(Row r) {
        return (r.date() == null ? "∅" : r.date().toString()) + "|" + key(r.companyName()) + "|" + key(r.productName());
    }

    /**
     * @param incoming 今回届いた行（clientId は重複しない前提・呼ぶ側が先に弾く）
     * @param accepted 同じ本の全 clientId の、受け入れ済みの版
     */
    public static Map<String, Kind> classify(List<Row> incoming, Map<String, Row> accepted) {
        Map<String, String> oldHash = new HashMap<>();
        accepted.forEach((id, r) -> oldHash.put(id, hash(r)));
        Map<String, Set<String>> ownersOf = new HashMap<>();
        oldHash.forEach((id, h) -> ownersOf.computeIfAbsent(h, k -> new HashSet<>()).add(id));

        Map<String, Kind> out = new LinkedHashMap<>();
        for (Row r : incoming) {
            Row old = accepted.get(r.clientId());
            if (old == null) {
                out.put(r.clientId(), Kind.ADDED);
                continue;
            }
            String h = hash(r);
            if (h.equals(oldHash.get(r.clientId()))) {
                out.put(r.clientId(), Kind.UNCHANGED);
            } else if (ownersOf.getOrDefault(h, Set.of()).stream().anyMatch(o -> !o.equals(r.clientId()))) {
                out.put(r.clientId(), Kind.CONTENT_MISMATCH);
            } else if (identity(r).equals(identity(old))) {
                out.put(r.clientId(), Kind.CHANGED);
            } else {
                out.put(r.clientId(), Kind.IDENTITY_CHANGED);
            }
        }
        return out;
    }

    /** 伝票の明細 1 行（売り）。{@code splitOf} は「うち」の行なら元の行番号（0 は無し） */
    public record SlipLine(long slipId, long itemId, String productName, BigDecimal netWeight, BigDecimal unitPrice,
                           String priceTaxMode, int splitOf) {}

    /** Excel の 1 行と伝票の 1 行の対（品名がどちらにも 1 行ずつしか無いときだけ作る） */
    public record Pair(Row row, SlipLine line) {}

    /**
     * @param status        主の状態（NO_SLIP / EXCEL_ONLY_PRODUCT / SYSTEM_ONLY_PRODUCT / WEIGHT_UNKNOWN / WEIGHT_DIFF / MATCHED）
     * @param weightDiffKg  Excel − 伝票 の正味（重さが分かる品名だけ・差が無ければ 0）
     * @param excelNetTotal Excel の正味合計。1 行でも重さ不明なら null（少なく数えた数を出さない）
     * @param pairs         一対一で結べた品名の対（同じ品名が 2 行以上ある品名は結ばない）
     * @param ambiguous     同じ品名が片側に 2 行以上ある（合計では比べたが、どの行がどれかは決めない）
     */
    public record Comparison(String status, BigDecimal weightDiffKg, BigDecimal excelNetTotal, BigDecimal slipNetTotal,
                             int unknownWeightRows, int amountDiffRows, List<String> excelOnly, List<String> systemOnly,
                             List<Pair> pairs, boolean ambiguous) {}

    public static Comparison compare(List<Row> rows, List<SlipLine> lines) {
        Map<String, List<Row>> byProduct = new LinkedHashMap<>();
        for (Row r : rows) byProduct.computeIfAbsent(key(r.productName()), k -> new ArrayList<>()).add(r);
        Map<String, List<SlipLine>> slipByProduct = new LinkedHashMap<>();
        for (SlipLine l : lines) slipByProduct.computeIfAbsent(key(l.productName()), k -> new ArrayList<>()).add(l);

        int unknown = 0;
        int amountDiff = 0;
        BigDecimal excelTotal = BigDecimal.ZERO;
        for (Row r : rows) {
            if (r.netWeight() == null) unknown++;
            else excelTotal = excelTotal.add(r.netWeight());
            if (isAmountHandEdited(r)) amountDiff++;
        }
        BigDecimal slipTotal = BigDecimal.ZERO;
        for (SlipLine l : lines) if (l.netWeight() != null) slipTotal = slipTotal.add(l.netWeight());

        List<String> excelOnly = new ArrayList<>();
        List<String> systemOnly = new ArrayList<>();
        Set<String> all = new LinkedHashSet<>(byProduct.keySet());
        all.addAll(slipByProduct.keySet());
        BigDecimal diff = BigDecimal.ZERO;
        List<Pair> pairs = new ArrayList<>();
        boolean ambiguous = false;
        for (String p : all) {
            List<Row> ex = byProduct.getOrDefault(p, List.of());
            List<SlipLine> sl = slipByProduct.getOrDefault(p, List.of());
            if (sl.isEmpty()) { excelOnly.add(ex.get(0).productName()); continue; }
            if (ex.isEmpty()) { systemOnly.add(sl.get(0).productName()); continue; }
            if (ex.size() == 1 && sl.size() == 1) pairs.add(new Pair(ex.get(0), sl.get(0)));
            else ambiguous = true;
            if (ex.stream().anyMatch(r -> r.netWeight() == null)) continue;
            BigDecimal e = ex.stream().map(Row::netWeight).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal s = sl.stream().map(l -> l.netWeight() == null ? BigDecimal.ZERO : l.netWeight()).reduce(BigDecimal.ZERO, BigDecimal::add);
            diff = diff.add(e.subtract(s));
        }

        String status;
        if (lines.isEmpty()) status = "NO_SLIP";
        else if (!excelOnly.isEmpty()) status = "EXCEL_ONLY_PRODUCT";
        else if (!systemOnly.isEmpty()) status = "SYSTEM_ONLY_PRODUCT";
        else if (unknown > 0) status = "WEIGHT_UNKNOWN";
        else if (diff.signum() != 0) status = "WEIGHT_DIFF";
        else status = "MATCHED";
        return new Comparison(status, diff, unknown > 0 ? null : excelTotal, slipTotal, unknown, amountDiff,
                excelOnly, systemOnly, pairs, ambiguous);
    }

    /** 金額計が floor(正味 × 税込単価) と違う＝手で直した行（知らせるだけ・伝票へは写さない） */
    public static boolean isAmountHandEdited(Row r) {
        if (r.amount() == null || r.netWeight() == null || r.unitPriceInTax() == null) return false;
        BigDecimal calc = r.netWeight().multiply(r.unitPriceInTax()).setScale(0, RoundingMode.FLOOR);
        return calc.compareTo(r.amount()) != 0;
    }

    /**
     * 仕切書の合計（税込）を Excel の行から系統の口径で: 行ごとに floor(正味 × 税抜単価)、合計に外税を 1 回だけ（四捨五入）。
     * Excel の金額計は写さない。読めない行が 1 つでもあれば null。
     */
    public static BigDecimal statementTotal(List<Row> rows, BigDecimal taxRate) {
        BigDecimal sum = BigDecimal.ZERO;
        for (Row r : rows) {
            if (r.netWeight() == null || r.unitPriceExTax() == null) return null;
            sum = sum.add(r.netWeight().multiply(r.unitPriceExTax()).setScale(0, RoundingMode.FLOOR));
        }
        return sum.add(SlipTaxCalculator.externalTax(sum, taxRate));
    }
}
