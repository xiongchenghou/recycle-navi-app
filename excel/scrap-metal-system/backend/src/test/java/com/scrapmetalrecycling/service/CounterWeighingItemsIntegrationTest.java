package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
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
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 計量中の品目数（G3・裁定 185 ②）: 件数だけを display_json に置く（実 DB）。
 * 明細を送った後・終わった受付には書かない／明細なしの差し替えで消さない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("計量中の品目数: 件数だけ・明細の後は書かない（実 DB）")
class CounterWeighingItemsIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private static final ObjectMapper JSON = new ObjectMapper();
    /** 受付の担当者（fixture の operator_id=1）・他の操作員・管理者 */
    private static final CurrentActor OWNER = new CurrentActor(1L, "op01", "合成担当", "OPERATOR", Set.of());
    private static final CurrentActor OTHER = new CurrentActor(2L, "op02", "合成同僚", "OPERATOR", Set.of());
    private static final CurrentActor ADMIN = new CurrentActor(9L, "admin", "合成管理者", "ADMIN", Set.of());
    private UUID device, session;

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,slips CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        session = session("IN_PROGRESS", "{\"mode\":\"PURCHASE\"}");
    }

    private UUID session(String status, String display) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                        + "created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','PROFILE',?,?,"
                        + "CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP - interval '1 hour',CURRENT_TIMESTAMP+interval '3 minutes')",
                id, device, status, display);
        return id;
    }

    private void setDisplay(String json) {
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", json, session);
    }

    private JsonNode display(UUID id) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, id));
    }

    private String updatedAt(UUID id) {
        return jdbc.queryForObject("SELECT updated_at::text FROM counter_sessions WHERE id=?", String.class, id);
    }

    @Test @DisplayName("件数を置く・変われば書き直す・0 は鍵ごと消す・99 で頭打ち")
    void setChangeClearCap() throws Exception {
        sessions.updateWeighingItems(session, 2, OWNER);
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(2);
        assertThat(display(session).path("mode").asText()).isEqualTo("PURCHASE");
        sessions.updateWeighingItems(session, 3, OWNER);
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(3);
        sessions.updateWeighingItems(session, 0, OWNER);
        assertThat(display(session).has("weighingItems")).isFalse();
        sessions.updateWeighingItems(session, 250, OWNER);
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(99);
    }

    @Test @DisplayName("同じ件数なら書かない（updated_at が動かない）")
    void unchangedDoesNotWrite() {
        String initial = updatedAt(session);
        sessions.updateWeighingItems(session, 0, OWNER);
        assertThat(updatedAt(session)).as("0→0 も書かない").isEqualTo(initial);
        sessions.updateWeighingItems(session, 4, OWNER);
        String first = updatedAt(session);
        jdbc.update("UPDATE counter_sessions SET updated_at = updated_at - interval '1 minute' WHERE id=?", session);
        String rewound = updatedAt(session);
        sessions.updateWeighingItems(session, 4, OWNER);
        assertThat(updatedAt(session)).isEqualTo(rewound).isNotEqualTo(first);
    }

    @Test @DisplayName("負数・null は断る")
    void rejectsInvalid() {
        assertThatThrownBy(() -> sessions.updateWeighingItems(session, -1, OWNER)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.updateWeighingItems(session, null, OWNER)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test @DisplayName("明細を送った後は書かない")
    void ignoredAfterDetails() throws Exception {
        setDisplay("{\"mode\":\"PURCHASE\",\"items\":[]}");
        sessions.updateWeighingItems(session, 5, OWNER);
        assertThat(display(session).path("weighingItems").asInt()).as("空の items は明細なし").isEqualTo(5);
        setDisplay("{\"mode\":\"PURCHASE\",\"items\":[{\"productName\":\"合成\"}]}");
        sessions.updateWeighingItems(session, 6, OWNER);
        assertThat(display(session).has("weighingItems")).isFalse();
    }

    @Test @DisplayName("終わった受付には書かない・例外も出さない（PC を止めない）")
    void ignoredWhenEnded() throws Exception {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        assertThatCode(() -> sessions.updateWeighingItems(session, 3, OWNER)).doesNotThrowAnyException();
        assertThat(display(session).has("weighingItems")).isFalse();
        assertThatCode(() -> sessions.updateWeighingItems(UUID.randomUUID(), 3, OWNER)).doesNotThrowAnyException();
    }

    @Test @DisplayName("明細なしの差し替えで件数を残し、明細を送ったら消える")
    void displayPushKeepsUntilDetails() throws Exception {
        sessions.updateWeighingItems(session, 3, OWNER);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"customerName\":\"合成\"}");
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(3);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"weighingItems\":50}");
        assertThat(display(session).path("weighingItems").asInt()).as("PC の送った値は使わない").isEqualTo(3);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"weighingItems\":7,\"items\":[{\"productName\":\"合成\"}]}");
        assertThat(display(session).has("weighingItems")).isFalse();
    }

    @Test @DisplayName("権限監査 F1: 他の操作員の受付には書けない（403）・管理者は書ける・担当者を確かめられない呼び出しは断る")
    void onlyOwnerOrAdmin() throws Exception {
        assertThatThrownBy(() -> sessions.updateWeighingItems(session, 3, OTHER))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThat(display(session).has("weighingItems")).as("断った便は書かない").isFalse();
        assertThatThrownBy(() -> sessions.updateWeighingItems(session, 3, null))
                .isInstanceOf(ForbiddenOperationException.class);
        sessions.updateWeighingItems(session, 4, ADMIN);
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(4);
        sessions.updateWeighingItems(session, 5, OWNER);
        assertThat(display(session).path("weighingItems").asInt()).isEqualTo(5);
    }

    @Test @DisplayName("権限監査 B6: 担当者の無い受付は DB が作らせない（operator_id は NOT NULL）")
    void sessionAlwaysHasAnOwner() {
        assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                + "WHERE table_name = 'counter_sessions' AND column_name = 'operator_id'", String.class))
                .as("NULL を許すと「担当者の無い受付」が生まれる。そのときは updateWeighingItems の owner == null の枝だけが守り（CounterSessionServiceTest.WeighingItemsWithoutOwner）")
                .isEqualTo("NO");
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_sessions SET operator_id = NULL WHERE id=?", session))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
