package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 演示套件の移行（*__demo_kit_company_lines.sql）は、それまでコードに書いてあった会社の行を
 * company_settings へ<b>1 字も変えずに</b>移す。ここが 1 字でもずれると本番の法定台帳 PDF の頁脚・
 * 行情メール・税理士資料が黙って変わる（A 審 #53 N2）。期待値は移行前の
 * LegalLedgerPdfService.footerNote / TaxReportService.DEFAULT_COMPANY_NAME の文字列そのもの。
 * 番号は規則 A で振り直されるので、ファイルは名前の後ろ半分で探す。
 */
@DisplayName("演示套件の移行: 会社の行の回填は移行前のコードの文字列と 1 字も違わない")
class DemoKitCompanyLinesBackfillPinTest {

    static final String FOOTER = "仁和商事株式会社　古物商 第4527400019742号／特定金属くず買受業 神奈川県公安委員会 第45260017号";
    static final String BRAND = "仁和商事";

    @Test
    void backfillLiteralsArePinned() throws IOException {
        List<Path> found;
        try (Stream<Path> s = Files.list(Path.of("src/main/resources/db/migration"))) {
            found = s.filter(p -> p.getFileName().toString().endsWith("__demo_kit_company_lines.sql")).toList();
        }
        assertThat(found).as("移行ファイルがちょうど 1 本見つかる（母数）").hasSize(1);
        String sql = Files.readString(found.get(0), StandardCharsets.UTF_8);

        assertThat(sql).contains("SET legal_ledger_footer = '" + FOOTER + "',");
        assertThat(sql).contains("report_brand_name   = '" + BRAND + "';");
    }
}
