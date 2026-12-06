package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単の「名義 屋号｜個人」（裁定 171〔仮番〕）を保存し直しで行き来させ、伝票の 2 列が実 DB で入れ替わることを確かめる。
 * updateById は null を SET 句から落とすので、屋号→個人で屋号が残ると ck_slips_personal_has_no_trade_name に弾かれ、
 * 個人→屋号では PERSONAL が残って番号が刷られない（Codex #1257 P1）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 名義 屋号⇄個人 を保存し直しで切り替える（実 DB）")
class SlipNameSwitchPersistenceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer soleProprietor(String plateNo) {
        Customer c = new Customer();
        c.setName("名義切替 太郎");
        c.setPlateNo(plateNo);
        c.setDefaultPaymentMethod("CASH");
        c.setCustomerKind("SOLE_PROPRIETOR");
        c.setTradeName("名義切替商店");
        c.setInvoiceRegistration("T1234567890123");
        customerMapper.insert(c);
        return c;
    }

    private CreateSlipRequest request(Customer c, String tradeName, String suppressed) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("名義切替テスト鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("30"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("名義切替テスト");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        req.setPrintedTradeName(tradeName);
        req.setInvoiceNumberSuppressed(suppressed);
        return req;
    }

    private Map<String, Object> columns(long slipId) {
        return jdbc.queryForMap("SELECT printed_trade_name, invoice_number_suppressed FROM slips WHERE id = ?", slipId);
    }

    @Test
    @DisplayName("屋号 → 個人 → 屋号：毎回 2 列とも入れ替わり、制約に当たらない")
    void switchesBothWays() {
        Customer c = soleProprietor("7201");
        SlipDTO created = slipService.create(request(c, "名義切替商店", null));
        assertThat(columns(created.getId()))
                .containsEntry("printed_trade_name", "名義切替商店")
                .containsEntry("invoice_number_suppressed", null);

        slipService.update(created.getId(), request(c, "名義切替商店", "PERSONAL"));
        assertThat(columns(created.getId())).as("個人：屋号を消して PERSONAL")
                .containsEntry("printed_trade_name", null)
                .containsEntry("invoice_number_suppressed", "PERSONAL");

        slipService.update(created.getId(), request(c, "名義切替商店", null));
        assertThat(columns(created.getId())).as("屋号へ戻す：PERSONAL を消して屋号")
                .containsEntry("printed_trade_name", "名義切替商店")
                .containsEntry("invoice_number_suppressed", null);
    }

    @Test
    @DisplayName("販売伝票は屋号を送ってきても持たない（作成・保存し直しとも）")
    void saleDropsTradeName() {
        Customer c = soleProprietor("7202");
        CreateSlipRequest sale = request(c, "名義切替商店", null);
        sale.setSlipType("SALE");
        SlipDTO created = slipService.create(sale);
        assertThat(columns(created.getId())).containsEntry("printed_trade_name", null);
        slipService.update(created.getId(), sale);
        assertThat(columns(created.getId())).containsEntry("printed_trade_name", null);
    }

    @Test
    @DisplayName("仕入で屋号を持った伝票を販売へ変えて保存し直すと、屋号を消す（新しい種別で決める）")
    void purchaseToSaleClearsTradeName() {
        Customer c = soleProprietor("7203");
        SlipDTO created = slipService.create(request(c, "名義切替商店", null));
        assertThat(columns(created.getId())).containsEntry("printed_trade_name", "名義切替商店");
        CreateSlipRequest sale = request(c, "名義切替商店", null);
        sale.setSlipType("SALE");
        slipService.update(created.getId(), sale);
        assertThat(columns(created.getId())).as("販売へ変えた後は屋号を持たない（元の種別 PURCHASE で決めると残る）")
                .containsEntry("printed_trade_name", null);
    }
}
