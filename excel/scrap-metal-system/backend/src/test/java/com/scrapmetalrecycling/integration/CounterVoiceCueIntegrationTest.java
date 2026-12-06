package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterVoiceCueService;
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

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** OCR の音声案内の開関（V165）を実 DB で: 移行直後は全部オン・切る・戻す・同じ句は 1 行 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: OCR の音声案内の開関（実 DB）")
class CounterVoiceCueIntegrationTest {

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

    @Autowired CounterVoiceCueService service;
    @Autowired JdbcTemplate jdbc;

    private static Integer rowsAsMigrated;

    @BeforeEach
    void clean() {
        if (rowsAsMigrated == null) {
            rowsAsMigrated = jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_cue_settings", Integer.class);
        }
        jdbc.update("DELETE FROM counter_voice_cue_settings");
    }

    @Test
    @DisplayName("移行直後は 1 行も無い＝全部オン")
    void migratedEmpty() {
        assertThat(rowsAsMigrated).isZero();
        assertThat(service.forAgent().disabled()).isEmpty();
    }

    @Test
    @DisplayName("切る → 戻す。同じ句は 1 行のまま・誰が変えたかが残る")
    void offThenOn() {
        service.change(new CounterVoiceCueService.ChangesIn(Map.of("p04", false, "takeBack", false)), "admin");
        assertThat(service.forAgent().disabled()).containsExactly("p04", "takeBack");
        service.change(new CounterVoiceCueService.ChangesIn(Map.of("p04", true)), "boss");
        assertThat(service.forAgent().disabled()).containsExactly("takeBack");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_cue_settings WHERE cue='p04'", Integer.class)).isEqualTo(1);
        assertThat(service.state().updatedBy()).isEqualTo("boss");
    }

    @Test
    @DisplayName("表の CHECK が形の合わない句名を止める")
    void checkConstraint() {
        assertThatThrownBy(() -> jdbc.update("INSERT INTO counter_voice_cue_settings (cue, enabled) VALUES ('a b', FALSE)"))
                .isInstanceOf(Exception.class);
    }
}
