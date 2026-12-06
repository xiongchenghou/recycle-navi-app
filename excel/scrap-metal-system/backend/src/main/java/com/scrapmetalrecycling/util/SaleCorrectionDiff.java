package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 売鉄記録の「直した」1 回ぶんを、<b>どの行の・何を・幾つから幾つへ</b>の並びに翻す（第 3 便 C・純関数）。
 *
 * <p>材料は既に在る: 直す前は {@code sale_record_baselines.items_json}（初回）か一つ前の訂正の
 * {@code slip_audit_log.new_data.items}、直した後はその訂正の {@code new_data.items}。
 * 記録は「No.○○ の明細を直した」としか書いていなかったので、税務調査や買主との突き合わせで
 * 「141 kg の差は何か」が答えられなかった（2026-11-11 生産で実測）。</p>
 *
 * <p>行の対応は<b>明細 id</b>で取る（訂正は残した行の id を引き継ぐ・{@code SlipService#correctSaleRecord}）。
 * 品名で取ると、同じ品名の行が 2 本ある伝票で取り違える。</p>
 *
 * <p>「うち」の行（{@code splitOfLineNo}）を抜くと、元の行の {@code weightDeduction} に抜いた公斤が足される
 * （{@code SlipService#splitOutKg}）。それをそのまま比べると「引き 0→300」と<b>やっていない控除</b>が出るので、
 * 元の行の引きは「抜いた分を除いた自分の引き」で比べる。</p>
 */
public final class SaleCorrectionDiff {

    private SaleCorrectionDiff() {}

    /** 明細 1 行の比べる値。null は「記録に無い」 */
    public record Line(Long itemId, Integer lineNo, String name, BigDecimal gross, BigDecimal empty,
                       BigDecimal dust, BigDecimal dustRate, BigDecimal deduction, BigDecimal net, BigDecimal unitPrice,
                       Integer splitOf, String priceTaxMode) {}

    /**
     * 変わった所 1 つ。{@code kind}:
     * removed（行を消した: kg＝その行の正味）／added（行を足した: kg＝正味）／split（うちを抜いた: kg＝抜いた公斤・parent＝元の品名）／
     * rename（fromName→name）／gross・empty・dust・deduction・price（from→to）／
     * taxMode（単価の税区分を変えた: mode＝変えた後の INCL / EXCL。単価の数字が同じでも合計が変わる）。
     * {@code line} は同じ品名が 2 行以上あるときだけ入れる（読む人が行を取り違えないように）。
     */
    public record Change(String kind, String name, Integer line, BigDecimal from, BigDecimal to,
                         BigDecimal kg, String fromName, String parent, String mode) {}

    public static List<Change> diff(List<Line> before, List<Line> after) {
        Map<Long, Line> beforeById = new LinkedHashMap<>();
        for (Line b : before) if (b.itemId() != null) beforeById.put(b.itemId(), b);
        Map<Long, Line> afterById = new HashMap<>();
        for (Line a : after) if (a.itemId() != null) afterById.put(a.itemId(), a);
        Map<Integer, BigDecimal> outBefore = splitOut(before);
        Map<Integer, BigDecimal> outAfter = splitOut(after);
        Map<String, Integer> namesBefore = nameCounts(before);
        Map<String, Integer> namesAfter = nameCounts(after);

        List<Change> out = new ArrayList<>();
        for (Line b : before) {
            if (b.itemId() != null && afterById.containsKey(b.itemId())) continue;
            out.add(new Change("removed", name(b), lineIfDup(b, namesBefore), null, null, b.net(), null, null, null));
        }
        List<Change> tail = new ArrayList<>();
        for (Line a : after) {
            Line b = a.itemId() == null ? null : beforeById.get(a.itemId());
            Integer line = lineIfDup(a, namesAfter);
            boolean nowSplit = a.splitOf() != null && (b == null || b.splitOf() == null);
            if (nowSplit) {
                Line parent = after.stream().filter(p -> Objects.equals(p.lineNo(), a.splitOf())).findFirst().orElse(null);
                tail.add(new Change("split", name(a), line, null, null, minus(a.gross(), a.empty()), null,
                        parent == null ? null : name(parent), null));
                continue;
            }
            if (b == null) {
                out.add(new Change("added", name(a), line, null, null, a.net(), null, null, null));
                continue;
            }
            if (!name(a).equals(name(b))) out.add(new Change("rename", name(a), line, null, null, null, name(b), null, null));
            field(out, "gross", a, line, b.gross(), a.gross());
            field(out, "empty", a, line, b.empty(), a.empty());
            // ダストの kg は総重量・空車に連れて動く。率が変わったときだけ「ダストを直した」と書く（重さを直しただけで出さない）
            if (!sameRate(b.dustRate(), a.dustRate())) out.add(new Change("dust", name(a), line, b.dust(), a.dust(), null, null, null, null));
            field(out, "deduction", a, line, own(b, outBefore), own(a, outAfter));
            field(out, "price", a, line, b.unitPrice(), a.unitPrice());
            // 税抜⇄税込だけを切り替えても単価の数字は同じで合計は変わる。黙ると「元に戻した」と読ませる（Codex #1570）。
            // どちらかが記録に無い（古い写し）なら比べない —— 分からない物を「変えた」と書かない
            if (b.priceTaxMode() != null && a.priceTaxMode() != null && !b.priceTaxMode().equals(a.priceTaxMode()))
                out.add(new Change("taxMode", name(a), line, null, null, null, null, null, a.priceTaxMode()));
        }
        out.addAll(tail);
        return out;
    }

    /** 当社計量の写し（{@code itemId} を持つ）か監査の {@code new_data.items}（{@code id} を持つ）を読む */
    public static List<Line> linesOf(JsonNode items) {
        List<Line> out = new ArrayList<>();
        if (items == null || !items.isArray()) return out;
        for (JsonNode n : items) {
            JsonNode id = n.hasNonNull("itemId") ? n.get("itemId") : n.get("id");
            BigDecimal gross = dec(n, "grossWeight"), empty = dec(n, "emptyWeight"), dust = dec(n, "dustDeduction");
            BigDecimal rate = dec(n, "dustRate");
            // 当社計量の写しは率を持たない（V204 の items_json）。kg と基礎重量から引き戻す（kg は 2 桁に丸めてあるので 1 桁で比べる）
            if (rate == null && dust != null) {
                BigDecimal base = minus(gross, empty);
                rate = base.signum() > 0 ? dust.multiply(BigDecimal.valueOf(100)).divide(base, 2, java.math.RoundingMode.HALF_UP)
                        : BigDecimal.ZERO;
            }
            out.add(new Line(id == null || id.isNull() ? null : id.asLong(), intOf(n, "lineNo"), text(n, "productName"),
                    gross, empty, dust, rate, dec(n, "weightDeduction"),
                    dec(n, "netWeight"), dec(n, "unitPrice"), intOf(n, "splitOfLineNo"), mode(n)));
        }
        return out;
    }

    private static void field(List<Change> out, String kind, Line a, Integer line, BigDecimal from, BigDecimal to) {
        if (same(from, to)) return;
        out.add(new Change(kind, name(a), line, from, to, null, null, null, null));
    }

    /** 自分で付けた引き（「うち」へ抜いた公斤を除く） */
    private static BigDecimal own(Line l, Map<Integer, BigDecimal> out) {
        if (l.deduction() == null) return null;
        BigDecimal moved = l.lineNo() == null ? null : out.get(l.lineNo());
        return moved == null ? l.deduction() : l.deduction().subtract(moved);
    }

    private static Map<Integer, BigDecimal> splitOut(List<Line> lines) {
        Map<Integer, BigDecimal> m = new HashMap<>();
        for (Line l : lines) {
            if (l.splitOf() == null) continue;
            m.merge(l.splitOf(), minus(l.gross(), l.empty()), BigDecimal::add);
        }
        return m;
    }

    private static Map<String, Integer> nameCounts(List<Line> lines) {
        Map<String, Integer> m = new HashMap<>();
        for (Line l : lines) m.merge(name(l), 1, Integer::sum);
        return m;
    }

    private static Integer lineIfDup(Line l, Map<String, Integer> counts) {
        return counts.getOrDefault(name(l), 0) > 1 ? l.lineNo() : null;
    }

    private static boolean same(BigDecimal a, BigDecimal b) {
        BigDecimal x = a == null ? BigDecimal.ZERO : a;
        BigDecimal y = b == null ? BigDecimal.ZERO : b;
        return x.compareTo(y) == 0;
    }

    private static boolean sameRate(BigDecimal a, BigDecimal b) {
        BigDecimal x = (a == null ? BigDecimal.ZERO : a).setScale(1, java.math.RoundingMode.HALF_UP);
        BigDecimal y = (b == null ? BigDecimal.ZERO : b).setScale(1, java.math.RoundingMode.HALF_UP);
        return x.compareTo(y) == 0;
    }

    private static BigDecimal minus(BigDecimal a, BigDecimal b) {
        return (a == null ? BigDecimal.ZERO : a).subtract(b == null ? BigDecimal.ZERO : b);
    }

    private static String name(Line l) {
        return l.name() == null ? "" : l.name().trim();
    }

    private static BigDecimal dec(JsonNode n, String k) {
        JsonNode v = n.get(k);
        if (v == null || v.isNull()) return null;
        try {
            return new BigDecimal(v.asText());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** 単価の税区分（INCL / EXCL）。記録に無い・知らない値は null（比べない） */
    private static String mode(JsonNode n) {
        String v = text(n, "priceTaxMode");
        return "INCL".equals(v) || "EXCL".equals(v) ? v : null;
    }

    private static Integer intOf(JsonNode n, String k) {
        JsonNode v = n.get(k);
        return v == null || v.isNull() ? null : v.asInt();
    }

    private static String text(JsonNode n, String k) {
        JsonNode v = n.get(k);
        return v == null || v.isNull() ? null : v.asText();
    }
}
