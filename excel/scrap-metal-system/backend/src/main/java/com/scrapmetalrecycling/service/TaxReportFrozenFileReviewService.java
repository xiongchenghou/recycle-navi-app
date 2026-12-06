package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Persisted tax-report CSV reader. It never reconstructs rows from live business tables. */
@Service
public class TaxReportFrozenFileReviewService {

    private static final Set<String> REVIEWABLE_TYPES = Set.of("PURCHASE", "SALES", "EXPENSE");
    private static final int MAX_PAGE_SIZE = 200;

    public record BusinessSummary(String fileType, int rowCount, Integer shipmentCount,
                                  int detailRowCount, long totalAmount,
                                  long totalDebit, long totalCredit,
                                  BigDecimal totalNetWeightKg, Long openingBalance,
                                  long closingBalance, QuantityBreakdownDTO quantityBreakdown) {
    }

    public record ColumnDescriptor(String key, String label, int index) {
    }

    public record ParsedFile(String fileType, List<String> headers, List<ColumnDescriptor> columns,
                             List<List<String>> rows,
                             BusinessSummary summary) {
    }

    public record Page(List<String> headers, List<ColumnDescriptor> columns, List<List<String>> rows,
                       int page, int size,
                       long totalElements, int totalPages) {
    }

    private static final List<ColumnDescriptor> LEGACY_PURCHASE_COLUMNS = columns(
                    "year:年", "month:月", "day:日", "description:摘要", "debit:借方金額",
                    "credit:貸方金額", "balance:差引残高", "flag:区分", "extra1:予備1", "extra2:予備2");
    /**
     * 便6 E-3 より前に凍結された拡張版（13 列）。
     *
     * <p>🔴 <b>この 13 列はここに文字列で凍結する</b> —— 生成器の定数から導いてはいけない。
     * あちらは列が増える側で、導いた瞬間に<b>本番に保存済みの古いレポートが読めなくなる</b>
     * （凍結ファイルの復核は「出した当時の紙を再現する」ためのもので、
     * 今の形に合わせて読み替えたら意味が無い）。</p>
     */
    private static final String PRE_E3_PURCHASE_HEADER =
            TaxReportCsvGenerator.PURCHASE_HEADER + ",支払条件,登録確認状況,登録番号";
    private static final List<ColumnDescriptor> PRE_E3_PURCHASE_COLUMNS = columns(
                    "year:年", "month:月", "day:日", "description:摘要", "debit:借方金額",
                    "credit:貸方金額", "balance:差引残高", "flag:区分", "extra1:予備1", "extra2:予備2",
                    "paymentTerms:支払条件", "invoiceStatus:登録確認状況", "invoiceNumber:登録番号");
    /** 便6 E-3（裁定 11-1）以降の 20 列。先頭 13 列は上と一字も違わない */
    private static final List<ColumnDescriptor> EXTENDED_PURCHASE_COLUMNS = columns(
                    "year:年", "month:月", "day:日", "description:摘要", "debit:借方金額",
                    "credit:貸方金額", "balance:差引残高", "flag:区分", "extra1:予備1", "extra2:予備2",
                    "paymentTerms:支払条件", "invoiceStatus:登録確認状況", "invoiceNumber:登録番号",
                    "customerName:氏名又は名称", "customerPostalCode:郵便番号",
                    "customerAddress:住所又は所在地", "customerPhone:電話番号",
                    "customerOccupation:職業", "customerKind:顧客区分",
                    "infoProvision:情報提供状況");
    private static final Map<String, List<ColumnDescriptor>> COLUMNS = Map.of(
            "PURCHASE", LEGACY_PURCHASE_COLUMNS,
            "SALES", columns(
                    "date:日付", "itemName:品名", "tareWeight:空車重量", "grossWeight:総重量",
                    "weight:重量", "dustDeduction:ダスト引き", "netWeight:正味重量",
                    "unitPriceExcl:単価(税抜き)", "unitPriceIncl:単価(税込み)", "totalAmount:金額計",
                    "marker:列1", "customerName:得意先", "note:備考"),   // 6 月分の旧表頭（第 12・13 列が空）。新表頭は SALES_COLUMNS_NAMED
            "EXPENSE", columns(
                    "year:年", "month:月", "day:日", "description:摘要", "debit:借方金額",
                    "credit:貸方金額", "balance:差引残高", "extra1:予備1", "extra2:予備2",
                    "extra3:予備3", "extra4:予備4", "extra5:予備5", "extra6:予備6", "extra7:予備7",
                    "extra8:予備8", "extra9:予備9"));
    /** 売上の新表頭（第 12 列「会社名」・第 13 列「車両番号」）。件数は旧と同じ 13 列 */
    private static final List<ColumnDescriptor> SALES_COLUMNS_NAMED = columns(
            "date:日付", "itemName:品名", "tareWeight:空車重量", "grossWeight:総重量",
            "weight:重量", "dustDeduction:ダスト引き", "netWeight:正味重量",
            "unitPriceExcl:単価(税抜き)", "unitPriceIncl:単価(税込み)", "totalAmount:金額計",
            "marker:列1", "customerName:会社名", "note:車両番号");
    private static final List<String> SALES_HEADERS_NAMED = fields(TaxReportCsvGenerator.SALES_HEADER);
    private static final Map<String, List<String>> EXPECTED_HEADERS = Map.of(
            "PURCHASE", fields(TaxReportCsvGenerator.PURCHASE_HEADER),
            "SALES", fields(TaxReportCsvGenerator.SALES_HEADER_LEGACY),
            "EXPENSE", fields(TaxReportCsvGenerator.EXPENSE_HEADER));
    private static final List<String> EXTENDED_PURCHASE_HEADERS =
            fields(TaxReportCsvGenerator.PURCHASE_EXTENDED_HEADER);
    private static final List<String> PRE_E3_PURCHASE_HEADERS = fields(PRE_E3_PURCHASE_HEADER);
    /** 便6 E-3 より前の期首行（13 列）。⚠️ 是も凍結する —— 見落とすと古いレポートの
     *  期首行が<b>説明の付かない空行</b>としてレビュー画面に並ぶ */
    private static final List<String> PRE_E3_PURCHASE_BALANCE_SEED =
            fields(TaxReportCsvGenerator.PURCHASE_OPENING_LINE + ",,,");
    private static final List<String> STANDARD_PURCHASE_BALANCE_SEED =
            fields(TaxReportCsvGenerator.PURCHASE_OPENING_LINE);
    private static final List<String> EXTENDED_PURCHASE_BALANCE_SEED =
            fields(TaxReportCsvGenerator.PURCHASE_EXTENDED_OPENING_LINE);

    public ParsedFile parse(String fileType, byte[] content) {
        String type = normalizeType(fileType);
        String text = decode(content);
        if (text.isEmpty()) {
            return new ParsedFile(type, List.of(), COLUMNS.get(type), List.of(), emptySummary(type));
        }

        String[] lines = text.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        List<String> headers = fields(lines[0]);
        /* 仕入は<b>3 つの形</b>が在りうる（どれも本番に実在する）:
             ① 旧 10 列（Excel 由来の黄金サンプル）
             ② 13 列（V86/V87 の支払条件・登録番号）
             ③ 20 列（便6 E-3 の客 7 欄）
           🔴 古い方を読めなくしない —— 凍結ファイルの復核は「出した当時の紙」を再現する物。 */
        List<ColumnDescriptor> columns = COLUMNS.get(type);
        if ("PURCHASE".equals(type)) {
            if (headers.equals(EXTENDED_PURCHASE_HEADERS)) columns = EXTENDED_PURCHASE_COLUMNS;
            else if (headers.equals(PRE_E3_PURCHASE_HEADERS)) columns = PRE_E3_PURCHASE_COLUMNS;
        }
        if ("SALES".equals(type) && headers.equals(SALES_HEADERS_NAMED)) columns = SALES_COLUMNS_NAMED;
        if (!headers.equals(EXPECTED_HEADERS.get(type))
                && !("SALES".equals(type) && headers.equals(SALES_HEADERS_NAMED))
                && !("PURCHASE".equals(type)
                     && (headers.equals(EXTENDED_PURCHASE_HEADERS)
                         || headers.equals(PRE_E3_PURCHASE_HEADERS)))) {
            throw malformed(type, 1, "ヘッダーが想定と一致しません");
        }
        validateWidth(type, 1, headers, columns.size());
        List<List<String>> rows = new ArrayList<>();
        for (int i = 1; i < lines.length; i++) {
            if (i == lines.length - 1 && lines[i].isEmpty()) {
                continue;
            }
            List<String> row = fields(lines[i]);
            validateWidth(type, i + 1, row, columns.size());
            if (row.stream().anyMatch(value -> !value.isBlank()) && !isStandardPurchaseBalanceSeed(type, row)) {
                rows.add(row);
            }
        }
        return new ParsedFile(type, List.copyOf(headers), columns, List.copyOf(rows), summarize(type, rows));
    }

    public Page page(ParsedFile parsed, String query, int requestedPage, int requestedSize) {
        if (requestedPage < 0) {
            throw new IllegalArgumentException("page は0以上で指定してください");
        }
        int size = Math.max(1, Math.min(requestedSize, MAX_PAGE_SIZE));
        String needle = query == null ? "" : query.strip().toLowerCase(Locale.ROOT);
        List<List<String>> matched = needle.isEmpty() ? parsed.rows() : parsed.rows().stream()
                .filter(row -> row.stream().anyMatch(value -> value.toLowerCase(Locale.ROOT).contains(needle)))
                .toList();
        int from = (int) Math.min((long) requestedPage * size, matched.size());
        int to = Math.min(from + size, matched.size());
        int totalPages = matched.isEmpty() ? 0 : (matched.size() + size - 1) / size;
        return new Page(parsed.headers(), parsed.columns(), List.copyOf(matched.subList(from, to)), requestedPage, size,
                matched.size(), totalPages);
    }

    private static BusinessSummary summarize(String type, List<List<String>> rows) {
        int rowCount = 0;
        long totalAmount = 0L;
        long totalDebit = 0L;
        long totalCredit = 0L;
        BigDecimal totalNetWeight = BigDecimal.ZERO;
        Map<String, BigDecimal> quantities = new java.util.TreeMap<>();
        long unknownUnitRows = 0;
        Long openingBalance = null;
        long closingBalance = 0L;

        for (List<String> row : rows) {
            boolean businessRow = hasDate(row);
            if (businessRow) {
                rowCount++;
            }
            if ("PURCHASE".equals(type)) {
                if (businessRow) {
                    totalAmount += longValue(row, 5);
                }
                closingBalance = longValue(row, 6);
            } else if ("SALES".equals(type)) {
                if (businessRow) {
                    BigDecimal quantity = decimalValue(row, 6);
                    String unit = salesUnit(row);
                    if (unit == null) {
                        if (quantity.compareTo(BigDecimal.ZERO) != 0) unknownUnitRows++;
                    } else {
                        quantities.merge(unit, quantity, BigDecimal::add);
                        if ("kg".equals(unit)) totalNetWeight = totalNetWeight.add(quantity);
                    }
                    totalAmount += longValue(row, 9);
                }
            } else if ("EXPENSE".equals(type)) {
                if (businessRow) {
                    totalDebit += longValue(row, 4);
                    totalCredit += longValue(row, 5);
                } else if (openingBalance == null && value(row, 3).contains("繰")) {
                    openingBalance = longValue(row, 6);
                }
                closingBalance = longValue(row, 6);
            }
        }
        QuantityBreakdownDTO breakdown = new QuantityBreakdownDTO(
                quantities.entrySet().stream()
                        .map(entry -> new QuantityBreakdownDTO.Quantity(entry.getKey(), entry.getValue()))
                        .toList(), unknownUnitRows, 0);
        return new BusinessSummary(type, rowCount, null, rowCount,
                totalAmount, totalDebit, totalCredit, totalNetWeight, openingBalance, closingBalance, breakdown);
    }

    /** Old rows put kg only on gross/weight; new non-kg rows also carry it on net weight. */
    private static String salesUnit(List<String> row) {
        for (int index : new int[]{6, 4, 3, 2}) {
            String value = value(row, index).strip();
            if (value.endsWith(" kg")) return "kg";
            int separator = value.lastIndexOf(' ');
            if (separator > 0 && separator + 1 < value.length()) {
                String suffix = value.substring(separator + 1).strip();
                if (!suffix.isEmpty() && !suffix.matches("[0-9+\\-.]+")) {
                    return "単位不明".equals(suffix) ? null : suffix;
                }
            }
        }
        return null;
    }

    private static boolean hasDate(List<String> row) {
        return value(row, 0).strip().length() > 0
                || value(row, 1).strip().length() > 0
                || value(row, 2).strip().length() > 0;
    }

    private static boolean isStandardPurchaseBalanceSeed(String type, List<String> row) {
        // The purchase CSV starts with a balance seed row used by the legacy file format.
        // It is not a business record and would otherwise appear as an unexplained blank row.
        return "PURCHASE".equals(type)
                && (row.equals(STANDARD_PURCHASE_BALANCE_SEED)
                || row.equals(EXTENDED_PURCHASE_BALANCE_SEED)
                || row.equals(PRE_E3_PURCHASE_BALANCE_SEED));
    }

    private static long longValue(List<String> row, int index) {
        return decimalValue(row, index).longValue();
    }

    private static BigDecimal decimalValue(List<String> row, int index) {
        String normalized = value(row, index).replaceAll("[^0-9+\\-.]", "");
        if (normalized.isEmpty() || "+".equals(normalized) || "-".equals(normalized)
                || ".".equals(normalized)) {
            return BigDecimal.ZERO;
        }
        try {
            return new BigDecimal(normalized);
        } catch (NumberFormatException ignored) {
            return BigDecimal.ZERO;
        }
    }

    private static String value(List<String> row, int index) {
        return index < row.size() ? row.get(index) : "";
    }

    private static List<String> fields(String line) {
        return List.of(line.split(",", -1));
    }

    private static String decode(byte[] content) {
        if (content == null || content.length == 0) {
            return "";
        }
        String text = new String(content, StandardCharsets.UTF_8);
        return text.startsWith("\ufeff") ? text.substring(1) : text;
    }

    private static String normalizeType(String fileType) {
        String type = fileType == null ? "" : fileType.toUpperCase(Locale.ROOT);
        if (!REVIEWABLE_TYPES.contains(type)) {
            throw new IllegalArgumentException("レビュー対象外のファイル種別です: " + fileType);
        }
        return type;
    }

    private static BusinessSummary emptySummary(String type) {
        return new BusinessSummary(type, 0, null, 0, 0L, 0L, 0L, BigDecimal.ZERO, null, 0L,
                new QuantityBreakdownDTO(List.of(), 0, 0));
    }

    private static List<ColumnDescriptor> columns(String... definitions) {
        List<ColumnDescriptor> columns = new ArrayList<>(definitions.length);
        for (int i = 0; i < definitions.length; i++) {
            String[] parts = definitions[i].split(":", 2);
            columns.add(new ColumnDescriptor(parts[0], parts[1], i));
        }
        return List.copyOf(columns);
    }

    private static void validateWidth(String type, int lineNumber, List<String> fields, int expected) {
        if (fields.size() != expected) {
            throw malformed(type, lineNumber,
                    "列数が" + fields.size() + "列です（想定" + expected + "列）");
        }
    }

    private static IllegalStateException malformed(String type, int lineNumber, String detail) {
        return new IllegalStateException(type + "の保存済みCSV構造が不正です（"
                + lineNumber + "行目: " + detail + "）");
    }
}
