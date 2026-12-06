package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.mapper.CounterScreenRepository;
import com.scrapmetalrecycling.service.CounterScreenService;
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

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * OCR 画面の録画（V156）の SQL を実 DB で（A 復審 2026-10-16 必修 2）。
 * 🔴 容量の上限中に生中継のためだけに置いた束（live_only）は<b>用量にも回放にも数えない</b>が、生中継は読める。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: OCR 画面録画の用量・回放・削除（実 DB）")
class CounterScreenRepositoryIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CounterScreenRepository repo;
    @Autowired CounterScreenService service;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 10, 16, 10, 0);
    private final UUID device = UUID.randomUUID();
    private final UUID page = UUID.randomUUID();

    /** V156 が入れたままの値。各テストの前に enabled を書き換えるので、最初の 1 回だけ書き換える前に控える */
    private static Boolean enabledAsMigrated;

    @BeforeEach
    void clean() {
        if (enabledAsMigrated == null) {
            enabledAsMigrated = jdbc.queryForObject("SELECT enabled FROM counter_screen_settings WHERE id = 1", Boolean.class);
        }
        jdbc.update("DELETE FROM counter_screen_chunks");
        jdbc.update("UPDATE counter_screen_settings SET enabled = TRUE WHERE id = 1");
    }

    private void chunk(int seq, int bytes, boolean liveOnly, LocalDateTime at) {
        repo.insert(device, "1 台目", page, seq, true, 1000L * seq, 1000L * seq + 999, "gzip",
                new byte[bytes], liveOnly, at);
    }

    @Test
    @DisplayName("V156 が入れる既定の設定行は「録画しない・2GB」（大王 2026-10-16: 上線は OFF）")
    void defaultSettingsRow() {
        Integer rows = jdbc.queryForObject("SELECT COUNT(*) FROM counter_screen_settings", Integer.class);
        Long quota = jdbc.queryForObject("SELECT quota_bytes FROM counter_screen_settings WHERE id = 1", Long.class);
        assertThat(rows).isEqualTo(1);
        assertThat(enabledAsMigrated).isFalse();
        assertThat(quota).isEqualTo(2L * 1024 * 1024 * 1024);
    }

    @Test
    @DisplayName("用量と回放は live_only を数えない・生中継は読める")
    void liveOnlyExcludedFromUsageAndReplay() {
        chunk(0, 100, false, T0);
        chunk(1, 30, false, T0.plusSeconds(1));
        chunk(2, 5000, true, T0.plusSeconds(2));

        assertThat(repo.usedBytes()).isEqualTo(130);
        // 回放（頁の一覧と区間）
        assertThat(repo.pagesBetween(T0.minusMinutes(1), T0.plusMinutes(1)))
                .singleElement().satisfies(p -> {
                    assertThat(p.chunks()).isEqualTo(2);
                    assertThat(p.bytes()).isEqualTo(130);
                });
        assertThat(repo.pageWindow(page, 0, 10_000, 100)).extracting(CounterScreenRepository.Chunk::seq)
                .containsExactly(0, 1);
        // 生中継は live_only も含めて読む
        assertThat(repo.fromId(device, 0, 100)).extracting(CounterScreenRepository.Chunk::seq)
                .containsExactly(0, 1, 2);
    }

    @Test
    @DisplayName("削除は消した束の合計バイトを返し、境目より新しい束は残す")
    void deleteReturnsBytes() {
        chunk(0, 100, false, T0);
        chunk(1, 40, true, T0.plusSeconds(10));
        chunk(2, 7, false, T0.plusMinutes(10));

        assertThat(repo.deleteReceivedBeforeReturningBytes(T0.plusMinutes(5))).isEqualTo(140);
        assertThat(repo.fromId(device, 0, 100)).extracting(CounterScreenRepository.Chunk::seq).containsExactly(2);
        assertThat(repo.deleteReceivedBeforeReturningBytes(T0.plusMinutes(5))).isZero();
    }

    @Test
    @DisplayName("live_only の掃除は live_only だけを消す")
    void deleteLiveOnlyOnly() {
        chunk(0, 10, false, T0);
        chunk(1, 10, true, T0);
        assertThat(repo.deleteLiveOnlyBefore(T0.plusMinutes(1))).isEqualTo(1);
        assertThat(repo.fromId(device, 0, 100)).extracting(CounterScreenRepository.Chunk::seq).containsExactly(0);
    }

    @Test
    @DisplayName("🔴 大王裁定: 録画を止めても生中継は読める・回放（一覧/区間）と用量には 1 バイトも出ない")
    void disabledKeepsLiveOnlyOutOfRecordings() {
        jdbc.update("UPDATE counter_screen_settings SET enabled = FALSE WHERE id = 1");
        UUID offPage = UUID.randomUUID();
        String payload = java.util.Base64.getEncoder().encodeToString(new byte[777]);
        CounterScreenService.AgentDirective d = service.append(device, "1 台目",
                new CounterScreenService.ChunkIn(offPage, 0, true, 1000L, 1999L, "gzip", payload));

        assertThat(d.record()).isTrue();
        assertThat(d.state()).isEqualTo(CounterScreenService.State.DISABLED);
        // 生中継は読める
        assertThat(service.live(device, null).chunks()).extracting(CounterScreenService.ChunkOut::pageId)
                .containsExactly(offPage);
        // 回放の一覧・区間・用量には出ない
        assertThat(service.recordings(com.scrapmetalrecycling.util.JstBusinessDate.today())).isEmpty();
        assertThat(repo.pageWindow(offPage, 0, 10_000, 100)).isEmpty();
        assertThat(repo.usedBytes()).isZero();
    }
}
