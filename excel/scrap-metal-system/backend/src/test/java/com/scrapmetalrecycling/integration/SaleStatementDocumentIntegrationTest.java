package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SaleRecordHistoryService;
import com.scrapmetalrecycling.service.SaleStatementDocumentService;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Meta;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Printed;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 売上明細書の版（V208〔仮番〕）を実 DB で。確定前に刷っても何も残らない・確定した数字で初めて刷ると第 1 版・
 * 同じ中身の刷り直しは版を増やさない・直してもう一度確定すると第 2 版・旧い版は写しのまま刷れる・
 * 版の行も結びの行も書き換えられない（trigger）・明細書は伝票を錠しない（裁定 261）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売上明細書の版（実 DB）")
class SaleStatementDocumentIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired SaleStatementDocumentService documents;
    @Autowired SalesInspectionService inspection;
    @Autowired SaleRecordHistoryService history;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 総重量 5200 / 空車 3000 / 引き 20 / 単価 50 の 1 行の売り（外税 10%・合計 ¥119,900）を印刷済みで作る */
    private long printedSale(Customer c, LocalDate date) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("明細書テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(date.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", s.getId());
        return s.getId();
    }

    private long printedSale(Customer c) {
        return printedSale(c, LocalDate.now(JstBusinessDate.ZONE));
    }

    private int version(long slipId) {
        return jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
    }

    private void confirm(long slipId) {
        slipService.confirmSaleRecord(slipId);
        inspection.check(List.of(new SalesInspectionService.SlipRef(slipId, version(slipId))), "admin1");
    }

    /** 総重量だけ変えて直す（確認を外してから） */
    private void correctGross(long slipId, String gross) {
        inspection.uncheck(slipId, "admin1");
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(jdbc.queryForObject("SELECT id FROM slip_items WHERE slip_id=? AND line_no=1", Long.class, slipId));
        l.setProductName("明細書テスト新断");
        l.setGrossWeight(new BigDecimal(gross));
        l.setEmptyWeight(new BigDecimal("3000"));
        l.setDustRate(BigDecimal.ZERO);
        l.setOwnDeduction(new BigDecimal("20"));
        l.setUnitPrice(new BigDecimal("50"));
        l.setPriceTaxMode("EXCL");
        SaleCorrectionRequest r = new SaleCorrectionRequest();
        r.setVersion(version(slipId));
        r.setItems(new ArrayList<>(List.of(l)));
        slipService.correctSaleRecord(slipId, r, "admin1");
    }

    private int rows() {
        return jdbc.queryForObject("SELECT count(*) FROM sale_statement_documents", Integer.class);
    }

    private int rowsOf(long slipId) {
        return jdbc.queryForObject("SELECT count(*) FROM sale_statement_document_slips WHERE slip_id=?", Integer.class, slipId);
    }

    /** 紙の字（空白を落とす・数字と記号だけを見るので字形の揺れは気にしない） */
    private static String text(byte[] pdf) {
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            StringBuilder all = new StringBuilder();
            for (int i = 1; i <= d.getNumberOfPages(); i++) all.append(PdfTextExtractor.getTextFromPage(d.getPage(i)));
            return all.toString().replaceAll("[\\s\\u00A0\\u3000]", "");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    @DisplayName("⭐ 確定前に刷っても版は作らない（何度刷っても 0 行）。伝票は直せるまま")
    void unconfirmedPrintLeavesNothing() {
        Customer c = buyer("明細書 買主A");
        long s = printedSale(c);
        int before = rows();

        Printed p = documents.print(List.of(s), "BUYER", "admin1");
        Printed again = documents.print(List.of(s), "INTERNAL", "admin1");

        assertThat(p.version()).isNull();
        assertThat(p.documentId()).isNull();
        assertThat(p.fileName()).contains("未確定").endsWith(".pdf");
        assertThat(again.fileName()).contains("未確定").contains("社内用");
        assertThat(new String(p.pdf(), 0, 5, java.nio.charset.StandardCharsets.ISO_8859_1)).isEqualTo("%PDF-");
        assertThat(text(p.pdf())).contains("119,900");
        assertThat(rows()).isEqualTo(before);
        assertThat(rowsOf(s)).isZero();
        Map<String, Object> list = documents.list(List.of(s));
        assertThat(list.get("confirmed")).isEqualTo(false);
        assertThat(list.get("currentId")).isNull();
        assertThat((List<?>) list.get("documents")).isEmpty();
        // 明細書は錠しない: 刷った後もそのまま直せる
        correctGross(s, "5210");
    }

    @Test
    @DisplayName("確定した後で売上から外した伝票は「未確定」（確認の印が残っていても版を付けない）")
    void checkedButNotPostedToSalesIsStillADraft() {
        Customer c = buyer("明細書 買主F");
        long s = printedSale(c);
        confirm(s);
        assertThat(slipService.cancelSaleRecord(s).get("status")).isEqualTo("CANCELLED");
        int before = rows();

        Printed p = documents.print(List.of(s), "BUYER", "admin1");

        assertThat(p.version()).isNull();
        assertThat(p.fileName()).contains("未確定");
        assertThat(rows()).isEqualTo(before);
        assertThat(documents.list(List.of(s)).get("confirmed")).isEqualTo(false);
    }

    @Test
    @SuppressWarnings("unchecked")
    @DisplayName("⭐ 確定して刷ると第 1 版・同じ中身の刷り直し（買主用も社内用も）は版を増やさない・直して確定し直すと第 2 版・旧い版は写しのまま刷れる")
    void versionsFollowConfirmedContent() {
        Customer c = buyer("明細書 買主B");
        long s1 = printedSale(c), s2 = printedSale(c);
        confirm(s1);
        confirm(s2);

        Printed v1 = documents.print(List.of(s1, s2), "BUYER", "jimu1");
        assertThat(v1.version()).isEqualTo(1);
        assertThat(v1.fileName()).contains("第1版").doesNotContain("社内用");
        assertThat(text(v1.pdf())).contains("239,800");
        assertThat(rowsOf(s1)).isEqualTo(1);
        assertThat(rowsOf(s2)).isEqualTo(1);

        // 刷り直し: 伝票の並びが逆でも・社内用でも・仕切の片方の伝票からでも、同じ版
        assertThat(documents.print(List.of(s2, s1), "BUYER", "admin1").documentId()).isEqualTo(v1.documentId());
        Printed internal = documents.print(List.of(s1, s2), "INTERNAL", "admin1");
        assertThat(internal.documentId()).isEqualTo(v1.documentId());
        assertThat(internal.fileName()).contains("第1版").contains("社内用");
        assertThat(rowsOf(s1)).isEqualTo(1);
        Map<String, Object> list = documents.list(List.of(s1, s2));
        assertThat(list.get("confirmed")).isEqualTo(true);
        assertThat(list.get("currentId")).isEqualTo(v1.documentId());
        List<Meta> metas = (List<Meta>) list.get("documents");
        assertThat(metas).hasSize(1);
        assertThat(metas.get(0).version()).isEqualTo(1);
        assertThat(metas.get(0).createdBy()).isEqualTo("jimu1");
        assertThat(metas.get(0).totalAmount()).isEqualByComparingTo("239800");
        assertThat(metas.get(0).customerName()).isEqualTo("明細書 買主B");

        // 直す（確認を外す）: いまは未確定。旧い版は残り、「いまの版」は無い
        correctGross(s1, "5300");
        Map<String, Object> open = documents.list(List.of(s1, s2));
        assertThat(open.get("confirmed")).isEqualTo(false);
        assertThat(open.get("currentId")).isNull();
        assertThat((List<Meta>) open.get("documents")).hasSize(1);
        assertThat(documents.print(List.of(s1, s2), "BUYER", "admin1").version()).isNull();
        assertThat(rowsOf(s1)).isEqualTo(1);

        // もう一度確定して刷る: 第 2 版
        inspection.check(List.of(new SalesInspectionService.SlipRef(s1, version(s1))), "admin1");
        Printed v2 = documents.print(List.of(s1, s2), "BUYER", "admin1");
        assertThat(v2.version()).isEqualTo(2);
        assertThat(v2.documentId()).isNotEqualTo(v1.documentId());
        assertThat(v2.fileName()).contains("第2版");
        assertThat(text(v2.pdf())).contains("245,300").doesNotContain("239,800");
        assertThat(documents.list(List.of(s1, s2)).get("currentId")).isEqualTo(v2.documentId());

        // 旧い版は出した時の数字のまま
        Printed old = documents.reprint(v1.documentId());
        assertThat(old.version()).isEqualTo(1);
        assertThat(old.fileName()).isEqualTo(v1.fileName());
        assertThat(text(old.pdf())).contains("239,800").doesNotContain("245,300");
        assertThatThrownBy(() -> documents.reprint(-1)).isInstanceOf(ResourceNotFoundException.class);

        // 経緯に 2 回の出力が残る
        List<Map<String, Object>> events = (List<Map<String, Object>>) history.history(List.of(s1, s2)).get("events");
        assertThat(events.stream().filter(e -> "document".equals(e.get("kind"))).map(e -> e.get("version")).toList())
                .containsExactlyInAnyOrder(1, 2);
        assertThat(events.stream().filter(e -> "document".equals(e.get("kind"))).map(e -> e.get("by")).toList())
                .containsExactlyInAnyOrder("jimu1", "admin1");
    }

    @Test
    @DisplayName("版の行も結びの行も、書き換え・削除できない（DB が止める）")
    void rowsAreImmutable() {
        Customer c = buyer("明細書 買主C");
        long s = printedSale(c);
        confirm(s);
        long id = documents.print(List.of(s), "BUYER", "admin1").documentId();

        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_documents SET total_amount = 1 WHERE id=?", id))
                .hasMessageContaining("書き換え・削除できません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_documents SET snapshot_json = '{}' WHERE id=?", id))
                .hasMessageContaining("書き換え・削除できません");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM sale_statement_document_slips WHERE document_id=?", id))
                .hasMessageContaining("書き換え・削除できません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_document_slips SET slip_id = slip_id + 1 WHERE document_id=?", id))
                .hasMessageContaining("書き換え・削除できません");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM sale_statement_documents WHERE id=?", id))
                .isInstanceOf(Exception.class);
        assertThat(jdbc.queryForObject("SELECT total_amount FROM sale_statement_documents WHERE id=?", BigDecimal.class, id))
                .isEqualByComparingTo("119900");
    }

    @Test
    @DisplayName("混ざった依頼は断る: ほかの買主・違う日・作廃・無い伝票。断っても行は増えない")
    void refusesMixedGroups() {
        Customer a = buyer("明細書 買主D"), b = buyer("明細書 買主E");
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        long sa = printedSale(a), sb = printedSale(b), old = printedSale(a, today.minusDays(1)), dead = printedSale(a);
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", dead);
        // 開単は取引日を「今」で書くので、前の日の伝票は列を直して作る
        jdbc.update("UPDATE slips SET transaction_date = transaction_date - INTERVAL '1 day' WHERE id=?", old);
        int before = rows();

        assertThatThrownBy(() -> documents.print(List.of(sa, sb), "BUYER", "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("ほかの買主");
        assertThatThrownBy(() -> documents.print(List.of(sa, old), "BUYER", "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("日付の違う");
        assertThatThrownBy(() -> documents.print(List.of(sa, dead), "BUYER", "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("作廃済み");
        assertThatThrownBy(() -> documents.print(List.of(sa, -5L), "BUYER", "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("見つかりません");
        assertThatThrownBy(() -> documents.list(List.of(sa, sb))).isInstanceOf(IllegalArgumentException.class);
        assertThat(rows()).isEqualTo(before);
    }

    @Test
    @DisplayName("仕切の伝票が増えたら中身が変わるので次の版になる（旧い版は元の伝票に残る）")
    void addingASlipMakesTheNextVersion() {
        Customer c = buyer("明細書 買主F");
        long s1 = printedSale(c);
        confirm(s1);
        Printed v1 = documents.print(List.of(s1), "BUYER", "admin1");
        long s2 = printedSale(c);
        confirm(s2);

        Printed v2 = documents.print(List.of(s1, s2), "BUYER", "admin1");

        assertThat(v1.version()).isEqualTo(1);
        assertThat(v2.version()).isEqualTo(2);
        assertThat(rowsOf(s1)).isEqualTo(2);
        assertThat(rowsOf(s2)).isEqualTo(1);
        assertThat(text(documents.reprint(v1.documentId()).pdf())).contains("119,900").doesNotContain("239,800");
    }

    @Test
    @SuppressWarnings("unchecked")
    @DisplayName("顧客の統合で 2 つの買主の版が 1 つの仕切に集まっても、次の版は「在る版のいちばん大きい番号 + 1」（後から作った小さい版の続きにしない）")
    void nextVersionFollowsTheLargestAfterBuyersAreMerged() {
        Customer a = buyer("明細書 買主G"), b = buyer("明細書 買主H");
        long sa = printedSale(a);
        confirm(sa);
        assertThat(documents.print(List.of(sa), "BUYER", "admin1").version()).isEqualTo(1);
        correctGross(sa, "5300");
        inspection.check(List.of(new SalesInspectionService.SlipRef(sa, version(sa))), "admin1");
        assertThat(documents.print(List.of(sa), "BUYER", "admin1").version()).isEqualTo(2);
        // もう一方の買主の第 1 版は、行としては上の第 2 版より後に出来る
        long sb = printedSale(b);
        confirm(sb);
        Printed other = documents.print(List.of(sb), "BUYER", "admin1");
        assertThat(other.version()).isEqualTo(1);

        // 顧客の統合: H の伝票が G のものになり、同じ日の 1 つの仕切になる
        jdbc.update("UPDATE slips SET customer_id=?, customer_name=? WHERE id=?", a.getId(), a.getName(), sb);

        Map<String, Object> before = documents.list(List.of(sa, sb));
        assertThat(before.get("confirmed")).isEqualTo(true);
        assertThat(before.get("currentId")).isNull();
        Printed merged = documents.print(List.of(sa, sb), "BUYER", "admin1");

        assertThat(merged.version()).isEqualTo(3);
        assertThat(merged.fileName()).contains("第3版");
        // 刷り直しは版を増やさない（「いまの版」は番号ではなく、いちばん後に作った版の中身で決める）
        assertThat(documents.print(List.of(sb, sa), "INTERNAL", "admin1").documentId()).isEqualTo(merged.documentId());
        Map<String, Object> after = documents.list(List.of(sa, sb));
        assertThat(after.get("currentId")).isEqualTo(merged.documentId());
        assertThat(((List<Meta>) after.get("documents")).stream().map(Meta::version).toList()).containsExactly(1, 2, 1, 3);
        // 統合前の版はそれぞれ出した時のまま
        assertThat(text(documents.reprint(other.documentId()).pdf())).contains("119,900").doesNotContain("245,300");
    }
}
