package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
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

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 受付（買取）の伝票を刷る時機（V230 仮番・大王 2026-11-24 問答卡「两档」「签完名＋明细已送」「全店一个设置，管理员改」
 * 「以较晚的为准」）。実 DB で: 既定は署名後・ADMIN が変えると記録が残り次の読みで全受付に載る・
 * 確認より先に刷った受付は、客が同じ版を確認した瞬間から 30 秒で iPad を閉じる。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付の印刷の時機（署名後／確認後）と 30 秒の起点（実 DB）")
class CounterPrintTriggerIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private static CounterPrintSettingsService settings;
    private UUID device, session;
    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of());

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
        settings = new CounterPrintSettingsService(jdbc, sessions);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,slips,counter_print_settings_history CASCADE");
        jdbc.update("UPDATE counter_print_settings SET print_trigger='SIGNED', updated_at=NULL, updated_by=NULL WHERE id=1");
        sessions.forgetPrintTrigger();
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        session = UUID.randomUUID();
        // 署名が済み、PC が明細 r1 を送ってある買取（客はまだ明細を確認していない）
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "signed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',"
                + "'{\"mode\":\"PURCHASE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}',"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", session, device);
    }

    private String printedRev() {
        return jdbc.queryForObject("SELECT display_json::jsonb #>> '{detailsSync,printedRev}' FROM counter_sessions WHERE id=?",
                String.class, session);
    }

    private LocalDateTime autoCloseAt() {
        return jdbc.queryForObject("SELECT auto_close_at FROM counter_detail_confirmations WHERE session_id=? "
                + "AND closed_at IS NULL AND invalidated_at IS NULL", LocalDateTime.class, session);
    }

    @Test @DisplayName("既定は署名後（SIGNED）。受付の行にも載る")
    void defaultIsSigned() {
        assertThat(settings.state().printTrigger()).isEqualTo("SIGNED");
        assertThat(sessions.find(session).orElseThrow().printTrigger()).isEqualTo("SIGNED");
    }

    @Test @DisplayName("ADMIN が確認後へ変えると記録が残り、受付の行にすぐ載る。同じ档は記録しない・知らない档は断る")
    void changeIsRecordedAndAppliedAtOnce() {
        var after = settings.update("CONFIRMED", "admin");
        assertThat(after.printTrigger()).isEqualTo("CONFIRMED");
        assertThat(after.updatedBy()).isEqualTo("admin");
        assertThat(after.updatedAt()).isNotNull();
        assertThat(after.history()).singleElement().satisfies(c -> {
            assertThat(c.from()).isEqualTo("SIGNED");
            assertThat(c.to()).isEqualTo("CONFIRMED");
            assertThat(c.by()).isEqualTo("admin");
        });
        assertThat(sessions.find(session).orElseThrow().printTrigger()).isEqualTo("CONFIRMED");

        settings.update("CONFIRMED", "admin");
        assertThat(settings.state().history()).as("同じ档は記録しない").hasSize(1);
        assertThatThrownBy(() -> settings.update("PRINTED", "admin")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> settings.update(null, "admin")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test @DisplayName("確認より先に刷った: 刷った版を控え、客が同じ版を確認した時刻から 30 秒で閉じる（遅いほうが起点）")
    void printedBeforeConfirmStartsCountdownAtConfirm() {
        assertThat(sessions.markPrintSent(session, OWNER)).as("確認がまだ無いので刻まない").isFalse();
        assertThat(printedRev()).isEqualTo("r1");

        LocalDateTime before = LocalDateTime.now();
        sessions.confirm(session, device, "{}", "DETAILS");
        assertThat(autoCloseAt()).as("確認の時刻から 30 秒").isNotNull()
                .isAfterOrEqualTo(before.plusSeconds(29)).isBefore(before.plusSeconds(32));
    }

    @Test @DisplayName("刷った後に明細を直して送り直した: 客が確認した版は刷った版ではないので刻まない（刷り直しが刻む）")
    void editedAfterPrintDoesNotStamp() {
        sessions.markPrintSent(session, OWNER);
        jdbc.update("UPDATE counter_sessions SET display_json = jsonb_set(display_json::jsonb, '{detailsSync,rev}', '\"r2\"')::text WHERE id=?", session);
        sessions.confirm(session, device, "{}", "DETAILS");
        assertThat(autoCloseAt()).isNull();
        assertThat(sessions.markPrintSent(session, OWNER)).as("刷り直しで刻む").isTrue();
        assertThat(autoCloseAt()).isNotNull();
    }

    @Test @DisplayName("確認の後に刷った（従来の順）: 刷った時刻から 30 秒")
    void confirmThenPrintStillStampsAtPrint() {
        sessions.confirm(session, device, "{}", "DETAILS");
        assertThat(autoCloseAt()).as("まだ刷っていない").isNull();
        assertThat(sessions.markPrintSent(session, OWNER)).isTrue();
        assertThat(autoCloseAt()).isNotNull();
    }
}
