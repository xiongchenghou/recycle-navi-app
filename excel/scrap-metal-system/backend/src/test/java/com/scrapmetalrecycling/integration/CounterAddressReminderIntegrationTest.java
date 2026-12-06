package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterAddressReminder;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * OCR 平板 v3.2 T2b②: 次の来店で住所を強く頼むか（草稿「确认页·下次来」）。
 * 条件は「この客（統合で吸収した客を含む）の最新の申告が住所をとばし、しかも今どこにも住所が無い」。
 * 主档に住所があるだけなら頼まない（画面には出さないが「お店に登録があります」）。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterAddressReminderIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final String SKIPPED = "{\"declared\":{\"name\":\"合成 太郎\",\"address\":\"\",\"skipped\":{\"address\":\"2026-10-10T16:30:00+09:00\"}}}";
    static final String WRITTEN = "{\"declared\":{\"name\":\"合成 太郎\",\"address\":\"合成県二丁目\"}}";
    UUID device;
    long customer;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }
    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customers CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成','PRIMARY',?,?,?,'ACTIVE',now(),'合成')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        customer = newCustomer(null);
    }
    long newCustomer(String address) {
        return jdbc.queryForObject("INSERT INTO customers(name,address,customer_kind) VALUES ('合成 太郎',?,'INDIVIDUAL') RETURNING id", Long.class, address);
    }
    UUID visit(long customerId, String submitted, int minutesAgo, boolean test) {
        UUID id = UUID.randomUUID();
        LocalDateTime at = LocalDateTime.now().minusMinutes(minutesAgo);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,customer_id,step,status,submitted_json,test_mode,created_at,updated_at,expires_at,signed_at,collected_at,submitted_at) "
                + "VALUES (?,?,1,'合成',?,?,'DETAILS','COMPLETED',?,?,?,?,?,?,?,?)",
                id, device, "tab-" + id, customerId, submitted, test, at, at, at.plusHours(1), at, at, at);
        return id;
    }
    CounterAddressReminder.State state(UUID current) { return CounterAddressReminder.of(jdbc, customer, current); }

    @Test void theLastVisitSkippedAndNothingIsOnFileSoRemindFirmly() {
        visit(customer, SKIPPED, 60, false);
        assertThat(state(null)).isEqualTo(new CounterAddressReminder.State(false, true));
    }
    @Test void aMasterAddressIsOnFileSoDoNotRemindEvenIfTheLastVisitSkipped() {
        jdbc.update("UPDATE customers SET address='合成県一丁目' WHERE id=?", customer);
        visit(customer, SKIPPED, 60, false);
        assertThat(state(null)).isEqualTo(new CounterAddressReminder.State(true, false));
    }
    @Test void aStoredDocumentAddressCountsAsAnAddressSomewhere() {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_address,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成県三丁目',now())",
                customer, "0".repeat(64), new byte[]{1});
        visit(customer, SKIPPED, 60, false);
        assertThat(state(null).skippedLastTime()).isFalse();
    }
    @Test void aLaterVisitThatWroteTheAddressEndsTheReminder() {
        visit(customer, SKIPPED, 120, false);
        visit(customer, WRITTEN, 60, false);
        assertThat(state(null).skippedLastTime()).isFalse();
    }
    @Test void aVisitOfACustomerMergedIntoThisOneCounts() {
        long source = newCustomer(null);
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", customer, source);
        visit(source, SKIPPED, 60, false);
        assertThat(state(null).skippedLastTime()).isTrue();
    }
    @Test void testModeVisitsAndTheCurrentVisitAreIgnored() {
        visit(customer, SKIPPED, 60, true);
        assertThat(state(null).skippedLastTime()).isFalse();
        UUID current = visit(customer, SKIPPED, 1, false);
        assertThat(state(current).skippedLastTime()).isFalse();
    }
    @Test void aCustomerWhoNeverSkippedIsNotReminded() {
        visit(customer, WRITTEN, 60, false);
        assertThat(state(null)).isEqualTo(new CounterAddressReminder.State(false, false));
    }
    @Test void anUncollectedOrCancelledVisitIsNotTheLastDeclaration() {
        UUID cancelled = visit(customer, SKIPPED, 30, false);
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED', collected_at=NULL WHERE id=?", cancelled);
        visit(customer, WRITTEN, 60, false);
        assertThat(state(null).skippedLastTime()).isFalse();
    }
}
