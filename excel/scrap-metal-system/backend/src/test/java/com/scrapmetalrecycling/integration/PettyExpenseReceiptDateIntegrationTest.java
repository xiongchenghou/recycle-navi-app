package com.scrapmetalrecycling.integration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 備用金の支出の<b>領収書日</b>（V135・大王 2026-10-06「費用の帰属月・税理士 CSV に影響しない」）。
 *
 * <p>領収書日は票面の発行日で、付款日（expense_date＝現金の発生日）とは別物。守るもの:
 * ① 保存・月帳への返却 ② 送らない（旧クライアント）なら NULL／訂正で変えない ③ 未来・不正な形式は拒否
 * ④ 冪等再送で領収書日が違えば衝突 ⑤ <b>残高・月合計は領収書日に左右されない</b>
 * ⑥ 現金支払済みの行でも領収書日だけは直せる（金額・付款日の保護は従来どおり）。
 * 旧モード（二財布）と現金管理モードの両方で同じ結果を確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=petty-receipt-date-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class PettyExpenseReceiptDateIntegrationTest {

    /** JST 2026-10-06 12:00 */
    static final Instant NOW = Instant.parse("2026-10-06T03:00:00Z");
    static final String TODAY = "2026-10-06";

    @TestConfiguration
    static class FixedClockConfig {
        @Bean
        @Primary
        Clock fixedClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("petty_receipt_date").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    private long operatorId;

    @BeforeEach
    void fresh() {
        for (String table : new String[]{"cash_audit_log", "cash_business_command_receipts", "cash_expenses", "cash_deposits"}) {
            jdbc.execute("TRUNCATE TABLE " + table + " CASCADE");
        }
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('領収書日担当',?,'OPERATOR',TRUE,?) RETURNING id", Long.class, "receipt-" + UUID.randomUUID(),
                new BCryptPasswordEncoder().encode("1234"));
    }

    private void cashControlMode() {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? WHERE account_code='PETTY_CASH'", operatorId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',?::date,?::date,'DAILY','OPEN')", TODAY, TODAY);
    }

    private ResultActions create(String key, String receiptField, long amount) throws Exception {
        return mvc.perform(post("/cash/expenses").header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + TODAY + "\"" + receiptField + ",\"categoryName\":\"領収書日\",\"amount\":" + amount
                        + ",\"description\":\"試験\",\"pin\":\"1234\"}"));
    }

    private ResultActions update(long id, String receiptField, long amount) throws Exception {
        return mvc.perform(put("/cash/expenses/" + id)
                .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + TODAY + "\"" + receiptField + ",\"categoryName\":\"領収書日\",\"amount\":" + amount
                        + ",\"description\":\"試験\"}"));
    }

    private String receiptOf(long id) {
        return jdbc.queryForObject("SELECT receipt_date::text FROM cash_expenses WHERE id=?", String.class, id);
    }

    private long create201(String receiptField, long amount) throws Exception {
        String body = create("k-" + UUID.randomUUID(), receiptField, amount).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return new com.fasterxml.jackson.databind.ObjectMapper().readTree(body).get("id").asLong();
    }

    private void createStoresAndReturnsReceiptDateAndNeverMovesTheBalance() throws Exception {
        long withReceipt = create201(",\"receiptDate\":\"2026-10-02\"", 1200);
        long without = create201("", 800);
        assertThat(receiptOf(withReceipt)).isEqualTo("2026-10-02");
        assertThat(receiptOf(without)).isNull();
        assertThat(jdbc.queryForObject("SELECT expense_date::text FROM cash_expenses WHERE id=?", String.class, withReceipt))
                .as("付款日は領収書日と無関係に今日のまま").isEqualTo(TODAY);

        mvc.perform(get("/cash/petty-cash").param("year", "2026").param("month", "10")
                        .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.entries[?(@.sourceId==" + withReceipt + ")].receiptDate").value("2026-10-02"))
                // 未入力は null＝JSON から省かれる（Jackson non_null）。行自体は在り、receiptDate だけ無い
                .andExpect(jsonPath("$.entries[?(@.sourceId==" + without + ")]").isNotEmpty())
                .andExpect(jsonPath("$.entries[?(@.sourceId==" + without + " && @.receiptDate)]").isEmpty())
                // 領収書日が 10/02（別の日）でも、月合計・残高は付款日 10/06 の 2 件の合計 2000 のまま
                .andExpect(jsonPath("$.totalExpense").value(2000))
                .andExpect(jsonPath("$.closingBalance").value(-2000));
    }

    private void futureAndMalformedReceiptDatesAreRejectedWithoutWriting() throws Exception {
        create("k-" + UUID.randomUUID(), ",\"receiptDate\":\"2026-10-07\"", 500).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_RECEIPT_DATE_FUTURE"));
        create("k-" + UUID.randomUUID(), ",\"receiptDate\":\"10/02\"", 500).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_RECEIPT_DATE_INVALID"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class)).isZero();
        // 陽性対照: 今日の領収書日は通る
        create("k-" + UUID.randomUUID(), ",\"receiptDate\":\"" + TODAY + "\"", 500).andExpect(status().isCreated());
    }

    private void replayWithADifferentReceiptDateConflicts() throws Exception {
        String key = "k-" + UUID.randomUUID();
        create(key, ",\"receiptDate\":\"2026-10-01\"", 700).andExpect(status().isCreated());
        create(key, ",\"receiptDate\":\"2026-10-01\"", 700).andExpect(status().isCreated());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class)).isEqualTo(1);
        create(key, ",\"receiptDate\":\"2026-10-03\"", 700).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class)).isEqualTo(1);
    }

    private void updateKeepsClearsOrChangesTheReceiptDate() throws Exception {
        long id = create201(",\"receiptDate\":\"2026-10-02\"", 1000);
        // 領収書日のキーを送らない（旧クライアント）→ 変えない
        update(id, "", 1000).andExpect(status().isOk());
        assertThat(receiptOf(id)).isEqualTo("2026-10-02");
        // 送る → 置き換え。現金支払済み（現金管理モード）の行でも領収書日だけは直せる
        update(id, ",\"receiptDate\":\"2026-10-03\"", 1000).andExpect(status().isOk());
        assertThat(receiptOf(id)).isEqualTo("2026-10-03");
        // 未来は拒否し、値は変わらない
        update(id, ",\"receiptDate\":\"2026-10-09\"", 1000).andExpect(status().isUnprocessableEntity());
        assertThat(receiptOf(id)).isEqualTo("2026-10-03");
        // null で消す
        update(id, ",\"receiptDate\":null", 1000).andExpect(status().isOk());
        assertThat(receiptOf(id)).isNull();
    }

    @Test void legacyCreate() throws Exception { createStoresAndReturnsReceiptDateAndNeverMovesTheBalance(); }
    @Test void cashControlCreate() throws Exception { cashControlMode(); createStoresAndReturnsReceiptDateAndNeverMovesTheBalance(); }
    @Test void legacyRejects() throws Exception { futureAndMalformedReceiptDatesAreRejectedWithoutWriting(); }
    @Test void cashControlRejects() throws Exception { cashControlMode(); futureAndMalformedReceiptDatesAreRejectedWithoutWriting(); }
    @Test void legacyReplay() throws Exception { replayWithADifferentReceiptDateConflicts(); }
    @Test void cashControlReplay() throws Exception { cashControlMode(); replayWithADifferentReceiptDateConflicts(); }
    @Test void legacyUpdate() throws Exception { updateKeepsClearsOrChangesTheReceiptDate(); }
    @Test void cashControlUpdate() throws Exception { cashControlMode(); updateKeepsClearsOrChangesTheReceiptDate(); }

    @Test
    void aCashPaidRowStillRefusesAmountChangeButTakesAReceiptDateOnlyChange() throws Exception {
        cashControlMode();
        long id = create201("", 1000);
        update(id, ",\"receiptDate\":\"2026-10-01\"", 1000).andExpect(status().isOk());
        update(id, ",\"receiptDate\":\"2026-10-01\"", 1500).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT amount::bigint FROM cash_expenses WHERE id=?", Long.class, id)).isEqualTo(1000L);
    }
}
