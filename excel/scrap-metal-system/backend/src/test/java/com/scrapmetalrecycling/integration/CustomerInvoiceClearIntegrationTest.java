package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerService;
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


import static org.assertj.core.api.Assertions.assertThat;

/**
 * 登録番号を消す（大王 2026-10-08）。画面は {@code PUT /customers/{id}} に {@code invoiceRegistration: ""} を送る。
 * 後端が空文字を「番号なし」として受け、確認状態・確認元も UNVERIFIED／なしへ戻すことを実 DB で確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 登録番号を消す（実 DB）")
class CustomerInvoiceClearIntegrationTest {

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

    @Autowired CustomerService customerService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer registered() {
        Customer c = new Customer();
        c.setName("番号消去テスト");
        c.setInvoiceRegistration("T9876543210987");
        c.setInvoiceRegistrationStatus("VERIFIED_NOT_FOUND");
        c.setInvoiceRegistrationVerificationSource("NTA_API");
        c.setInvoiceRegistrationVerifiedAt(java.time.LocalDateTime.now());
        customerMapper.insert(c);
        return c;
    }

    @Test
    @DisplayName("空文字で更新すると番号が消え、確認状態は UNVERIFIED・確認元・確認時刻は空へ戻る")
    void emptyStringClearsTheNumberAndResetsTheVerification() {
        Customer c = registered();
        customerService.update(c.getId(), CustomerDTO.builder().invoiceRegistration("").build());
        var row = jdbc.queryForMap("SELECT invoice_registration, invoice_registration_status, "
                + "invoice_registration_verification_source, invoice_registration_verified_at FROM customers WHERE id = ?", c.getId());
        assertThat((String) row.get("invoice_registration")).isNullOrEmpty();
        assertThat(row.get("invoice_registration_status")).isEqualTo("UNVERIFIED");
        assertThat(row.get("invoice_registration_verification_source")).isNull();
        assertThat(row.get("invoice_registration_verified_at")).isNull();
    }

    @Test
    @DisplayName("番号を送らない更新（車牌だけ等）では番号は消えない")
    void aPartialUpdateWithoutTheFieldKeepsTheNumber() {
        Customer c = registered();
        customerService.update(c.getId(), CustomerDTO.builder().features("メモ").build());
        assertThat(jdbc.queryForObject("SELECT invoice_registration FROM customers WHERE id = ?", String.class, c.getId()))
                .isEqualTo("T9876543210987");
    }

    @Test
    @DisplayName("消した後は、番号なしの客として扱われる（検索の登録番号一致に出ない）")
    void aClearedNumberIsNoLongerFoundByRegistration() {
        Customer c = registered();
        customerService.update(c.getId(), CustomerDTO.builder().invoiceRegistration("").build());
        assertThat(customerService.findByInvoiceRegistration("T9876543210987")).extracting(CustomerDTO::getId).doesNotContain(c.getId());
    }
}
