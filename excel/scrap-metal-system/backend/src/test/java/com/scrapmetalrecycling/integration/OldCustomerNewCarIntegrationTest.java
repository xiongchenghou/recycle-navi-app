package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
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

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 老客が新しい車で来た（「＋ 車を追加」・大王 2026-11-06）: 新しい表も列も足さず、<b>保存した伝票</b>だけが「この客の車」の根拠になる。
 * 本物の保存経路（SlipService.create）を通し、次に新しい車号を打てば本人が出ること・档案が変わらないことを実 DB で確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 老客の新しい車は、保存した伝票から次回引ける（実 DB）")
class OldCustomerNewCarIntegrationTest {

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
    @Autowired CustomerService customerService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    /** 証件の写しがある個人（無いと開単の候補には出ない・裁定 107） */
    private Customer scannedCustomer(String name, String plate) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plate);
        c.setPlateRegion("架空");
        c.setCustomerKind("INDIVIDUAL");
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        byte[] image = {1};
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', CURRENT_TIMESTAMP)",
                c.getId(), image.length, "0".repeat(64), image);
        return c;
    }

    private SlipDTO saveSlipWithCar(Customer c, String plate) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("新車確認鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("30"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(plate);
        req.setPlateRegion("品川");
        req.setPlateClass("300");
        req.setPlateKana("あ");
        req.setOperatorName("架空 操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    private List<CustomerDTO> candidates(String plate, Customer c) {
        return customerService.searchSlipPlateCandidates(plate).stream()
                .filter(row -> c.getId().equals(row.getId())).toList();
    }

    @Test
    @DisplayName("🔴 保存前は出ない → 保存後は新しい車号で本人が出て、詳細はこの車の値・档案は元のまま・客は増えない")
    void savedSlipMakesTheNewPlateFindTheSameCustomer() {
        Customer c = scannedCustomer("新車確認甲", "6611");
        assertThat(candidates("6612", c)).as("陰性対照: 伝票を保存する前は引けない＝先に登記はしない").isEmpty();
        Long customersBefore = jdbc.queryForObject("SELECT COUNT(*) FROM customers", Long.class);

        SlipDTO slip = saveSlipWithCar(c, "6612");

        assertThat(slip.getCustomerId()).isEqualTo(c.getId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customers", Long.class)).as("客を新しく作らない").isEqualTo(customersBefore);
        Customer archive = customerMapper.selectById(c.getId());
        assertThat(archive.getPlateNo()).as("档案の車号は変えない").isEqualTo("6611");
        assertThat(archive.getPlateRegion()).as("档案の詳細も変えない").isEqualTo("架空");

        CustomerDTO hit = candidates("6612", c).get(0);
        assertThat(hit.getSlipPlateNo()).isEqualTo("6612");
        assertThat(hit.getSlipPlateRegion()).isEqualTo("品川");
        assertThat(hit.getSlipPlateClass()).isEqualTo("300");
        assertThat(hit.getSlipPlateKana()).isEqualTo("あ");
        assertThat(candidates("6611", c)).as("陽性対照: 元の車号でも引ける").hasSize(1);
    }

    @Test
    @DisplayName("🔴 新しい車の伝票を作廃すると、もう引けない（打ち間違いが残らない）")
    void voidedSlipNoLongerCounts() {
        Customer c = scannedCustomer("新車確認乙", "6621");
        SlipDTO slip = saveSlipWithCar(c, "6622");
        assertThat(candidates("6622", c)).as("陽性対照: 作廃の前は引ける").hasSize(1);

        slipService.delete(slip.getId(), "打ち間違い", "架空 操作員");

        assertThat(candidates("6622", c)).isEmpty();
        assertThat(candidates("6621", c)).as("元の車はそのまま").hasSize(1);
    }
}
