package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 続き伝票の束を 1 つの PDF で刷る（2026-09-27 本番 JW-100109: 1/2 だけ刷られ 2/2 が出なかった）。実 DB。
 *
 * <p>前端が 1 枚ずつ印刷画面を開いていたため、Chrome が 2 回目を捨てた。束を後端で 1 つにし、印刷画面を 1 回にする。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=continuation-group-print-test-only-secret",
})
@AutoConfigureMockMvc
@DisplayName("統合: 続き伝票の束を 1 つの PDF で刷る（実 DB）")
class ContinuationGroupPrintIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("continuation_group_print").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger PLATE = new AtomicInteger(5200);

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        customerMapper.insert(c);
        return c;
    }

    private SlipDTO slip(Customer c, Long continuationOf) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("銅くず");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("1000"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("束印刷検証");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        req.setContinuationOfSlipId(continuationOf);
        return slipService.create(req);
    }

    private static List<String> pageTexts(byte[] pdf) throws Exception {
        List<String> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                out.add(Normalizer.normalize(PdfTextExtractor.getTextFromPage(doc.getPage(p)), Normalizer.Form.NFKC));
            }
        }
        return out;
    }

    private int snapshots(long slipId) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_print_snapshots WHERE slip_id = ?", Integer.class, slipId);
    }

    @Test
    @DisplayName("🔴 2 枚の束 → 1 つの PDF に 2 頁（1/2・2/2 の順）・どの枚から頼んでも同じ・快照は 1 枚ずつ")
    void twoSheetGroupPrintsBothSheetsInOnePdf() throws Exception {
        Customer c = customer("架空 束印刷太郎");
        SlipDTO first = slip(c, null);
        SlipDTO second = slip(c, first.getId());

        MockHttpServletResponse res = mvc.perform(get("/slips/" + second.getId() + "/print-pdf-group"))
                .andExpect(status().isOk()).andReturn().getResponse();
        List<String> pages = pageTexts(res.getContentAsByteArray());
        assertThat(pages).as("頁数 = 枚数").hasSize(2);
        assertThat(pages.get(0)).contains(String.valueOf(first.getSlipNo())).contains("1/2");
        assertThat(pages.get(1)).contains(String.valueOf(second.getSlipNo())).contains("2/2");
        assertThat(res.getHeader("X-Slip-Group-Ids")).isEqualTo(first.getId() + "," + second.getId());
        assertThat(snapshots(first.getId())).as("1/2 の印刷快照").isEqualTo(1);
        assertThat(snapshots(second.getId())).as("2/2 の印刷快照").isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 1/2 だけ刷られた束の再印刷 → 2/2 は初回として作って両方出る（快照が無い枚で 404 にしない）")
    void reprintOfAHalfPrintedGroupStillPrintsEverySheet() throws Exception {
        Customer c = customer("架空 半分印刷");
        SlipDTO first = slip(c, null);
        SlipDTO second = slip(c, first.getId());
        mvc.perform(get("/slips/" + first.getId() + "/print-pdf")).andExpect(status().isOk());
        jdbc.update("UPDATE slips SET status = 'PRINTED' WHERE id = ?", first.getId());

        byte[] pdf = mvc.perform(get("/slips/" + first.getId() + "/print-pdf-group").param("reprint", "true"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        assertThat(pageTexts(pdf)).hasSize(2);
        assertThat(snapshots(second.getId())).as("まだ刷っていなかった 2/2 は初回として快照を作る").isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 1/2 だけ刷られた束を未印刷の 2/2 から初回印刷 → 1/2 は快照から（積み増さない）・2/2 は初回（本番 JW-100109 の復旧経路）")
    void firstPrintFromTheUnprintedSheetDoesNotReRenderThePrintedOne() throws Exception {
        Customer c = customer("架空 後半から");
        SlipDTO first = slip(c, null);
        SlipDTO second = slip(c, first.getId());
        mvc.perform(get("/slips/" + first.getId() + "/print-pdf")).andExpect(status().isOk());
        // 刷った後に 1/2 の中身が変わった（印刷後の訂正など）—— 再印刷は当時の紙のまま出なければならない
        jdbc.update("UPDATE slips SET status = 'PRINTED', remarks = 'LATEREMARKX' WHERE id = ?", first.getId());

        byte[] pdf = mvc.perform(get("/slips/" + second.getId() + "/print-pdf-group").param("reprint", "false"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        List<String> pages = pageTexts(pdf);
        assertThat(pages).hasSize(2);
        assertThat(pages.get(0)).contains("1/2").as("印刷済の 1/2 は快照（当時の紙）から").doesNotContain("LATEREMARKX");
        assertThat(pages.get(1)).contains("2/2");
        assertThat(snapshots(first.getId())).as("印刷済の 1/2 は快照から刷る —— 新しい版を積まない").isEqualTo(1);
        assertThat(snapshots(second.getId())).as("2/2 は初回として快照を作る").isEqualTo(1);
    }

    @Test
    @DisplayName("束でない伝票はその 1 枚（1 頁・n/N は刷らない）")
    void singleSlipIsOnePage() throws Exception {
        SlipDTO only = slip(customer("架空 一枚"), null);
        MockHttpServletResponse res = mvc.perform(get("/slips/" + only.getId() + "/print-pdf-group"))
                .andExpect(status().isOk()).andReturn().getResponse();
        List<String> pages = pageTexts(res.getContentAsByteArray());
        assertThat(pages).hasSize(1);
        assertThat(pages.get(0)).doesNotContainPattern("(?<![0-9/])1/1(?![0-9/])");   // 日付「11/1」「2027/1/1」等を n/N と取り違えない
        assertThat(res.getHeader("X-Slip-Group-Ids")).isEqualTo(String.valueOf(only.getId()));
    }
}
