package com.scrapmetalrecycling.service;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 秤の自動読取の移行（既定 OFF・一つの読数は一行）を実 DB で確かめる */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("秤の自動読取（実 DB）")
class ScaleAutoReadPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scale_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    /** 移行が書いたままの設定行（@BeforeEach が戻す前に読む —— 戻した後に読むと既定 OFF を確かめたことにならない） */
    private static Map<String, Object> rowAsMigrated;
    private final ScaleTestClock clock = new ScaleTestClock();
    private ScaleReadingHub hub;
    private ScaleSettingsService settings;
    private ScaleTakeService takes;

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        rowAsMigrated = jdbc.queryForMap("SELECT * FROM scale_settings WHERE id = 1");
    }

    @BeforeEach
    void fresh() {
        jdbc.update("DELETE FROM scale_takes");
        jdbc.update("UPDATE scale_settings SET small_enabled = FALSE, truck_enabled = FALSE, small_step = 0.5, truck_step = NULL, "
                + "updated_at = NULL, updated_by = NULL");
        hub = new ScaleReadingHub(clock);
        settings = new ScaleSettingsService(jdbc, hub, clock);
        takes = new ScaleTakeService(hub, settings, jdbc);
    }

    @Test void bothSwitchesAreOffAfterMigration() {
        var row = rowAsMigrated;
        assertThat(row.get("small_enabled")).isEqualTo(false);
        assertThat(row.get("truck_enabled")).isEqualTo(false);
        assertThat((BigDecimal) row.get("small_step")).isEqualByComparingTo("0.5");
        assertThat(row.get("truck_step")).as("大秤の単位は未決定").isNull();
        assertThat(row.get("updated_at")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_settings", Integer.class)).isEqualTo(1);
    }

    @Test void offWritesNothingOnWritesOneRow() {
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        assertThat(takes.take("small", s, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("DISABLED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_takes", Integer.class)).isZero();

        settings.update(true, null, "admin");
        var r = takes.take("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(r.ok()).isTrue();
        var row = jdbc.queryForMap("SELECT source, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, channel, taken_by, "
                + "boot_id, reading_seq FROM scale_takes");
        assertThat((BigDecimal) row.get("step")).isEqualByComparingTo("0.5");
        assertThat(row.get("small_enabled_at")).isEqualTo(true);
        assertThat(row.get("truck_enabled_at")).isEqualTo(false);
        assertThat(row.get("source")).isEqualTo("small");
        assertThat((BigDecimal) row.get("raw_value")).isEqualByComparingTo("12.7");
        assertThat((BigDecimal) row.get("taken_value")).isEqualByComparingTo("12.5");
        assertThat(row.get("channel")).isEqualTo("PC");
        assertThat(row.get("taken_by")).isEqualTo("op");
        assertThat(row.get("boot_id")).isEqualTo(hub.bootId());
        assertThat(row.get("reading_seq")).isEqualTo(s);
        assertThat(jdbc.queryForObject("SELECT updated_by FROM scale_settings", String.class)).isEqualTo("admin");
        assertThat(jdbc.queryForMap("SELECT target_ref, target_slip_id, target_row, target_field FROM scale_takes").values())
                .as("入れた先を知らせない取り入れも入る").containsOnlyNulls();
    }

    @Test void targetIsStoredAndBadTargetsAreRefusedByTheTable() {
        settings.update(true, null, "admin");
        long s = hub.report("small", new BigDecimal("8.2"), true, "pi").seq();
        assertThat(takes.take("small", s, ScaleTakeService.Channel.PC, "op", new ScaleTakeService.Target("tab-7", 1234L, 2, "gross")).ok()).isTrue();
        var row = jdbc.queryForMap("SELECT target_ref, target_slip_id, target_row, target_field FROM scale_takes");
        assertThat(row.get("target_ref")).isEqualTo("tab-7");
        assertThat(((Number) row.get("target_slip_id")).longValue()).as("伝票 id に外部キーは無い（無い伝票でも取り入れは止まらない）").isEqualTo(1234L);
        assertThat(((Number) row.get("target_row")).intValue()).isEqualTo(2);
        assertThat(row.get("target_field")).isEqualTo("gross");

        String sql = "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, "
                + "unit, channel, taken_by, taken_at, target_row, target_field) VALUES ('small', 'b', ?, 1, 1, 0.5, TRUE, FALSE, 'kg', 'PC', 'op', now(), ?, ?)";
        jdbc.update(sql, 90, 99, "tare"); // 対照: 正しい行は入る
        assertThatThrownBy(() -> jdbc.update(sql, 91, 100, "tare")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(sql, 92, 1, "price")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, "
                + "truck_enabled_at, unit, channel, taken_by, taken_at, target_slip_id) VALUES ('small', 'b', 93, 1, 1, 0.5, TRUE, FALSE, 'kg', 'PC', 'op', now(), 0)"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void truckIsRefusedUntilItsStepIsSet() {
        settings.update(null, true, "admin");
        long s = hub.report("truck", new BigDecimal("12345.6"), true, "pi").seq();
        assertThat(takes.take("truck", s, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("STEP_UNSET");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_takes", Integer.class)).isZero();

        settings.update(null, null, null, new BigDecimal("10"), "admin");
        var r = takes.take("truck", s, ScaleTakeService.Channel.PC, "op");
        assertThat(r.ok()).isTrue();
        assertThat(r.value().toPlainString()).isEqualTo("12340.0");
        var row = jdbc.queryForMap("SELECT step, small_enabled_at, truck_enabled_at FROM scale_takes");
        assertThat((BigDecimal) row.get("step")).isEqualByComparingTo("10");
        assertThat(row.get("small_enabled_at")).isEqualTo(false);
        assertThat(row.get("truck_enabled_at")).isEqualTo(true);
        assertThat((BigDecimal) jdbc.queryForObject("SELECT small_step FROM scale_settings", BigDecimal.class))
                .as("片方の単位を変えても、もう片方は変わらない").isEqualByComparingTo("0.5");
    }

    @Test void takeModeIsStoredAsTakenAndOldStyleRowsAreStable() {
        // 大秤データ活用 第 1・2 条: 取り方を実 DB の列に残す（普通の取り入れは列を書かず既定の STABLE）
        settings.update(null, true, "admin");
        settings.update(null, null, null, new BigDecimal("10"), "admin");
        long s1 = hub.report("truck", new BigDecimal("8860"), true, "pc").seq();
        assertThat(takes.take("truck", s1, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
        long s2 = hub.report("truck", new BigDecimal("8850"), true, "pc").seq();
        hub.report("truck", BigDecimal.ZERO, true, "pc"); // 車が降りた
        var left = takes.takeRecent(ScaleTakeService.Mode.JUST_LEFT, s2, null, ScaleTakeService.Channel.PC, "op", null);
        assertThat(left.ok()).isTrue();
        assertThat(left.takeId()).isNotNull();
        hub.report("truck", new BigDecimal("6150"), false, "pc"); // 次の車が揺れ続ける
        for (int i = 0; i < 10; i++) {
            clock.advance(java.time.Duration.ofSeconds(1));
            hub.report("truck", new BigDecimal(i % 2 == 0 ? "6170" : "6150"), false, "pc");
        }
        var mode = hub.swing("truck", clock.instant()).mode();
        var swing = takes.takeRecent(ScaleTakeService.Mode.UNSTABLE, null, mode, ScaleTakeService.Channel.PC, "op", null);
        assertThat(swing.ok()).isTrue();

        assertThat(jdbc.queryForList("SELECT take_mode FROM scale_takes ORDER BY id", String.class))
                .containsExactly("STABLE", "JUST_LEFT", "UNSTABLE");
        var row = jdbc.queryForMap("SELECT raw_value, taken_value, reading_seq FROM scale_takes WHERE take_mode = 'JUST_LEFT'");
        assertThat((BigDecimal) row.get("raw_value")).isEqualByComparingTo("8850");
        assertThat(row.get("reading_seq")).as("元の読数の番号で残す（同じ読数の二重入れは一意索引が止める）").isEqualTo(s2);
        // 表が知らない取り方を断る
        assertThatThrownBy(() -> jdbc.update("UPDATE scale_takes SET take_mode = 'AVERAGE'"))
                .isInstanceOf(DataIntegrityViolationException.class);
        // 直前の値を取った読数を、関門を迂回してもう一度書こうとしても一意索引が止める
        assertThatThrownBy(() -> jdbc.update("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, "
                + "small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at) VALUES ('truck', ?, ?, 8850, 8850, 10, FALSE, TRUE, 'kg', 'PC', 'op', ?)",
                hub.bootId(), s2, LocalDateTime.now())).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void aSwingTakeDoesNotOccupyTheReadingThatSettlesAfterIt() {
        // A 11-12 実 DB 再現: 揺れで取った後に同じ値のまま安定すると番号は変わらない。普通の取り入れが TAKEN で断られていた
        settings.update(null, true, "admin");
        settings.update(null, null, null, new BigDecimal("10"), "admin");
        hub.report("truck", new BigDecimal("6150"), false, "pc");
        for (int i = 0; i < 10; i++) {
            clock.advance(java.time.Duration.ofSeconds(1));
            hub.report("truck", new BigDecimal(i % 2 == 0 ? "6170" : "6150"), false, "pc");
        }
        long swaySeq = hub.current("truck").seq();
        var swing = takes.takeRecent(ScaleTakeService.Mode.UNSTABLE, null, hub.swing("truck", clock.instant()).mode(),
                ScaleTakeService.Channel.PC, "op", null);
        assertThat(swing.ok()).isTrue();
        assertThat(swing.seq()).as("揺れの取り入れは読数の番号を占めない").isNotEqualTo(swaySeq);

        long settled = hub.report("truck", new BigDecimal("6150"), true, "pc").seq();
        assertThat(settled).as("前提: 同じ値のまま安定したので番号は進まない").isEqualTo(swaySeq);
        assertThat(takes.take("truck", settled, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("OK");
        assertThat(jdbc.queryForList("SELECT take_mode FROM scale_takes ORDER BY id", String.class)).containsExactly("UNSTABLE", "STABLE");

        // 揺れの取り入れは返ってきた番号で捨てられる
        var d = takes.discard("truck", swing.seq(), ScaleTakeService.Channel.PC, "op");
        assertThat(d.ok()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_takes WHERE take_mode = 'UNSTABLE' AND discarded_at IS NOT NULL", Integer.class)).isEqualTo(1);
    }

    @Test void changingOneStepKeepsTheOtherAndBadStepsAreRefused() {
        settings.update(null, null, null, new BigDecimal("20"), "admin");
        settings.update(null, null, new BigDecimal("1"), null, "admin");
        var row = jdbc.queryForMap("SELECT small_step, truck_step FROM scale_settings");
        assertThat((BigDecimal) row.get("small_step")).isEqualByComparingTo("1");
        assertThat((BigDecimal) row.get("truck_step")).as("小秤だけ変えても大秤は 20 のまま").isEqualByComparingTo("20");

        assertThatThrownBy(() -> settings.update(null, null, null, new BigDecimal("0.05"), "admin"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> settings.update(null, null, new BigDecimal("2000"), null, "admin"))
                .isInstanceOf(IllegalArgumentException.class);
        row = jdbc.queryForMap("SELECT small_step, truck_step FROM scale_settings");
        assertThat((BigDecimal) row.get("small_step")).isEqualByComparingTo("1");
        assertThat((BigDecimal) row.get("truck_step")).isEqualByComparingTo("20");
    }

    @Test void theSameReadingCannotBeWrittenTwiceEvenBypassingTheMemoryGate() {
        String sql = "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, "
                + "unit, channel, taken_by, taken_at) VALUES ('small', 'b1', 5, 10, 10, 0.5, TRUE, FALSE, 'kg', 'PC', 'op', ?)";
        jdbc.update(sql, LocalDateTime.now());
        assertThatThrownBy(() -> jdbc.update(sql, LocalDateTime.now())).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void checksRejectBadRows() {
        String sql = "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, "
                + "unit, channel, taken_by, taken_at) VALUES (?, 'b', ?, ?, ?, ?, TRUE, FALSE, 'kg', ?, 'op', now())";
        jdbc.update(sql, "small", 9, 1, 1, 0.5, "PC"); // 正しい行は入る（下の拒否が列の誤りで落ちていないことの対照）
        assertThatThrownBy(() -> jdbc.update(sql, "big", 1, 1, 1, 0.5, "PC")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(sql, "small", 2, 1, 2, 0.5, "PC")).as("切り上げは入らない").isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(sql, "small", 3, 1, 1, 0.5, "TABLET")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(sql, "small", 4, 1, 1, 0, "PC")).as("単位 0").isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE scale_settings SET truck_step = 0"))
                .as("設定の単位 0").isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void aDiscardedTakeCanBeTakenAgainAndBothRowsRemain() {
        settings.update(true, null, "admin");
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        assertThat(takes.take("small", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
        assertThat(takes.discard("small", s, ScaleTakeService.Channel.FIELD, "op").ok()).as("口が違えば触らない").isFalse();
        assertThat(takes.discard("small", s, ScaleTakeService.Channel.PC, "op2").ok()).as("人が違えば触らない").isFalse();
        assertThat(hub.current("small").taken()).isTrue();

        var d = takes.discard("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(d.ok()).isTrue();
        assertThat(d.released()).isTrue();
        assertThat(takes.discard("small", s, ScaleTakeService.Channel.PC, "op").ok()).as("二度目は印を付け直さない").isFalse();

        assertThat(takes.take("small", s, ScaleTakeService.Channel.PC, "op").ok()).as("同じ読数を取り直せる（一意索引は捨てた行を数えない）").isTrue();
        var rows = jdbc.queryForList("SELECT reading_seq, discarded_at, discarded_by FROM scale_takes ORDER BY id");
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).get("discarded_at")).isNotNull();
        assertThat(rows.get(0).get("discarded_by")).isEqualTo("op");
        assertThat(rows.get(1).get("discarded_at")).isNull();
        assertThat(takes.take("small", s, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("TAKEN");
    }

    @Test void theUniqueIndexStillRefusesTwoLiveRowsAndTheDiscardPairIsChecked() {
        String sql = "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, "
                + "unit, channel, taken_by, taken_at, discarded_at, discarded_by) VALUES ('small', 'b1', 6, 10, 10, 0.5, TRUE, FALSE, 'kg', 'PC', 'op', now(), ?, ?)";
        String live = sql.replace("?, ?)", "NULL, NULL)");
        jdbc.update(sql, LocalDateTime.now(), "op");   // 捨てた行
        jdbc.update(live);                             // 取り直した行（同じ番号でも入る）
        assertThatThrownBy(() -> jdbc.update(live)).as("捨てていない行は一つだけ").isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(sql.replace("'b1', 6", "'b1', 7").replace("?, ?)", "?, NULL)"), LocalDateTime.now()))
                .as("時刻と人は組").isInstanceOf(DataIntegrityViolationException.class);
    }
}
