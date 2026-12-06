package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SaleStatementDocumentService;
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
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売上明細書（#1581）の合計欄の 3 つの数（税抜・消費税・税込）を実 DB で。
 * 既存の統合試験は税込の合計（239,800）だけを見ていて、「税抜」の欄を税込のまま出しても通っていた（変異検査 2026-11-18）。
 * 紙（PDF）と、刷り直しが読む写し（snapshot_json）の両方で、税抜＝税込−消費税 になっていることを固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売上明細書の合計欄（税抜・消費税・税込）")
class SaleStatementDocumentTotalsIntegrationTest {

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
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 総重量 5200 / 空車 3000 / 引き 20 / 単価 50 の 1 行の売り（正味 2,180kg・税抜 ¥109,000・外税 10% ¥10,900・税込 ¥119,900）を印刷済みで */
    private long printedSale(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("明細書合計テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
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

    private void confirm(long slipId) {
        slipService.confirmSaleRecord(slipId);
        int v = jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
        inspection.check(List.of(new SalesInspectionService.SlipRef(slipId, v)), "admin1");
    }

    private static String text(byte[] pdf) {
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            StringBuilder all = new StringBuilder();
            for (int i = 1; i <= d.getNumberOfPages(); i++) all.append(PdfTextExtractor.getTextFromPage(d.getPage(i)));
            return all.toString().replaceAll("\\s+", "");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private BigDecimal snapshot(long documentId, String field) {
        return jdbc.queryForObject("SELECT CAST(CAST(snapshot_json AS jsonb) #>> ARRAY['content', ?] AS numeric) "
                + "FROM sale_statement_documents WHERE id = ?", BigDecimal.class, field, documentId);
    }

    @Test
    @DisplayName("2 枚の仕切: 税抜 ¥218,000・消費税 ¥21,800・税込 ¥239,800。紙にも写しにも、税抜＝税込−消費税 で載る（税抜の欄に税込を出さない）")
    void subtotalIsTotalMinusTax() {
        Customer c = buyer("明細書合計 買主T");
        long s1 = printedSale(c), s2 = printedSale(c);
        confirm(s1);
        confirm(s2);

        Printed v1 = documents.print(List.of(s1, s2), "BUYER", "jimu1");
        assertThat(v1.version()).as("確定した中身なので版が付く（写しが在る）").isEqualTo(1);

        assertThat(snapshot(v1.documentId(), "total")).isEqualByComparingTo("239800");
        assertThat(snapshot(v1.documentId(), "tax")).isEqualByComparingTo("21800");
        assertThat(snapshot(v1.documentId(), "subtotal")).as("写しの税抜").isEqualByComparingTo("218000");

        String paper = text(v1.pdf());
        assertThat(paper).contains("239,800").contains("21,800").contains("218,000");

        // 刷り直し（写しから描く）でも同じ 3 つの数
        String again = text(documents.reprint(v1.documentId()).pdf());
        assertThat(again).contains("239,800").contains("21,800").contains("218,000");
    }
}
