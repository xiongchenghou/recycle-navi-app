package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterVoiceSetService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** OCR の声の人（V188 仮番）を実 DB で: 移行直後は空＝既定・保存は 1 行のまま・表の CHECK */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: OCR の声の人（実 DB）")
class CounterVoiceSetIntegrationTest {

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

    @Autowired CounterVoiceSetService service;
    @Autowired JdbcTemplate jdbc;

    private static Integer rowsAsMigrated;

    @BeforeEach
    void clean() {
        if (rowsAsMigrated == null) {
            rowsAsMigrated = jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_set", Integer.class);
        }
        jdbc.update("DELETE FROM counter_voice_set");
    }

    @Test
    @DisplayName("移行直後は 1 行も無い＝既定")
    void migratedEmpty() {
        assertThat(rowsAsMigrated).isZero();
        assertThat(service.state().guideVoice()).isEqualTo("bp_bonnie");
        assertThat(service.state().updatedBy()).isNull();
    }

    @Test
    @DisplayName("2 回保存しても 1 行・最後の人と値が残る")
    void upsertKeepsOneRow() {
        service.change(new CounterVoiceSetService.ChangeIn("vv_metan", "bp_minimi", "en_skye"), "admin");
        service.change(new CounterVoiceSetService.ChangeIn(null, "bp_poppy", null), "boss");
        CounterVoiceSetService.StateOut s = service.state();
        assertThat(s.guideVoice()).isEqualTo("vv_metan");
        assertThat(s.slotVoice()).isEqualTo("bp_poppy");
        assertThat(s.slotVoiceEn()).isEqualTo("en_skye");
        assertThat(s.updatedBy()).isEqualTo("boss");
        assertThat(s.updatedAt()).isNotNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_set", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("表は 1 行だけ・声の名前は英小文字と数字と _ だけ")
    void tableChecks() {
        assertThatThrownBy(() -> jdbc.update("INSERT INTO counter_voice_set (id, guide_voice, slot_voice, slot_voice_en) VALUES (2,'a','a','a')"))
                .hasMessageContaining("check");
        assertThatThrownBy(() -> jdbc.update("INSERT INTO counter_voice_set (id, guide_voice, slot_voice, slot_voice_en) VALUES (1,'../x','a','a')"))
                .hasMessageContaining("check");
    }
}
