package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 台帳の振込先（V127・施行規則 10 条）は「その伝票へ配分された<b>最新の有効な振込</b>」から作る（変異検証 2026-11-18）。
 * SQL の 3 条件（有効だけ・振込だけ・最新）はどれも外しても他の試験が緑のままだった。
 * 外すと、取り消した振込や現金の支払の口座が法定の控えに載る／古い口座が載る。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("台帳の振込先: 最新の有効な振込だけ")
class TransferAccountOfIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");

    private JdbcTemplate jdbc;
    private long customer;
    private long slip;
    private long payable;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(new org.postgresql.Driver(),
                PG.getJdbcUrl(), PG.getUsername(), PG.getPassword()));
        LocalDateTime now = LocalDateTime.now();
        customer = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) VALUES ('振込先試験', ?, ?) RETURNING id",
                Long.class, now, now);
        slip = jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, operator_name, "
                        + "total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, version) "
                        + "VALUES (nextval('slip_no_seq'), ?, ?, '振込先試験', '架空 操作員', 10, 30000, 2727, 'PURCHASE', 'PRINTED', 'TRANSFER', 0) RETURNING id",
                Long.class, now, customer);
        payable = jdbc.queryForObject("INSERT INTO purchase_payables (slip_id, customer_id, customer_name, due_date, amount, paid_amount, status) "
                + "VALUES (?, ?, '振込先試験', CURRENT_DATE, 30000, 0, 'UNPAID') RETURNING id", Long.class, slip, customer);
    }

    private void pay(String method, String status, LocalDate date, String bank, String number) {
        long payment = jdbc.queryForObject("INSERT INTO purchase_payments (customer_id, customer_name, payment_date, method, amount, "
                        + "operator_name, status, created_at, bank_name, bank_branch, account_type, account_number, account_holder) "
                        + "VALUES (?, '振込先試験', ?, ?, 10000, '架空', ?, now(), ?, '厚木支店', '普通', ?, 'シケン') RETURNING id",
                Long.class, customer, date, method, status, bank, number);
        jdbc.update("INSERT INTO purchase_payment_allocations (payment_id, payable_id, amount) VALUES (?, ?, 10000)", payment, payable);
    }

    @Test
    void noPaymentMeansNoAccount() {
        assertThat(SlipLegalLedgerService.transferAccountOf(jdbc, slip)).isNull();
    }

    @Test
    void latestActiveTransferWins() {
        LocalDate d = LocalDate.of(2026, 11, 1);
        pay("TRANSFER", "ACTIVE", d, "旧い銀行", "11111111");
        pay("TRANSFER", "ACTIVE", d.plusDays(5), "新しい銀行", "22222222");
        // 後の日付だが取り消した振込・現金の支払は対象外
        pay("TRANSFER", "VOIDED", d.plusDays(9), "取消した銀行", "33333333");
        pay("CASH", "ACTIVE", d.plusDays(9), "現金の銀行", "44444444");
        assertThat(SlipLegalLedgerService.transferAccountOf(jdbc, slip))
                .isEqualTo("新しい銀行 厚木支店 普通 22222222 シケン");
    }
}
