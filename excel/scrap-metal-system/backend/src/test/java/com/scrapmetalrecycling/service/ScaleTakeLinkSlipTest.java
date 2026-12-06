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

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 保存前に取り入れた行へ伝票の番号を書く（実 DB）。本番は 36 行とも空だった */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("秤の取り入れを伝票へ結ぶ（実 DB）")
class ScaleTakeLinkSlipTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scale_link").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private ScaleReadingHub hub;
    private ScaleTakeService svc;

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void fresh() {
        jdbc.update("DELETE FROM scale_takes");
        hub = new ScaleReadingHub(new ScaleTestClock());
        ScaleSettingsService settings = mock(ScaleSettingsService.class);
        when(settings.get()).thenReturn(new ScaleSettingsService.Settings(false, true, null, new BigDecimal("10")));
        svc = new ScaleTakeService(hub, settings, jdbc);
    }

    private long take(String value, String ref, Long slipId, ScaleTakeService.Channel ch) {
        long seq = hub.report("truck", new BigDecimal(value), true, "office").seq();
        var r = svc.take("truck", seq, ch, "op", new ScaleTakeService.Target(ref, slipId, 0, "gross"));
        assertThat(r.ok()).isTrue();
        return seq;
    }

    private List<Long> slipsOf(String value) {
        return jdbc.queryForList("SELECT target_slip_id FROM scale_takes WHERE raw_value = ?", Long.class, new BigDecimal(value));
    }

    @Test void 保存前の行だけに番号が入り_他の伝票の行は動かない() {
        take("5620", "ref-a", null, ScaleTakeService.Channel.PC);
        take("5540", "ref-a", 7L, ScaleTakeService.Channel.PC);
        take("3000", "ref-b", null, ScaleTakeService.Channel.PC);
        assertThat(svc.linkSlip("ref-a", 100L)).isEqualTo(1);
        assertThat(slipsOf("5620")).containsExactly(100L);
        assertThat(slipsOf("5540")).containsExactly(7L);
        assertThat(slipsOf("3000")).containsExactly((Long) null);
    }

    @Test void 捨てた行と外場の行には書かない() {
        long seq = take("5620", "ref-a", null, ScaleTakeService.Channel.PC);
        svc.discard("truck", seq, ScaleTakeService.Channel.PC, "op");
        take("5540", "ref-a", null, ScaleTakeService.Channel.FIELD);
        assertThat(svc.linkSlip("ref-a", 100L)).isZero();
    }
}
