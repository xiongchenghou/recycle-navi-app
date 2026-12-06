package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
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

import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 車号候補の法人に「この車号で最後に来た司機」を添える（裁定 175〔仮番〕）。前端は司機カードを先頭に並べて印を付けるだけで
 * 自動では選ばないが、材料が間違っていれば別人に印が付く。作廃・テスト・別の車号の伝票は数えず、合併で吸収された司機は残った方へ寄せる。実 DB で通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 車号候補の法人に、この車号で最後に来た司機を添える（実 DB）")
class SlipPlateLastContactIntegrationTest {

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

    private static final AtomicLong SLIP_NO = new AtomicLong(97_5000);

    @Autowired CustomerService customerService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer company(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setCustomerKind("CORPORATE");
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private long driver(Customer c, String name) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) "
                + "VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, c.getId(), name);
    }

    private void slip(Customer c, String plate, Long visitor, String status, boolean test) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at, visitor_contact_id, is_test) "
                + "VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?, '架空 操作員', 10, 1000, 91, 'PURCHASE', ?, 'CASH', CURRENT_TIMESTAMP, ?, ?)",
                SLIP_NO.incrementAndGet(), c.getId(), c.getName(), plate, status, visitor, test);
    }

    private CustomerDTO hit(String plate, Customer c) {
        return customerService.searchByPlateNo(plate).stream()
                .filter(r -> c.getId().equals(r.getId())).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("最後にこの車号で来た司機を返す。本次司机が空の伝票・作廃・テスト・別の車号は飛ばす")
    void latestRealVisitorOnThisPlate() {
        Customer c = company("架空運送 株式会社");
        long older = driver(c, "架空 一郎");
        long latest = driver(c, "架空 二郎");
        long other = driver(c, "架空 三郎");
        slip(c, "7751", older, "PRINTED", false);
        slip(c, "7751", latest, "PRINTED", false);
        slip(c, "7751", null, "PRINTED", false);          // 司機の記録が無い最新の伝票は飛ばす
        slip(c, "7751", other, "VOID", false);            // 作廃は数えない
        slip(c, "7751", other, "PRINTED", true);          // テストも数えない
        slip(c, "7752", other, "PRINTED", false);         // 別の車号

        assertThat(hit("7751", c).getSlipPlateLastContactId()).isEqualTo(latest);
        assertThat(hit("7752", c).getSlipPlateLastContactId()).as("車号ごとに別").isEqualTo(other);
    }

    @Test
    @DisplayName("司機の記録が 1 枚も無ければ null／合併で吸収された司機は残った方の id")
    void noneOrMergedTarget() {
        Customer c = company("架空金属 有限会社");
        slip(c, "7753", null, "PRINTED", false);
        assertThat(hit("7753", c).getSlipPlateLastContactId()).isNull();

        long kept = driver(c, "架空 四郎");
        long absorbed = driver(c, "架空 四朗");
        slip(c, "7754", absorbed, "PRINTED", false);
        jdbc.update("UPDATE customer_contacts SET merged_into_contact_id = ?, merged_at = CURRENT_TIMESTAMP WHERE id = ?", kept, absorbed);
        assertThat(hit("7754", c).getSlipPlateLastContactId()).isEqualTo(kept);
    }
}
