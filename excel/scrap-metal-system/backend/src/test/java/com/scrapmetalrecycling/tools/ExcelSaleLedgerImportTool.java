package com.scrapmetalrecycling.tools;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.CopyDiff;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.LedgerRow;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.MonthTotal;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Result;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.RowInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.SheetInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.SheetSummary;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Status;
import com.scrapmetalrecycling.util.ExcelSaleLedgerSql;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import java.io.File;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 一度きりの道具（テストではない）：売鉄記録 Excel のセル JSON から取込 SQL と照合報告を作る。
 * <pre>
 * mvn test -Dtest=ExcelSaleLedgerImportTool -Dexcel.ledger.cells=cells.json -Dexcel.ledger.out=出力フォルダ
 * </pre>
 * 出力は git に載せない（買手の会社名が入る）。手順は docs/DESIGN-excel-sale-ledger-import-2026-10-23.md。
 */
@EnabledIfSystemProperty(named = "excel.ledger.cells", matches = ".+")
class ExcelSaleLedgerImportTool {

    @Test
    void generate() throws Exception {
        JsonNode root = new ObjectMapper().readTree(new File(System.getProperty("excel.ledger.cells")));
        Path out = Path.of(System.getProperty("excel.ledger.out", "."));
        List<SheetInput> sheets = new ArrayList<>();
        for (JsonNode s : root.get("sheets")) {
            List<RowInput> rows = new ArrayList<>();
            for (JsonNode r : s.get("rows")) {
                List<String> cells = new ArrayList<>();
                r.get("cells").forEach(c -> cells.add(c.asText()));
                rows.add(new RowInput(r.get("rowNumber").asInt(), cells));
            }
            sheets.add(new SheetInput(s.get("name").asText(), rows));
        }
        Result result = ExcelSaleLedgerRules.apply(sheets);
        String file = root.get("fileName").asText();
        String sha = root.get("sha256").asText();
        Files.writeString(out.resolve("excel-sale-ledger-import.sql"),
                ExcelSaleLedgerSql.render(file, sha, result, "claude-1.2"), StandardCharsets.UTF_8);
        Files.writeString(out.resolve("excel-sale-ledger-report.md"), report(file, sha, result), StandardCharsets.UTF_8);
    }

    private static String report(String file, String sha, Result r) {
        StringBuilder b = new StringBuilder();
        List<MonthTotal> months = ExcelSaleLedgerRules.monthTotals(r.rows());
        BigDecimal amount = months.stream().map(MonthTotal::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal weight = months.stream().map(MonthTotal::netWeight).reduce(BigDecimal.ZERO, BigDecimal::add);
        b.append("# 売鉄記録 Excel 取込 照合報告\n\n");
        b.append("- ファイル: ").append(file).append("\n- sha256: ").append(sha).append("\n");
        b.append("- 期間: ").append(months.isEmpty() ? "—" : months.get(0).month() + "〜" + months.get(months.size() - 1).month())
                .append("（").append(months.size()).append(" か月）\n");
        b.append("- 採用 ").append(ExcelSaleLedgerSql.count(r, Status.COUNTED)).append(" 行・正味 ").append(weight.toPlainString())
                .append(" kg・税込 ¥").append(String.format("%,d", amount.longValueExact())).append("\n");
        b.append("- 除外 ").append(ExcelSaleLedgerSql.count(r, Status.EXCLUDED)).append(" 行・要確認（数えない）")
                .append(ExcelSaleLedgerSql.count(r, Status.NEEDS_REVIEW)).append(" 行・空行 ").append(r.blankRows()).append(" 行\n");
        b.append("- 書き込む行（全状態）: ").append(r.rows().size()).append("\n\n");

        b.append("## sheet\n\n| sheet | 読む | 期間 | 日付のある行 | 理由 |\n|---|---|---|---|---|\n");
        for (SheetSummary s : r.sheets()) {
            b.append("| ").append(s.name()).append(" | ").append(s.read() ? "○" : "×").append(" | ")
                    .append(s.rangeFrom() == null ? "" : s.rangeFrom() + "〜" + s.rangeTo()).append(" | ")
                    .append(s.datedRows()).append(" | ").append(s.note() == null ? "" : s.note()).append(" |\n");
        }
        b.append("\n## 月別（採用行）\n\n| 月 | sheet | 行 | 正味 kg | 税込 円 |\n|---|---|---|---|---|\n");
        for (MonthTotal m : months) {
            b.append("| ").append(m.month()).append(" | ").append(m.sheet()).append(" | ").append(m.rows()).append(" | ")
                    .append(m.netWeight().toPlainString()).append(" | ").append(String.format("%,d", m.amount().longValueExact())).append(" |\n");
        }
        b.append("\n## 写しと採用 sheet の差\n\n");
        if (r.copyDiffs().isEmpty()) b.append("なし\n");
        for (CopyDiff d : r.copyDiffs()) {
            b.append("- ").append(d.month()).append("：").append(d.sheet()).append(" は ").append(d.chosenSheet())
                    .append(" より 行 ").append(d.rowDiff()).append("・金額 ").append(d.amountDiff().toPlainString()).append(" 円\n");
        }
        b.append("\n## 要確認（数えない）\n\n| sheet | 行 | 日付 | 品名 | 会社 | 正味 | 金額 | 理由 |\n|---|---|---|---|---|---|---|---|\n");
        rowsOf(b, r, Status.NEEDS_REVIEW);
        b.append("\n## 年を補正した行（数える）\n\n| sheet | 行 | 日付 | 品名 | 会社 | 正味 | 金額 | 理由 |\n|---|---|---|---|---|---|---|---|\n");
        for (LedgerRow x : r.rows()) if (x.yearCorrected()) line(b, x);
        b.append("\n## 除外の理由別\n\n");
        Map<String, Integer> byReason = new TreeMap<>();
        for (LedgerRow x : r.rows()) {
            if (x.status() != Status.EXCLUDED) continue;
            byReason.merge(x.reason(), 1, Integer::sum);
        }
        byReason.forEach((k, v) -> b.append("- ").append(k).append("：").append(v).append(" 行\n"));
        b.append("\n### 期間外・範囲外（写し以外）\n\n| sheet | 行 | 日付 | 品名 | 会社 | 正味 | 金額 | 理由 |\n|---|---|---|---|---|---|---|---|\n");
        for (LedgerRow x : r.rows()) if (x.status() == Status.EXCLUDED && !x.reason().startsWith("写し")) line(b, x);
        return b.toString();
    }

    private static void rowsOf(StringBuilder b, Result r, Status s) {
        for (LedgerRow x : r.rows()) if (x.status() == s) line(b, x);
    }

    private static void line(StringBuilder b, LedgerRow x) {
        b.append("| ").append(x.sheet()).append(" | ").append(x.rowNumber()).append(" | ")
                .append(x.originalDate() == null ? "" : x.originalDate()).append(x.yearCorrected() ? "→" + x.transactionDate() : "")
                .append(" | ").append(x.productName()).append(" | ").append(x.company()).append(" | ")
                .append(x.netWeight() == null ? "" : x.netWeight().toPlainString()).append(" | ")
                .append(x.amount() == null ? "" : x.amount().toPlainString()).append(" | ").append(x.reason()).append(" |\n");
    }
}
