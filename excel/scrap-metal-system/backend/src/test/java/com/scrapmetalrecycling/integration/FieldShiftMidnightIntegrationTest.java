package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.FieldShiftService;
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

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場（FIELD）の班次も 0 時に自動で閉じる（総司令 2026-10-05「FIELD は OCR と一致。毎朝の営業開始で開け直す」）。
 *
 * <p>実装は二本立てで<b>用途ごとに別々の掃除</b>: OCR は {@code CounterShiftService.closeAllOpen}、
 * FIELD は {@code FieldShiftService.closeAtMidnight}（端末の鍵と貸出もその取引の中で失効させる）。
 * どちらも相手の用途には触れないことを、実 DB で固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
    "app.auth.enabled=true", "app.public-price.excel-grant.require-pepper=true",
    "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
    "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
    "app.backup.enabled=false", "app.receivable-reminder.enabled=false"
})
@DisplayName("FIELD 班次の 0 時自動終了（実 DB）")
class FieldShiftMidnightIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final String KEY = UUID.randomUUID() + UUID.randomUUID().toString();
    static final String PEPPER = UUID.randomUUID() + UUID.randomUUID().toString();

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword); r.add("app.auth.jwt-secret", () -> KEY);
        r.add("app.public-price.excel-grant.pepper", () -> PEPPER);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired FieldShiftService field;
    @Autowired CounterShiftService ocr;

    @org.junit.jupiter.api.BeforeEach void clean() {
        jdbc.update("DELETE FROM field_terminals");
        jdbc.update("DELETE FROM counter_shifts");
    }

    private UUID shift(String purpose, String mode, String code, long operator) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at,purpose) VALUES (?,?,?,?,?,?,?)",
                id, mode, code, "架空", operator, LocalDateTime.of(2026, 10, 5, 8, 30), purpose);
        return id;
    }

    private UUID terminal(UUID shiftId, String suffix) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO field_terminals(id,shift_id,qualification_id,device_key,credential_revision,credential_lookup,"
                        + "credential_salt,credential_verifier,terminal_label,status,issued_at_ms) VALUES (?,?,?,?,1,?,?,?,?,'ACTIVE',1000)",
                id, shiftId, UUID.randomUUID(), "dk-" + suffix, suffix.repeat(64).substring(0, 64),
                new byte[32], "b".repeat(64), "架空端末");
        return id;
    }

    private String closedBy(UUID id) { return jdbc.queryForObject("SELECT closed_by FROM counter_shifts WHERE id=?", String.class, id); }

    @Test
    @DisplayName("🔴 FIELD の営業・テストが 0 時に閉じ、端末の鍵が失効する。OCR の班次には触れない")
    void fieldMidnightClosesFieldShiftsAndRevokesKeysButNotOcr() {
        UUID fieldLive = shift("FIELD", "LIVE", "700001", 3);
        UUID fieldTest = shift("FIELD", "TEST", "700002", 3);
        UUID ocrLive = shift("OCR", "LIVE", "700003", 3);
        UUID t1 = terminal(fieldLive, "a");

        field.closeAtMidnight();

        assertThat(closedBy(fieldLive)).isEqualTo("0時の自動終了");
        assertThat(closedBy(fieldTest)).isEqualTo("0時の自動終了");
        assertThat(closedBy(ocrLive)).as("OCR の班次は FIELD の掃除では閉じない").isNull();
        assertThat(jdbc.queryForObject("SELECT status FROM field_terminals WHERE id=?", String.class, t1)).isEqualTo("REVOKED");
        assertThat(jdbc.queryForObject("SELECT revoked_reason FROM field_terminals WHERE id=?", String.class, t1)).isEqualTo("MIDNIGHT");
    }

    @Test
    @DisplayName("🔴 OCR の 0 時掃除は FIELD の班次に触れない（用途ごとに別の掃除）")
    void ocrMidnightDoesNotTouchFieldShifts() {
        UUID fieldLive = shift("FIELD", "LIVE", "700011", 4);
        UUID ocrTest = shift("OCR", "TEST", "700012", 4);

        ocr.closeAllOpen();

        assertThat(closedBy(ocrTest)).isEqualTo("0時の自動終了");
        assertThat(closedBy(fieldLive)).as("FIELD の班次は OCR の掃除では閉じない").isNull();
    }
}
