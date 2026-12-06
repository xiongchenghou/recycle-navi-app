package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.SlipTestScope;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 法定台帳（本人確認記録）とその書き出しにテストの伝票を出さない（大王 2026-09-27 朝の問答卡）。
 *
 * <p>外す場所は {@link LegalLedgerPdfService#where} 1 か所。ここは「その where を<b>通らない</b>読み口が
 * 増えていないか」と「where が外しているか」を見る。中身の確認は実 DB の
 * {@code LegalLedgerExportIntegrationTest#testSlipsStayOutOfTheLegalLedger}。</p>
 */
@DisplayName("法定台帳のテスト除外の守衛")
class LegalLedgerTestScopeGuardTest {

    private static final List<Path> READERS = List.of(
            Path.of("src/main/java/com/scrapmetalrecycling/service/LegalLedgerPdfService.java"),
            Path.of("src/main/java/com/scrapmetalrecycling/service/LegalLedgerExportService.java"));

    @Test
    @DisplayName("共有の where はテストの伝票を外す")
    void sharedWhereExcludesTestSlips() {
        LegalLedgerPdfService.Criteria all = new LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null);
        assertThat(LegalLedgerPdfService.where(all, new ArrayList<>())).contains(SlipTestScope.LEDGER_NOT_TEST);
    }

    @Test
    @DisplayName("🔴 台帳の頁・印刷・書き出しの読み口は全部、共有の where を通る（通らない新しい SQL はここで落ちる）")
    void everyLedgerReadGoesThroughTheSharedWhere() throws Exception {
        int seen = 0;
        List<String> bypass = new ArrayList<>();
        for (Path p : READERS) {
            String src = Files.readString(p).replaceAll("\"\\s*\\+\\s*\"", "").replaceAll("\"\\s*\\+\\s*", " ");
            for (int i = src.indexOf("FROM slip_legal_ledger "); i >= 0; i = src.indexOf("FROM slip_legal_ledger ", i + 1)) {
                seen++;
                String next = src.substring(i, Math.min(src.length(), i + 90));
                if (!next.contains("where(")) bypass.add(p.getFileName() + ": " + next.replace('\n', ' '));
            }
        }
        assertThat(seen).as("陽性対照: 読み口を実際に拾っている").isGreaterThanOrEqualTo(10);
        assertThat(bypass).as("LegalLedgerPdfService.where(...) を通すこと").isEmpty();
    }
}
