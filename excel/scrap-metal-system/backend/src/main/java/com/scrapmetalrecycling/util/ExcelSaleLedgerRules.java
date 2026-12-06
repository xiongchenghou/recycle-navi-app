package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * 売鉄記録 Excel（大王の手書き台帳）を月報の販売額として数える規則。純関数・DB を触らない。
 * 設計は docs/DESIGN-excel-sale-ledger-import-2026-10-23.md。前端はセルの文字を取り出すだけで、判定はすべてここ。
 *
 * <p>金額計は税込（正味 × 税込単価）。系統の totalAmount と同じ口径なので、そのまま販売額として足す。
 */
public final class ExcelSaleLedgerRules {

    private ExcelSaleLedgerRules() {}

    /** 月報が見る最初の月（Q5：それより前は Excel 時代の入金日の記録が無い）。 */
    public static final YearMonth FLOOR = YearMonth.of(2023, 9);

    /** 名前がちょうどこれの sheet が主表。同じ月が他の sheet にもあればこちらを採る。 */
    public static final String MAIN_SHEET = "売鉄記録";

    private static final Pattern COPY_SUFFIX = Pattern.compile(".*[(（]\\s*\\d+\\s*[)）]\\s*$");
    private static final LocalDate EXCEL_EPOCH = LocalDate.of(1899, 12, 30);
    private static final List<DateTimeFormatter> TEXT_DATES = List.of(
            DateTimeFormatter.ofPattern("uuuu/M/d"), DateTimeFormatter.ofPattern("uuuu-M-d"));

    public enum Status { COUNTED, EXCLUDED, NEEDS_REVIEW }

    public record RowInput(int rowNumber, List<String> cells) {}

    public record SheetInput(String name, List<RowInput> rows) {}

    public record LedgerRow(String sheet, int rowNumber, LocalDate transactionDate, LocalDate originalDate,
                            String productName, String company, BigDecimal emptyWeight, BigDecimal grossWeight,
                            BigDecimal dust, BigDecimal netWeight, BigDecimal unitPriceExTax,
                            BigDecimal unitPriceInTax, BigDecimal amount, Status status, String reason,
                            boolean yearCorrected) {

        LedgerRow with(Status s, String why) {
            return new LedgerRow(sheet, rowNumber, transactionDate, originalDate, productName, company, emptyWeight,
                    grossWeight, dust, netWeight, unitPriceExTax, unitPriceInTax, amount, s, why, yearCorrected);
        }
    }

    /** sheet ごとの扱い。{@code read=false} は読まなかった理由を {@code note} に持つ。 */
    public record SheetSummary(String name, boolean read, String note, YearMonth rangeFrom, YearMonth rangeTo,
                               int datedRows) {}

    /** 採らなかった sheet の同じ月が、採った sheet と食い違うとき（行数・金額）。 */
    public record CopyDiff(YearMonth month, String sheet, String chosenSheet, int rowDiff, BigDecimal amountDiff) {}

    public record Result(List<LedgerRow> rows, List<SheetSummary> sheets, List<CopyDiff> copyDiffs, int blankRows) {}

    public static Result apply(List<SheetInput> input) {
        List<SheetSummary> sheets = new ArrayList<>();
        List<LedgerRow> rows = new ArrayList<>();
        int blank = 0;

        // ① sheet を読む・② 期間・③ 年の補正
        for (SheetInput s : input) {
            String name = s.name() == null ? "" : s.name().strip();
            if (!(name.contains("売鉄記録") || name.contains("売買記録"))) {
                sheets.add(new SheetSummary(name, false, "売鉄記録・売買記録ではない", null, null, 0));
                continue;
            }
            if (COPY_SUFFIX.matcher(name).matches()) {
                sheets.add(new SheetSummary(name, false, "名前が「(数字)」で終わる写し", null, null, 0));
                continue;
            }
            Columns cols = s.rows().isEmpty() ? null : Columns.of(s.rows().get(0).cells());
            if (cols == null) {
                sheets.add(new SheetSummary(name, false, "見出し（日付・品名・正味重量・金額計）が見つからない", null, null, 0));
                continue;
            }
            List<LedgerRow> parsed = new ArrayList<>();
            for (RowInput r : s.rows().subList(1, s.rows().size())) {
                LedgerRow row = cols.parse(name, r);
                if (row == null) blank++;
                else parsed.add(row);
            }
            TreeMap<YearMonth, Integer> perMonth = new TreeMap<>();
            for (LedgerRow r : parsed) if (r.originalDate() != null) perMonth.merge(YearMonth.from(r.originalDate()), 1, Integer::sum);
            YearMonth[] range = longestRun(perMonth);
            int dated = perMonth.values().stream().mapToInt(Integer::intValue).sum();
            sheets.add(new SheetSummary(name, true, null, range[0], range[1], dated));
            for (LedgerRow r : parsed) rows.add(placeInRange(r, range));
        }

        // ④ 月ごとに 1 つの sheet だけ
        Map<YearMonth, Map<String, List<LedgerRow>>> byMonth = new TreeMap<>();
        for (LedgerRow r : rows) {
            if (r.status() != Status.COUNTED) continue;
            byMonth.computeIfAbsent(YearMonth.from(r.transactionDate()), k -> new LinkedHashMap<>())
                    .computeIfAbsent(r.sheet(), k -> new ArrayList<>()).add(r);
        }
        Map<LedgerRow, LedgerRow> replaced = new HashMap<>();
        List<CopyDiff> diffs = new ArrayList<>();
        for (var e : byMonth.entrySet()) {
            Map<String, List<LedgerRow>> bySheet = e.getValue();
            String chosen = bySheet.containsKey(MAIN_SHEET) ? MAIN_SHEET
                    : bySheet.entrySet().stream().max(Comparator.comparingInt(x -> x.getValue().size()))
                            .map(Map.Entry::getKey).orElseThrow();
            List<LedgerRow> chosenRows = bySheet.get(chosen);
            for (var other : bySheet.entrySet()) {
                if (other.getKey().equals(chosen)) continue;
                int rowDiff = other.getValue().size() - chosenRows.size();
                BigDecimal amountDiff = sumAmount(other.getValue()).subtract(sumAmount(chosenRows));
                if (rowDiff != 0 || amountDiff.signum() != 0) {
                    diffs.add(new CopyDiff(e.getKey(), other.getKey(), chosen, rowDiff, amountDiff));
                }
                for (LedgerRow r : other.getValue()) replaced.put(r, r.with(Status.EXCLUDED, "写し（" + chosen + " を採用）"));
            }
        }

        // ⑤ 要確認・⑥ 重複（採った行だけ・Excel の並び順で 1 本目を残す）
        Map<List<Object>, LedgerRow> firstSeen = new HashMap<>();
        List<LedgerRow> out = new ArrayList<>(rows.size());
        for (LedgerRow r0 : rows) {
            LedgerRow r = replaced.getOrDefault(r0, r0);
            if (r.status() == Status.COUNTED) {
                if (r.netWeight() == null || r.amount() == null) {
                    r = r.with(Status.NEEDS_REVIEW, "正味重量か金額が数字でない");
                } else if (r.netWeight().signum() <= 0 || r.amount().signum() <= 0) {
                    r = r.with(Status.NEEDS_REVIEW, "正味重量か金額が 0 以下");
                } else {
                    // 過磅の欄が全部同じときだけ重複（正味と金額が同じでも総重量・空車重量が違えば別の車・総司令 10-23）
                    List<Object> key = Arrays.asList(r.transactionDate(), Objects.toString(r.company(), ""),
                            Objects.toString(r.productName(), ""), strip(r.grossWeight()), strip(r.emptyWeight()),
                            r.netWeight().stripTrailingZeros(), r.amount().stripTrailingZeros());
                    LedgerRow first = firstSeen.putIfAbsent(key, r);
                    if (first != null) {
                        r = r.with(Status.NEEDS_REVIEW,
                                "同じ行がもう 1 本ある（" + first.sheet() + " " + first.rowNumber() + " 行目）");
                    }
                }
            }
            out.add(r);
        }
        return new Result(out, sheets, diffs, blank);
    }

    /**
     * 期間外の行は、年だけを替えて期間に入る年が 1 つだけのとき補正する（2024-01 → 2025-01、2021-01 → 2026-01 など打ち間違い）。
     * 候補が無い・2 つある（期間が 12 か月を超える）・その年にその日が無い（2/29）は除外。総司令 10-23「唯一落进期间才补正」。
     */
    private static LedgerRow placeInRange(LedgerRow r, YearMonth[] range) {
        if (r.status() != Status.COUNTED) return r;
        YearMonth ym = YearMonth.from(r.transactionDate());
        LedgerRow placed = r;
        if (!within(ym, range)) {
            if (range[0] == null) return r.with(Status.EXCLUDED, "日付が sheet の期間外");
            List<Integer> years = new ArrayList<>();
            for (int y = range[0].getYear(); y <= range[1].getYear(); y++) {
                if (within(YearMonth.of(y, ym.getMonth()), range)) years.add(y);
            }
            if (years.size() > 1) return r.with(Status.EXCLUDED, "日付が sheet の期間外（年が 1 つに決まらない）");
            if (years.isEmpty() || !YearMonth.of(years.get(0), ym.getMonth()).isValidDay(r.transactionDate().getDayOfMonth())) {
                return r.with(Status.EXCLUDED, "日付が sheet の期間外");
            }
            placed = new LedgerRow(r.sheet(), r.rowNumber(), r.transactionDate().withYear(years.get(0)), r.originalDate(),
                    r.productName(), r.company(), r.emptyWeight(), r.grossWeight(), r.dust(), r.netWeight(),
                    r.unitPriceExTax(), r.unitPriceInTax(), r.amount(), Status.COUNTED, "日付の年を補正", true);
        }
        if (YearMonth.from(placed.transactionDate()).isBefore(FLOOR)) {
            return placed.with(Status.EXCLUDED, "月報の範囲（" + FLOOR + "〜）より前");
        }
        return placed;
    }

    private static boolean within(YearMonth ym, YearMonth[] range) {
        return range[0] != null && !ym.isBefore(range[0]) && !ym.isAfter(range[1]);
    }

    /** 日付のある月の、最も長く連続する並び（同じ長さなら行の多い方）。 */
    static YearMonth[] longestRun(TreeMap<YearMonth, Integer> perMonth) {
        YearMonth bestFrom = null, bestTo = null;
        int bestLen = 0, bestRows = 0;
        YearMonth from = null, prev = null;
        int len = 0, runRows = 0;
        for (var e : perMonth.entrySet()) {
            YearMonth m = e.getKey();
            if (prev != null && prev.plusMonths(1).equals(m)) {
                len++;
                runRows += e.getValue();
            } else {
                from = m;
                len = 1;
                runRows = e.getValue();
            }
            if (len > bestLen || (len == bestLen && runRows > bestRows)) {
                bestFrom = from;
                bestTo = m;
                bestLen = len;
                bestRows = runRows;
            }
            prev = m;
        }
        return new YearMonth[] {bestFrom, bestTo};
    }

    private static BigDecimal sumAmount(List<LedgerRow> rows) {
        BigDecimal sum = BigDecimal.ZERO;
        for (LedgerRow r : rows) if (r.amount() != null) sum = sum.add(r.amount());
        return sum;
    }

    /** 見出しの列の位置。古い sheet は「会社名」の見出しが無く、「列1」の次の列が会社。 */
    private record Columns(int date, int product, int empty, int gross, int dust, int net, int priceEx, int priceIn,
                           int amount, int company) {

        static Columns of(List<String> header) {
            Map<String, Integer> idx = new HashMap<>();
            for (int i = 0; i < header.size(); i++) {
                String h = header.get(i) == null ? "" : header.get(i).strip();
                if (!h.isEmpty()) idx.putIfAbsent(h, i);
            }
            Integer date = idx.get("日付"), product = idx.get("品名"), net = idx.get("正味重量"), amount = idx.get("金額計");
            if (date == null || product == null || net == null || amount == null) return null;
            Integer company = idx.get("会社名");
            if (company == null && idx.containsKey("列1")) company = idx.get("列1") + 1;
            return new Columns(date, product, idx.getOrDefault("空車重量", -1), idx.getOrDefault("総重量", -1),
                    idx.getOrDefault("ダスト引き", -1), net, idx.getOrDefault("単価(税抜き)", -1),
                    idx.getOrDefault("単価(税込み)", -1), amount, company == null ? -1 : company);
        }

        /** 日付が空で金額も空か 0 の行は null（空行・数式だけ残った行を含む）。 */
        LedgerRow parse(String sheet, RowInput r) {
            List<String> c = r.cells() == null ? List.of() : r.cells();
            String dateText = cell(c, date);
            BigDecimal amt = number(cell(c, amount));
            if (dateText.isEmpty() && (amt == null || amt.signum() == 0)) return null;
            LedgerRow base = new LedgerRow(sheet, r.rowNumber(), null, null, text(c, product), text(c, company),
                    number(cell(c, empty)), number(cell(c, gross)), number(cell(c, dust)),
                    scale(number(cell(c, net)), 2), scale(number(cell(c, priceEx)), 2),
                    scale(number(cell(c, priceIn)), 2), scale(amt, 0), Status.COUNTED, null, false);
            if (dateText.isEmpty()) return base.with(Status.NEEDS_REVIEW, "日付が無い");
            LocalDate d = parseDate(dateText);
            if (d == null) return base.with(Status.NEEDS_REVIEW, "日付が読めない（" + dateText + "）");
            return new LedgerRow(sheet, r.rowNumber(), d, d, base.productName(), base.company(), base.emptyWeight(),
                    base.grossWeight(), base.dust(), base.netWeight(), base.unitPriceExTax(), base.unitPriceInTax(),
                    base.amount(), Status.COUNTED, null, false);
        }

        private static String cell(List<String> c, int i) {
            if (i < 0 || i >= c.size() || c.get(i) == null) return "";
            return c.get(i).strip();
        }

        private static String text(List<String> c, int i) {
            String s = cell(c, i);
            return s.isEmpty() ? null : s;
        }
    }

    private static BigDecimal number(String s) {
        if (s == null || s.isEmpty()) return null;
        try {
            return new BigDecimal(s.replace(",", ""));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static BigDecimal scale(BigDecimal v, int scale) {
        return v == null ? null : v.setScale(scale, RoundingMode.HALF_UP);
    }

    /** Excel のシリアル値（1900 年方式）か「2026/10/01」「2026-10-01」。 */
    static LocalDate parseDate(String s) {
        BigDecimal serial = number(s);
        if (serial != null) {
            long days = serial.setScale(0, RoundingMode.FLOOR).longValueExact();
            return days > 0 && days < 2958466 ? EXCEL_EPOCH.plusDays(days) : null;
        }
        String head = s.length() > 10 ? s.substring(0, 10).strip() : s;
        for (DateTimeFormatter f : TEXT_DATES) {
            try {
                return LocalDate.parse(head, f);
            } catch (DateTimeParseException ignored) {
                // 次の形を試す
            }
        }
        return null;
    }

    /** 採用した行の月ごとの合計（月報と予覧の表）。 */
    public record MonthTotal(YearMonth month, String sheet, int rows, BigDecimal netWeight, BigDecimal amount) {}

    public static List<MonthTotal> monthTotals(List<LedgerRow> rows) {
        Map<YearMonth, MonthTotal> out = new TreeMap<>();
        for (LedgerRow r : rows) {
            if (r.status() != Status.COUNTED) continue;
            YearMonth m = YearMonth.from(r.transactionDate());
            MonthTotal t = out.get(m);
            out.put(m, t == null
                    ? new MonthTotal(m, r.sheet(), 1, r.netWeight(), r.amount())
                    : new MonthTotal(m, t.sheet(), t.rows() + 1, t.netWeight().add(r.netWeight()), t.amount().add(r.amount())));
        }
        return new ArrayList<>(out.values());
    }

    /** 採用した月の並び（予覧の「期間」）。 */
    public static TreeSet<YearMonth> countedMonths(List<LedgerRow> rows) {
        TreeSet<YearMonth> out = new TreeSet<>();
        for (LedgerRow r : rows) if (r.status() == Status.COUNTED) out.add(YearMonth.from(r.transactionDate()));
        return out;
    }

    private static BigDecimal strip(BigDecimal v) {
        return v == null ? null : v.stripTrailingZeros();
    }
}
