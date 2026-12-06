package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.LedgerRow;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Result;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Status;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * 規則を当てた結果を、取込用の 1 本の SQL（1 トランザクション）にする。発布担当が本番へ流す。
 * 同じファイル（sha256）が既に入っていれば UNIQUE で全体が止まる。取り消しは imports の 1 行を DELETE（rows は CASCADE）。
 */
public final class ExcelSaleLedgerSql {

    private ExcelSaleLedgerSql() {}

    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");

    public static String render(String fileName, String sha256, Result result, String importedBy) {
        if (sha256 == null || !SHA256.matcher(sha256).matches()) throw new IllegalArgumentException("sha256 は 16 進 64 桁");
        int counted = 0, excluded = 0, review = 0;
        BigDecimal amount = BigDecimal.ZERO;
        for (LedgerRow r : result.rows()) {
            switch (r.status()) {
                case COUNTED -> { counted++; amount = amount.add(r.amount()); }
                case EXCLUDED -> excluded++;
                case NEEDS_REVIEW -> review++;
            }
        }
        TreeSet<YearMonth> months = ExcelSaleLedgerRules.countedMonths(result.rows());
        String importId = "(SELECT id FROM excel_sale_ledger_imports WHERE file_sha256 = " + q(sha256) + ")";

        StringBuilder sql = new StringBuilder();
        sql.append("-- 売鉄記録 Excel の取込（").append(fileName).append("）。生成: ExcelSaleLedgerSql。git に載せない。\n");
        sql.append("-- 取り消し: DELETE FROM excel_sale_ledger_imports WHERE file_sha256 = ").append(q(sha256)).append(";\n");
        sql.append("BEGIN;\n");
        sql.append("INSERT INTO excel_sale_ledger_imports (file_name, file_sha256, counted_rows, excluded_rows, review_rows, ")
                .append("month_from, month_to, counted_amount, imported_by, imported_at) VALUES (")
                .append(q(fileName)).append(", ").append(q(sha256)).append(", ")
                .append(counted).append(", ").append(excluded).append(", ").append(review).append(", ")
                .append(months.isEmpty() ? "NULL" : q(months.first().atDay(1))).append(", ")
                .append(months.isEmpty() ? "NULL" : q(months.last().atDay(1))).append(", ")
                .append(amount.toPlainString()).append(", ").append(q(importedBy))
                .append(", (now() AT TIME ZONE 'Asia/Tokyo'));\n");
        int i = 0;
        for (LedgerRow r : result.rows()) {
            if (i % 500 == 0) {
                if (i > 0) sql.append(";\n");
                sql.append("INSERT INTO excel_sale_ledger_rows (import_id, sheet_name, excel_row, transaction_date, ")
                        .append("original_date, product_name, company_name, empty_weight, gross_weight, dust_weight, ")
                        .append("net_weight, unit_price_ex_tax, unit_price_in_tax, amount, status, reason, year_corrected) VALUES\n");
            } else {
                sql.append(",\n");
            }
            sql.append("(").append(importId).append(", ").append(q(r.sheet())).append(", ").append(r.rowNumber())
                    .append(", ").append(q(r.transactionDate())).append(", ").append(q(r.originalDate()))
                    .append(", ").append(q(r.productName())).append(", ").append(q(r.company()))
                    .append(", ").append(n(r.emptyWeight())).append(", ").append(n(r.grossWeight()))
                    .append(", ").append(n(r.dust())).append(", ").append(n(r.netWeight()))
                    .append(", ").append(n(r.unitPriceExTax())).append(", ").append(n(r.unitPriceInTax()))
                    .append(", ").append(n(r.amount())).append(", ").append(q(r.status().name()))
                    .append(", ").append(q(r.reason())).append(", ").append(r.yearCorrected()).append(")");
            i++;
        }
        if (i > 0) sql.append(";\n");
        // 流した直後に数が合っているかを同じトランザクションの中で確かめる（合わなければ全部取り消し）
        sql.append("DO $$ BEGIN IF (SELECT COUNT(*) FROM excel_sale_ledger_rows WHERE import_id = ").append(importId)
                .append(") <> ").append(result.rows().size())
                .append(" OR (SELECT COALESCE(SUM(amount),0) FROM excel_sale_ledger_rows WHERE import_id = ").append(importId)
                .append(" AND status = 'COUNTED') <> ").append(amount.toPlainString())
                .append(" THEN RAISE EXCEPTION 'excel_sale_ledger: 行数か金額が合わない'; END IF; END $$;\n");
        sql.append("COMMIT;\n");
        return sql.toString();
    }

    static String q(String s) {
        return s == null ? "NULL" : "'" + s.replace("'", "''") + "'";
    }

    private static String q(LocalDate d) {
        return d == null ? "NULL" : "DATE '" + d + "'";
    }

    private static String n(BigDecimal v) {
        return v == null ? "NULL" : v.toPlainString();
    }

    /** 状態ごとの行数（報告と照合用）。 */
    public static long count(Result r, Status s) {
        return r.rows().stream().filter(x -> x.status() == s).count();
    }
}
