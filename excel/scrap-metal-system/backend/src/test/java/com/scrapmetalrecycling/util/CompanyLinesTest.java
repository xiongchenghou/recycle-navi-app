package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会社の行（V237〔仮番〕・演示套件）。本番の出力が 1 字も変わらないことを、
 * <b>以前コードに書いてあった文字列そのもの</b>と突き合わせて固定する。
 */
@DisplayName("CompanyLines 会社の行は company_settings だけから")
class CompanyLinesTest {

    /** 2026-12-09 まで LegalLedgerPdfService.footerNote に書いてあった会社の行（そのまま写し） */
    private static final String OLD_FOOTER =
            "仁和商事株式会社　古物商 第4527400019742号／特定金属くず買受業 神奈川県公安委員会 第45260017号";

    @Test
    void 本番の既存行はV237が入れた文字列がそのまま出る() throws Exception {
        String sql = Files.readString(Path.of("src/main/resources/db/migration/V237__demo_kit_company_lines.sql"),
                StandardCharsets.UTF_8);
        assertThat(sql).contains("legal_ledger_footer = '" + OLD_FOOTER + "'");
        assertThat(sql).contains("report_brand_name   = '仁和商事'");
        assertThat(CompanyLines.legalLedgerFooter(OLD_FOOTER, "何でも", "x", "y")).isEqualTo(OLD_FOOTER);
        assertThat(CompanyLines.brandName("仁和商事", "仁和商事株式会社")).isEqualTo("仁和商事");
    }

    @Test
    void 頁脚の行が無ければ社名と2つの番号から組む() {
        assertThat(CompanyLines.legalLedgerFooter(null, "デモ金属株式会社", "第000000000000号", "見本県公安委員会 第00000000号"))
                .isEqualTo("デモ金属株式会社　古物商 第000000000000号／特定金属くず買受業 見本県公安委員会 第00000000号");
        assertThat(CompanyLines.legalLedgerFooter(" ", "デモ金属株式会社", null, null)).isEqualTo("デモ金属株式会社");
        assertThat(CompanyLines.legalLedgerFooter(null, null, null, "第1号")).isEqualTo("会社名未設定　特定金属くず買受業 第1号");
    }

    @Test
    void 短い名前は設定_社名_未設定の順() {
        assertThat(CompanyLines.brandName(null, "デモ金属株式会社")).isEqualTo("デモ金属株式会社");
        assertThat(CompanyLines.brandName("", " ")).isEqualTo("会社名未設定");
    }

    @Test
    void コードに店の名前が残っていない() throws Exception {
        for (String f : new String[]{
                "src/main/java/com/scrapmetalrecycling/service/LegalLedgerPdfService.java",
                "src/main/java/com/scrapmetalrecycling/service/TaxReportService.java",
                "src/main/java/com/scrapmetalrecycling/util/MetalMarketReportEmail.java"}) {
            String src = Files.readString(Path.of(f), StandardCharsets.UTF_8);
            assertThat(src.length()).as(f + " を読めた").isGreaterThan(1000);
            assertThat(src).as(f).doesNotContain("仁和").doesNotContain("4527400019742").doesNotContain("45260017");
        }
    }
}
