package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.service.FieldCatalogService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 実 PostgreSQL・全移行の後の CHECK {@code sw_source_unassigned_product}。{@code FieldBusinessGarbageReadingTest} は
 * JDBC を mock するので、本番で 500 になったゴミの insert（2026-11-07）をここでしか捕まえられない。
 * 親の行は作らず外部キーだけ止める（session_replication_role=replica でも CHECK は効く）。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("外場の記録源の CHECK: ゴミと品名未入力の 2 つの哨兵だけが品目なしで入る")
class FieldGarbageReadingConstraintIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final String SHA = "a".repeat(64);

    @BeforeAll static void migrate() {
        Flyway.configure().dataSource(PG.getJdbcUrl(), PG.getUsername(), PG.getPassword())
            .locations("classpath:db/migration").load().migrate();
        var ds = new SingleConnectionDataSource(PG.getJdbcUrl(), PG.getUsername(), PG.getPassword(), true);
        jdbc = new JdbcTemplate(ds);
        jdbc.execute("SET session_replication_role=replica");
    }

    private void insert(Long product, String unit, String revision) {
        jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,line_id_snapshot,epoch,line_version_snapshot,"
            + "product_id_snapshot,unit_code,master_revision,source,raw_inputs_json_text,gross,deduction,tare,dust_rate,measurement_version,"
            + "original_actor_kind,original_actor_id_text,original_device_key,committed_actor_kind,committed_actor_id_text,committed_device_key,"
            + "committed_request_id,committed_at_ms) VALUES (?,?,1,'l',1,1,?,?,?,'small','{}',9,0,0,0,2,'K','I','D','K','I','D','R',1)",
            UUID.randomUUID(), UUID.randomUUID().toString(), product, unit, revision);
    }

    @Test @DisplayName("🔴 ゴミ（品目なし・GARBAGE_REVISION・kg）が入る")
    void garbageIsRecorded() {
        assertThatCode(() -> insert(null, "kg", FieldCatalogService.GARBAGE_REVISION)).doesNotThrowAnyException();
    }

    @Test @DisplayName("品名未入力（品目なし・0 が 64 個・kg）と品目ありは今までどおり入る")
    void existingShapesStillRecorded() {
        assertThatCode(() -> insert(null, "kg", "0".repeat(64))).doesNotThrowAnyException();
        assertThatCode(() -> insert(7L, "kg", SHA)).doesNotThrowAnyException();
        assertThatCode(() -> insert(7L, "個", SHA)).doesNotThrowAnyException();
    }

    @Test @DisplayName("品目なしに本物の revision、品目ありに哨兵、品目なしで kg 以外は入らない")
    void mismatchesStayRefused() {
        assertThatThrownBy(() -> insert(null, "kg", SHA)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(7L, "kg", FieldCatalogService.GARBAGE_REVISION)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(7L, "kg", "0".repeat(64))).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(null, "個", FieldCatalogService.GARBAGE_REVISION)).isInstanceOf(DataIntegrityViolationException.class);
    }
}
