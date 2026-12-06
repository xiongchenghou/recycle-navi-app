package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** 「看车牌」・F8 の答えを大秤の記録へ結ぶ（大王 2026-12-05 問答卡「读出就自动绑（推荐）」）。番号・地名は全部架空。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("看车牌の答えを大秤の記録へ結ぶ（実 DB）")
class ScalePlateLookBinderTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("plate_bind").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private ScalePlateLookBinder binder;
    private ScaleReadingHub hub;

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void fresh() {
        jdbc.update("DELETE FROM scale_history_plates");
        jdbc.update("DELETE FROM scale_history_events");
        binder = new ScalePlateLookBinder(jdbc);
        hub = new ScaleReadingHub(new ScaleTestClock()); // 2026-10-24 10:00 JST
    }

    private static LocalDateTime at(String hhmmss) {
        return LocalDateTime.parse("2026-10-24T" + hhmmss);
    }

    private static final LocalDateTime NOW = at("10:00:00");

    private long event(String kind, String value, String trip, String started, String ended) {
        return jdbc.queryForObject("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id) "
                        + "VALUES ('truck', ?, ?, ?, ?, ?, 'office') RETURNING id", Long.class,
                kind, new BigDecimal(value), Timestamp.valueOf(at(trip)), Timestamp.valueOf(at(started)),
                ended == null ? null : Timestamp.valueOf(at(ended)));
    }

    private static ScalePlateLookBinder.Plate f8(String taken, String no, String region, String cls, String kana) {
        boolean full = no != null && region != null && cls != null && kana != null;
        return new ScalePlateLookBinder.Plate(full ? "SOLID" : "WEAK", no, region, cls, kana, full, 2, "F8", at(taken));
    }

    private Map<String, Object> row(long eventId) {
        List<Map<String, Object>> r = jdbc.queryForList("SELECT * FROM scale_history_plates WHERE event_id = ?", eventId);
        return r.isEmpty() ? null : r.get(0);
    }

    private void yard(long eventId, ScalePlate p) {
        new ScalePlateSnapshotService(jdbc, hub, null).write(eventId, p, at("09:59:00"));
    }

    @Test
    @DisplayName("撮った時刻の計量の 700kg 以上の安定読数すべてへ、読めた要素だけを書く。PEAK・人の歩き・別の計量へは書かない")
    void bindsWholeTripReadElementsOnly() {
        long first = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        long again = event("STABLE", "5600", "08:59:40", "09:01:00", "09:01:40");
        long peak = event("PEAK", "6000", "08:59:40", "08:59:40", "09:01:50");
        long person = event("STABLE", "70", "08:59:40", "09:00:40", "09:00:50");
        long before = event("STABLE", "3000", "08:50:00", "08:50:10", "08:51:00");

        int n = binder.bind(f8("09:00:10", "1234", null, null, "す"), NOW);

        assertThat(n).isEqualTo(2);
        assertThat(row(first)).containsEntry("plate_no", "1234").containsEntry("plate_kana", "す")
                .containsEntry("plate_region", null).containsEntry("plate_class", null)
                .containsEntry("state", "WEAK").containsEntry("source", "F8").containsEntry("full_read", false)
                .containsEntry("look_taken_at", Timestamp.valueOf(at("09:00:10")));
        assertThat(row(again)).containsEntry("plate_no", "1234");
        assertThat(row(peak)).isNull();
        assertThat(row(person)).isNull();
        assertThat(row(before)).as("前の車").isNull();
    }

    @Test
    @DisplayName("最後の安定が 30 秒より前に終わっていれば、もう降りた車なので結ばない。止まっている最中（終わり無し）は結ぶ")
    void graceAfterTruckLeft() {
        long done = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        assertThat(binder.bind(f8("09:01:01", "1234", "湘南", "330", "す"), NOW)).isZero();
        assertThat(binder.bind(f8("09:00:59", "1234", "湘南", "330", "す"), NOW)).isEqualTo(1);
        assertThat(row(done)).containsEntry("state", "SOLID").containsEntry("full_read", true);

        long onScale = event("STABLE", "7000", "09:30:00", "09:30:10", null);
        assertThat(binder.bind(f8("09:35:00", "5678", null, null, null), NOW)).isEqualTo(1);
        assertThat(row(onScale)).containsEntry("plate_no", "5678");
    }

    @Test
    @DisplayName("前の車が降りた直後、次の車がまだ安定していない（PEAK・軽い読みだけ）なら、前の車へは結ばない（Codex #1933）")
    void newTripWithoutStableDoesNotFallBackToThePreviousCar() {
        long previous = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        event("PEAK", "3000", "09:00:40", "09:00:40", "09:00:55");
        event("STABLE", "300", "09:00:40", "09:00:45", null);

        assertThat(binder.bind(f8("09:00:50", "5678", "湘南", "330", "す"), NOW)).isZero();
        assertThat(row(previous)).as("前の車の記録に次の車の番号を書かない").isNull();
    }

    @Test
    @DisplayName("来場の自動読みは SOLID だけ残し、それ以外（待読・なし・弱い）は看车牌で上書きする")
    void yardSolidIsKept() {
        long solid = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        long unread = event("STABLE", "5600", "08:59:40", "09:01:00", "09:01:40");
        yard(solid, new ScalePlate(ScalePlate.State.SOLID, "9999", "なにわ", "100", "あ", true, 2, "TRUCK", 9L));
        yard(unread, ScalePlate.unread());

        binder.bind(f8("09:00:10", "1234", null, null, null), NOW);

        assertThat(row(solid)).containsEntry("plate_no", "9999").containsEntry("source", "YARD");
        assertThat(row(unread)).containsEntry("plate_no", "1234").containsEntry("source", "F8").containsEntry("state", "WEAK");
    }

    @Test
    @DisplayName("看车牌どうしは要素の多いほう。同数なら後に撮ったほう。先読みは同じ撮影を人が見たら F8 に変わる")
    void lookVersusLook() {
        long e = event("STABLE", "5620", "08:59:40", "09:00:00", "09:01:30");
        binder.bind(f8("09:00:05", "1234", null, null, "す"), NOW);
        binder.bind(f8("09:00:20", "1234", null, null, null), NOW);
        assertThat(row(e)).as("要素が減る答えでは上書きしない").containsEntry("plate_kana", "す");

        binder.bind(f8("09:00:30", "1235", null, null, "た"), NOW);
        assertThat(row(e)).as("同数なら後").containsEntry("plate_no", "1235").containsEntry("plate_kana", "た");
        binder.bind(f8("09:00:25", "1236", null, null, "ち"), NOW);
        assertThat(row(e)).as("同数でも前に撮ったものでは戻さない").containsEntry("plate_no", "1235");

        long e2 = event("STABLE", "6000", "09:10:00", "09:10:10", "09:11:00");
        binder.bind(new ScalePlateLookBinder.Plate("SOLID", "4321", "湘南", "330", "す", true, 2, "PREFETCH", at("09:10:12")), NOW);
        assertThat(row(e2)).containsEntry("source", "PREFETCH");
        binder.bind(new ScalePlateLookBinder.Plate("SOLID", "4321", "湘南", "330", "す", true, 2, "F8", at("09:10:12")), NOW);
        assertThat(row(e2)).containsEntry("source", "F8");
    }

    @Test
    @DisplayName("何も読めていない答えは書かない")
    void emptyIsNotWritten() {
        long e = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        assertThat(binder.bind(f8("09:00:10", null, null, null, null), NOW)).isZero();
        assertThat(row(e)).isNull();
    }

    @Test
    @DisplayName("同じ車が後でもう一度止まったら、記録の巡回が看车牌の答えを写す。来場の自動読みには聞かない")
    void snapshotCopiesLookToLaterStable() {
        long first = event("STABLE", "5620", "08:59:40", "09:00:00", "09:00:30");
        binder.bind(f8("09:00:10", "1234", "湘南", "330", "す"), NOW);
        long later = event("STABLE", "5600", "08:59:40", "09:02:00", "09:02:40");
        long other = event("STABLE", "4000", "09:20:00", "09:20:10", "09:20:40");

        List<LocalDateTime> asked = new ArrayList<>();
        @SuppressWarnings("unchecked")
        org.springframework.beans.factory.ObjectProvider<ScalePlateLookup> p = Mockito.mock(org.springframework.beans.factory.ObjectProvider.class);
        Mockito.when(p.getIfAvailable()).thenReturn((t, trip) -> {
            asked.add(t);
            return ScalePlate.unread();
        });
        ScalePlateSnapshotService snap = new ScalePlateSnapshotService(jdbc, hub, p);
        snap.lookBinder(binder);
        snap.sweep();

        assertThat(row(later)).containsEntry("plate_no", "1234").containsEntry("source", "F8").containsEntry("plate_region", "湘南");
        assertThat(asked).as("別の計量だけ来場の読みに聞く").containsExactly(at("09:20:10"));
        assertThat(row(other)).containsEntry("state", "UNREAD").containsEntry("source", "YARD");
        assertThat(row(first)).containsEntry("plate_no", "1234");
    }
}
