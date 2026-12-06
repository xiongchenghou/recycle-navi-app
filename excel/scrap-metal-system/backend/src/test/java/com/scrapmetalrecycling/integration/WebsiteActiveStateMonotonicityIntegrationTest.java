package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CatalogStateResponseValidator;
import com.scrapmetalrecycling.service.WebsiteActiveStateService;
import org.junit.jupiter.api.BeforeEach;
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

import java.time.OffsetDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 官网 active-state 基線の単調性（復審003 P2-02、実 DB）。
 *
 * <h2>何が足りなかったか</h2>
 * <p>{@link WebsiteActiveStateService#recordObservation} の CAS は observedAt（相手が
 * 名乗った観測時刻）だけで「進めるか」を決めていた。時刻さえ新しければ、publisherEpoch や
 * revision が矛盾して低い応答（順序の乱れた並行 query、バグ、巻き戻った官网）でも基線を
 * 書き換えてしまえた。ここでは実 PostgreSQL に対して「新しいが逆行した」観測を直接 3 パターン
 * 投げ、いずれも基線が動かないことを確認する。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 官网 active-state 基線の epoch／revision 単調性（実 DB）")
class WebsiteActiveStateMonotonicityIntegrationTest {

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

    @Autowired JdbcTemplate jdbc;
    @Autowired WebsiteActiveStateService activeState;

    @BeforeEach
    void reset() {
        jdbc.update("UPDATE website_active_state_current SET snapshot_id=NULL, source_mode=NULL, "
                + "publisher_epoch=0, publication_ready=FALSE, current_active_revision=NULL, "
                + "current_active_checksum=NULL, shadow_accepted=FALSE, current_shadow_epoch=NULL, "
                + "last_accepted_source_version=NULL, observed_at=NULL WHERE id=1");
        jdbc.update("UPDATE price_shadow_state SET observed_shadow_epoch=NULL, "
                + "observed_last_accepted_version=NULL, observed_at=NULL WHERE id=1");
        jdbc.update("DELETE FROM website_active_state_snapshots");
    }

    private CatalogStateResponseValidator.StateObservation observation(
            long epoch, Long revision, String checksum, OffsetDateTime observedAt) {
        // ck_active_state_mode_shadow_pair（V45）: web_order_active は shadowAccepted=true と
        // ペアでなければならない契約なので、ここでも本物の応答と同じ形にする。
        return new CatalogStateResponseValidator.StateObservation(
                UUID.randomUUID().toString(), "web_order_active", epoch, revision != null,
                revision, checksum, true, UUID.randomUUID().toString(), 0L, observedAt);
    }

    @Test
    @DisplayName("epoch が逆行した新しい観測は、時刻が新しくても基線を書き換えない")
    void epochRegressionIsRejectedEvenWithNewerTimestamp() {
        OffsetDateTime t0 = OffsetDateTime.now();
        activeState.recordObservation(observation(5, 100L, "sha256:" + "a".repeat(64), t0));

        activeState.recordObservation(observation(3, 999L, "sha256:" + "b".repeat(64), t0.plusSeconds(10)));

        var current = activeState.latestObservation().orElseThrow();
        assertThat(current.publisherEpoch()).as("epoch は 5 のまま（3 に巻き戻らない）").isEqualTo(5);
        assertThat(current.currentActiveRevision()).isEqualTo(100L);
    }

    @Test
    @DisplayName("同一 epoch 内で revision が逆行した新しい観測は基線を書き換えない")
    void revisionRegressionWithinSameEpochIsRejected() {
        OffsetDateTime t0 = OffsetDateTime.now();
        activeState.recordObservation(observation(5, 200L, "sha256:" + "c".repeat(64), t0));

        activeState.recordObservation(observation(5, 50L, "sha256:" + "d".repeat(64), t0.plusSeconds(10)));

        var current = activeState.latestObservation().orElseThrow();
        assertThat(current.currentActiveRevision()).as("revision は 200 のまま（50 に巻き戻らない）").isEqualTo(200L);
    }

    @Test
    @DisplayName("epoch が進んだときは revision がリセットされても受理する（新しい発布サイクル）")
    void revisionResetIsAcceptedWhenEpochAdvances() {
        OffsetDateTime t0 = OffsetDateTime.now();
        activeState.recordObservation(observation(5, 500L, "sha256:" + "e".repeat(64), t0));

        activeState.recordObservation(observation(6, 1L, "sha256:" + "f".repeat(64), t0.plusSeconds(10)));

        var current = activeState.latestObservation().orElseThrow();
        assertThat(current.publisherEpoch()).isEqualTo(6);
        assertThat(current.currentActiveRevision()).as("epoch 進行後は revision 1 でも正常受理").isEqualTo(1L);
    }

    @Test
    @DisplayName("shadow: 同一 epoch 内で version が逆行した観測は shadow 基線を書き換えない")
    void shadowVersionRegressionWithinSameEpochIsRejected() {
        String shadowEpoch = UUID.randomUUID().toString();
        OffsetDateTime t0 = OffsetDateTime.now();
        CatalogStateResponseValidator.StateObservation first = new CatalogStateResponseValidator.StateObservation(
                UUID.randomUUID().toString(), "web_order_shadow", 5, false, null, null,
                true, shadowEpoch, 10L, t0);
        activeState.recordObservation(first);

        CatalogStateResponseValidator.StateObservation lateRegressed = new CatalogStateResponseValidator.StateObservation(
                UUID.randomUUID().toString(), "web_order_shadow", 5, false, null, null,
                true, shadowEpoch, 2L, t0.plusSeconds(10));
        activeState.recordObservation(lateRegressed);

        Long version = jdbc.queryForObject(
                "SELECT observed_last_accepted_version FROM price_shadow_state WHERE id=1", Long.class);
        assertThat(version).as("同一 shadow epoch 内では 10 のまま（2 に巻き戻らない）").isEqualTo(10L);
    }
}
