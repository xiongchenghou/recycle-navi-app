package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 3-10（iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12）: 確認頁の挨拶「以前にも来た客か」を実 PG で。
 * 来た＝この受付に結ばれていない作廃でない伝票、または終わった別の受付がある。時刻では比べない。合成データだけ。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("3-10: 以前にも来た客か（確認頁の挨拶）")
class CounterGreetReturningIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    UUID shift;
    CounterSessionService sessions;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_session_slips,counter_devices,counter_shifts,slips,customers CASCADE");
        var now = LocalDateTime.now(JST);
        shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, now);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class, name);
    }

    private long slip(Long customerId, String status) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (nextval('slip_no_seq'),CURRENT_DATE,?,'合成客','担当',1,1000,0,'PURCHASE',?,'CASH',0) RETURNING id",
                Long.class, customerId, status);
    }

    /** 端末 1 台に生きた受付は 1 件（uk_counter_session_live_per_device）なので、受付ごとに合成端末を 1 台作る */
    private UUID device() {
        var now = LocalDateTime.now(JST);
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now, now, shift);
        return id;
    }

    private UUID session(Long customerId, Long slipId, String status) {
        UUID id = UUID.randomUUID();
        UUID device = device();
        var now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, customer_id, slip_id, "
                        + "step, status, display_json, consent_version, created_at, updated_at, expires_at, shift_id, test_mode, reception_mode) "
                        + "VALUES (?, ?, 1, '合成担当', ?, '8888', ?, ?, 'PROFILE', ?, '{}', 'v1', ?, ?, ?, ?, false, 'STANDARD')",
                id, device, "tab-" + id, customerId, slipId, "COMPLETED".equals(status) ? "IN_PROGRESS" : status, now, now, now.plusMinutes(10), shift);
        if ("COMPLETED".equals(status)) jdbc.update("UPDATE counter_sessions SET status='COMPLETED', submitted_at=?, submitted_json='{}' WHERE id=?", now, id);
        return id;
    }

    @Test
    @DisplayName("客が付いていない受付・無い受付は null（初めての句）")
    void noCustomer() {
        assertThat(sessions.greetReturningFor(session(null, null, "IN_PROGRESS"))).isNull();
        assertThat(sessions.greetReturningFor(UUID.randomUUID())).isNull();
        assertThat(sessions.greetReturningFor(null)).isNull();
    }

    @Test
    @DisplayName("🔴 初めての客は false —— この受付自身の伝票・作廃の伝票は数えない")
    void firstVisit() {
        long c = customer("合成 初子");
        long own = slip(c, "PRINTED");
        UUID now = session(c, own, "IN_PROGRESS");
        slip(c, "VOID");
        long bundled = slip(c, "SAVED");
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,?)", now, bundled, LocalDateTime.now(JST));
        assertThat(sessions.greetReturningFor(now)).isFalse();
    }

    @Test
    @DisplayName("🔴 以前の伝票がある客は true")
    void earlierSlip() {
        long c = customer("合成 再子");
        slip(c, "LEDGER_CONFIRMED");
        assertThat(sessions.greetReturningFor(session(c, null, "IN_PROGRESS"))).isTrue();
    }

    @Test
    @DisplayName("🔴 終わった別の受付がある客は true（取消した受付は数えない）")
    void earlierCompletedSession() {
        long c = customer("合成 受子");
        session(c, null, "CANCELLED");
        UUID now = session(c, null, "IN_PROGRESS");
        assertThat(sessions.greetReturningFor(now)).isFalse();
        long d = customer("合成 終子");
        session(d, null, "COMPLETED");
        assertThat(sessions.greetReturningFor(session(d, null, "IN_PROGRESS"))).isTrue();
    }

    @Test
    @DisplayName("PC が客を付け替えたら数え直す（控えは受付と客の組で持つ）")
    void customerSwapRecounts() {
        long fresh = customer("合成 新子");
        long regular = customer("合成 常子");
        slip(regular, "PRINTED");
        UUID now = session(fresh, null, "IN_PROGRESS");
        assertThat(sessions.greetReturningFor(now)).isFalse();
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?", regular, now);
        assertThat(sessions.greetReturningFor(now)).isTrue();
        jdbc.update("UPDATE counter_sessions SET customer_id=NULL WHERE id=?", now);
        assertThat(sessions.greetReturningFor(now)).isNull();
    }
}
