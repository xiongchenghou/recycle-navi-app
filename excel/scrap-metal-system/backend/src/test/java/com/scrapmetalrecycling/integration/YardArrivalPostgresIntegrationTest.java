package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.YardArrivalHub;
import com.scrapmetalrecycling.service.YardArrivalService;
import com.scrapmetalrecycling.service.YardPlateHistory;
import com.scrapmetalrecycling.service.YardArrivalService.Snapshot;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.YardArrivalRules.Arrival;
import com.scrapmetalrecycling.util.YardScaleRules.AtState;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleAt;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleNow;
import com.scrapmetalrecycling.util.YardScaleRules.State;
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
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単へ渡す来車の並びを<b>実 PostgreSQL</b>で確かめる。
 *
 * <p>判断そのものは {@code YardArrivalRulesTest}。ここで見るのは SQL の側 ——
 * 読めた行だけを拾うか・窓・伝票との突き合わせ・外す／戻すが V80 の CHECK と噛み合うか・
 * 小図だけを返すか。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("来場カメラ: まだ伝票になっていない来車を開単へ渡す")
class YardArrivalPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("yard_arrival_test")
                    .withUsername("test")
                    .withPassword("test");

    private static JdbcTemplate jdbc;
    private static final AtomicLong SLIP_NO = new AtomicLong(990_000);

    /** 写り・伝票・心拍を「何分前」で置くときの基準。既定は実時計、居座りの試験だけ昼に固定する */
    private static Clock clock = Clock.system(JstBusinessDate.ZONE);

    private YardArrivalHub hub;
    private YardArrivalService service;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM yard_vehicle_events");
        jdbc.update("DELETE FROM yard_agent_heartbeat");
        jdbc.update("DELETE FROM scale_history_events");
        jdbc.update("DELETE FROM slips WHERE slip_no >= 990000");
        hub = new YardArrivalHub();
        clock = Clock.system(JstBusinessDate.ZONE);
        service = service(180);
    }

    private YardArrivalService service(int residentMinutes) {
        return new YardArrivalService(jdbc, new YardPlateHistory(jdbc), hub, true, 90, 60, residentMinutes, "", 600)
                .useClock(clock);
    }

    // ---------- helpers ----------

    private static LocalDateTime minutesAgo(long minutes) {
        return LocalDateTime.now(clock).minusMinutes(minutes);
    }

    /** 読み終えた来車（DONE）を 1 行。 */
    private static long seen(String serial, long minutesAgo) {
        return event("DONE", serial, "湘南", "330", "す", "OPEN", "cam-gate", minutesAgo);
    }

    private static long event(String readStatus, String serial, String region, String classNo, String kana,
                              String resolution, String cameraId, long minutesAgo) {
        LocalDateTime at = minutesAgo(minutesAgo);
        return jdbc.queryForObject(
                "INSERT INTO yard_vehicle_events (event_key, source, agent_id, camera_id, zone, received_at, "
                        + "read_status, plate_no_guess, plate_region_guess, plate_class_guess, plate_kana_guess, "
                        + "resolution, created_at) "
                        + "VALUES (?, 'AGENT', 'agent-1', ?, 'WORK', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), cameraId, Timestamp.valueOf(at), readStatus,
                serial, region, classNo, kana, resolution, Timestamp.valueOf(at));
    }

    /** ナンバーの小図（原図列とサムネ列が同じ）か、読む前の全景（別物）を 1 枚。 */
    private static void frame(long eventId, boolean plateCrop) {
        byte[] thumb = {1, 2, 3, 4};
        byte[] image = plateCrop ? thumb : new byte[]{9, 9, 9, 9, 9, 9};
        jdbc.update(
                "INSERT INTO yard_vehicle_event_frames (event_id, position, mime, byte_size, sha256, image_bytes, "
                        + "thumb_mime, thumb_byte_size, thumb_bytes, created_at) "
                        + "VALUES (?, 1, 'image/jpeg', ?, ?, ?, 'image/jpeg', ?, ?, ?)",
                eventId, image.length, "0".repeat(64), image, thumb.length, thumb,
                Timestamp.valueOf(minutesAgo(0)));
    }

    private static void slip(String plateNo, String status, long minutesAgo) {
        jdbc.update(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, status, slip_type, "
                        + "payment_method, is_test) VALUES (?, ?, '架空 太郎', ?, ?, 'PURCHASE', 'CASH', false)",
                SLIP_NO.incrementAndGet(), Timestamp.valueOf(minutesAgo(minutesAgo)), plateNo, status);
    }

    private static void heartbeat(long secondsAgo) {
        LocalDateTime at = LocalDateTime.now(clock).minusSeconds(secondsAgo);
        jdbc.update(
                "INSERT INTO yard_agent_heartbeat (agent_id, last_seen_at, updated_at) VALUES ('agent-1', ?, ?)",
                Timestamp.valueOf(at), Timestamp.valueOf(at));
    }

    private static Map<String, Object> row(long id) {
        return jdbc.queryForMap(
                "SELECT resolution, resolution_source, resolved_by_name, resolved_at "
                        + "FROM yard_vehicle_events WHERE id = ?", id);
    }

    // ---------- 並び ----------

    @Test
    void 読み終えて車号の在る来車だけが_新しく写った順に並ぶ() {
        seen("1111", 20);
        seen("2222", 5);   // 地名・分類・かなは 2 回以上そろって読めて初めて埋める（多数決）
        long newest = seen("2222", 3);
        event("PENDING", null, null, null, null, "OPEN", "cam-a", 1);
        event("FAILED", null, null, null, null, "OPEN", "cam-b", 1);
        event("DONE", null, "湘南", "330", "す", "OPEN", "cam-c", 1);   // ナンバーは写ったが車号が読めなかった

        Snapshot snap = service.snapshot();

        assertThat(snap.enabled()).isTrue();
        assertThat(snap.token()).isEqualTo(hub.token());
        assertThat(snap.now()).isNotNull();
        assertThat(snap.arrivals()).extracting(Arrival::plateNo).containsExactly("2222", "1111");
        Arrival first = snap.arrivals().get(0);
        assertThat(first.id()).isEqualTo(newest);
        assertThat(first.full()).isTrue();
        assertThat(first.region()).isEqualTo("湘南");
        assertThat(first.classNo()).isEqualTo("330");
        assertThat(first.kana()).isEqualTo("す");
    }

    @Test
    void 同じカメラに次の車が写って_SUPERSEDED_になった車も_まだ伝票が無ければ並ぶ() {
        event("DONE", "1111", "湘南", "330", "す", "SUPERSEDED", "cam-gate", 10);
        seen("2222", 2);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo)
                .containsExactly("2222", "1111");
    }

    @Test
    void 同じ車号の読みは一台にまとめる() {
        seen("1234", 12);
        long newest = event("DONE", "1234", null, null, null, "OPEN", "cam-scale", 4);

        Snapshot snap = service.snapshot();

        assertThat(snap.arrivals()).hasSize(1);
        assertThat(snap.arrivals().get(0).id()).isEqualTo(newest);
        assertThat(snap.arrivals().get(0).full()).as("1 回だけ読めた地名・分類・かなでは埋めない（多数決）").isFalse();
        assertThat(snap.arrivals().get(0).plateNo()).as("一連番号はすぐ出す").isEqualTo("1234");
    }

    @Test
    void 地名は多数決_一回だけの読み違いがあっても_二倍以上そろえば採る() {
        seen("1234", 12);
        seen("1234", 9);
        event("DONE", "1234", "横浜", "330", "す", "SUPERSEDED", "cam-7", 6);   // 1 回だけの読み違い
        seen("1234", 3);

        Arrival a = service.snapshot().arrivals().get(0);
        assertThat(a.region()).isEqualTo("湘南");
        assertThat(a.full()).isTrue();
    }

    // ---------- 居座り（店の車・朝から停めている車） ----------

    /**
     * 居座りは「今日」（JST 0 時から）の写りで見る。実時計のままだと 0〜3 時台は「200 分前」が昨日になり、
     * 試験の前提が崩れる（以前は assumeTrue で黙って飛ばしていた＝夜に流れた CI では 4 本が無試験）。
     * 写りも判断も同じ固定の昼で数えるので、いつ流しても同じ答えになる。
     */
    private void atNoon() {
        clock = Clock.fixed(LocalDate.of(2026, 6, 15).atTime(LocalTime.NOON)
                .atZone(JstBusinessDate.ZONE).toInstant(), JstBusinessDate.ZONE);
        service = service(180);
    }

    @Test
    void 今日三時間より前から写っていて伝票の無い車号は_並ばない() {
        atNoon();
        seen("7777", 200);   // 窓（90 分）の外・今日
        seen("7777", 5);
        seen("2222", 4);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("2222");
    }

    @Test
    void 朝の来場で伝票を切った客が_また来たら並ぶ() {
        atNoon();
        seen("7777", 200);
        slip("7777", "PRINTED", 190);
        seen("7777", 5);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("7777");
    }

    @Test
    void 三時間に満たない写りは_居座りにしない() {
        seen("7777", 170);
        seen("7777", 5);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("7777");
    }

    @Test
    void 昨日の写りは居座りに数えない_今日初めて写った常連は並ぶ() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        long sinceMidnight = java.time.Duration.between(now.toLocalDate().atStartOfDay(), now).toMinutes();
        seen("7777", sinceMidnight + 300);   // 昨日（3 時間より前・窓の外）
        seen("7777", 5);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("7777");
    }

    @Test
    void 居座りの時間は窓より短くできない_荷下ろし中の車を居座りにしない() {
        atNoon();
        YardArrivalService shortResident = service(30);
        seen("7777", 40);   // 窓（90 分）の中・30 分より前
        seen("7777", 5);

        assertThat(shortResident.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("7777");
    }

    @Test
    void 居座りの時間を0にすると_居座りで外さない() {
        atNoon();
        YardArrivalService off = service(0);
        seen("7777", 200);
        seen("7777", 5);

        assertThat(off.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("7777");
    }

    @Test
    void 窓より前に写った車は並ばない() {
        seen("1111", 91);
        seen("2222", 89);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("2222");
    }

    @Test
    void もう決着した読みは並ばない() {
        event("DONE", "1111", "湘南", "330", "す", "IGNORED", "cam-gate", 5);

        assertThat(service.snapshot().arrivals()).isEmpty();
    }

    // ---------- 伝票との突き合わせ ----------

    @Test
    void その車号の伝票がもう在れば並ばない_別の車号の伝票は関係ない() {
        seen("1111", 20);
        seen("2222", 20);
        slip("1111", "PRINTED", 5);
        slip("9999", "PRINTED", 5);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("2222");
    }

    @Test
    void 作廃した伝票しか無ければ_まだ並ぶ() {
        seen("1111", 20);
        slip("1111", "VOID", 5);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("1111");
    }

    @Test
    void 前の来場の伝票では消えない() {
        seen("1111", 10);
        slip("1111", "LEDGER_CONFIRMED", 10 + 31);   // 写る 31 分前の伝票＝別の来場

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("1111");
    }

    // ---------- 外す・戻す ----------

    @Test
    void 外すと並びから消え_誰がいつ外したかが残り_待ち手が起きる() {
        long older = event("DONE", "1111", "湘南", "330", "す", "SUPERSEDED", "cam-gate", 15);
        long newest = seen("1111", 5);
        long other = seen("2222", 4);
        String before = hub.token();

        Snapshot after = service.dismiss(newest, "架空 操作員").orElseThrow();

        assertThat(after.arrivals()).extracting(Arrival::plateNo).containsExactly("2222");
        assertThat(hub.token()).isNotEqualTo(before);
        for (long id : new long[]{older, newest}) {
            Map<String, Object> r = row(id);
            assertThat(r.get("resolution")).isEqualTo("IGNORED");
            assertThat(r.get("resolution_source")).isEqualTo("MANUAL");
            assertThat(r.get("resolved_by_name")).isEqualTo("架空 操作員");
            assertThat(r.get("resolved_at")).isNotNull();
        }
        assertThat(row(other).get("resolution")).as("別の車号には触らない").isEqualTo("OPEN");
    }

    @Test
    void 外した車が_もう一度写っても戻らない() {
        long id = seen("1111", 5);
        service.dismiss(id, "架空 操作員");

        seen("1111", 0);

        assertThat(service.snapshot().arrivals()).isEmpty();
    }

    @Test
    void 外したのは_その来場だけ_窓より後の次の来場は並ぶ() {
        long old = seen("1111", 100);
        jdbc.update("UPDATE yard_vehicle_events SET resolution = 'IGNORED', resolution_source = 'MANUAL', "
                + "resolved_by_name = '架空 操作員', resolved_at = ? WHERE id = ?",
                Timestamp.valueOf(minutesAgo(95)), old);

        seen("1111", 1);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("1111");
    }

    @Test
    void 戻すと_また並ぶ() {
        long id = seen("1111", 5);
        long other = event("DONE", "2222", "湘南", "330", "す", "IGNORED", "cam-gate", 5);
        service.dismiss(id, "架空 操作員");
        String before = hub.token();

        Snapshot after = service.restore(id).orElseThrow();

        assertThat(after.arrivals()).extracting(Arrival::plateNo).containsExactly("1111");
        assertThat(hub.token()).isNotEqualTo(before);
        Map<String, Object> r = row(id);
        assertThat(r.get("resolution")).isEqualTo("SUPERSEDED");
        assertThat(r.get("resolution_source")).isNull();
        assertThat(r.get("resolved_by_name")).isNull();
        assertThat(r.get("resolved_at")).isNull();
        assertThat(row(other).get("resolution")).as("手で外した物でない決着には触らない").isEqualTo("IGNORED");
    }

    @Test
    void 無い読み_車号の読めていない読みは_外せない() {
        long unread = event("PENDING", null, null, null, null, "OPEN", "cam-a", 1);
        String before = hub.token();

        assertThat(service.dismiss(999_999_999L, "架空 操作員")).isEmpty();
        assertThat(service.dismiss(unread, "架空 操作員")).isEmpty();
        assertThat(service.restore(999_999_999L)).isEmpty();
        assertThat(hub.token()).isEqualTo(before);
    }

    // ---------- 小図 ----------

    @Test
    void ナンバーの小図が残っている読みだけ_小図の宛先を持ち_小図を返す() {
        long withCrop = seen("1111", 5);
        frame(withCrop, true);
        long noFrame = seen("2222", 4);

        Snapshot snap = service.snapshot();

        assertThat(snap.arrivals()).extracting(Arrival::plateNo, Arrival::imageEventId)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("2222", null),
                        org.assertj.core.groups.Tuple.tuple("1111", withCrop));
        assertThat(service.plateImage(withCrop)).hasValueSatisfying(image -> {
            assertThat(image.mime()).isEqualTo("image/jpeg");
            assertThat(image.bytes()).containsExactly(1, 2, 3, 4);
        });
        assertThat(service.plateImage(noFrame)).isEmpty();
    }

    @Test
    void 読む前の全景は_小図として返さない() {
        long pending = event("PENDING", null, null, null, null, "OPEN", "cam-a", 1);
        frame(pending, false);
        // 読み終えたのに全景が残っている行（在ってはならないが、在っても見せない）
        long doneWithScene = seen("1111", 5);
        frame(doneWithScene, false);
        // 小図の形をしていても、読み終えていない行は返さない
        long pendingWithCrop = event("PENDING", null, null, null, null, "OPEN", "cam-b", 1);
        frame(pendingWithCrop, true);

        assertThat(service.plateImage(pending)).isEmpty();
        assertThat(service.plateImage(doneWithScene)).isEmpty();
        assertThat(service.plateImage(pendingWithCrop)).isEmpty();
        assertThat(service.snapshot().arrivals().get(0).imageEventId()).isNull();
    }

    // ---------- 切・カメラの生死 ----------

    @Test
    void 読み取りが切なら_来車が在っても並びは空() {
        seen("1111", 5);
        heartbeat(1);

        Snapshot snap = new YardArrivalService(jdbc, new YardPlateHistory(jdbc), hub, false, 90, 60, 180, "", 600).snapshot();

        assertThat(snap.enabled()).isFalse();
        assertThat(snap.arrivals()).isEmpty();
        assertThat(snap.token()).isEqualTo(hub.token());
    }

    @Test
    void 代理の心跳が新しければ_カメラは生きている() {
        assertThat(service.snapshot().cameraOnline()).as("心跳が 1 度も無い").isFalse();

        heartbeat(30);
        assertThat(service.snapshot().cameraOnline()).isTrue();

        jdbc.update("DELETE FROM yard_agent_heartbeat");
        heartbeat(61);
        assertThat(service.snapshot().cameraOnline()).as("60 秒より前で途絶えた").isFalse();
    }

    @Test
    void 車号が入っていても_読み終えていない読みは並ばない() {
        // 読み直し待ちなど。車号の列が埋まっていても、読み終えるまでは「読めた」と言わない
        event("PENDING", "3333", "湘南", "330", "す", "OPEN", "cam-a", 1);
        event("FAILED", "4444", "湘南", "330", "す", "OPEN", "cam-b", 1);
        seen("2222", 2);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("2222");
    }

    @Test
    void 手で外したのでない決着は_外した車号として数えない() {
        // 「いつも写る置物」として仕組みが外した読み（EXEMPLAR_IGNORE）。操作員は外していない
        long auto = event("DONE", "1111", "湘南", "330", "す", "IGNORED", "cam-gate", 20);
        jdbc.update("UPDATE yard_vehicle_events SET resolution_source = 'EXEMPLAR_IGNORE', resolved_at = ? "
                + "WHERE id = ?", Timestamp.valueOf(minutesAgo(19)), auto);
        seen("1111", 2);

        assertThat(service.snapshot().arrivals()).extracting(Arrival::plateNo).containsExactly("1111");
    }

    @Test
    void 戻すのは手で外した読みだけ_同じ車号の仕組みの決着には触らない() {
        long auto = event("DONE", "1111", "湘南", "330", "す", "IGNORED", "cam-gate", 20);
        jdbc.update("UPDATE yard_vehicle_events SET resolution_source = 'EXEMPLAR_IGNORE', resolved_at = ? "
                + "WHERE id = ?", Timestamp.valueOf(minutesAgo(19)), auto);
        long id = seen("1111", 5);
        service.dismiss(id, "架空 操作員");

        service.restore(id).orElseThrow();

        assertThat(row(id).get("resolution")).isEqualTo("SUPERSEDED");
        Map<String, Object> r = row(auto);
        assertThat(r.get("resolution")).isEqualTo("IGNORED");
        assertThat(r.get("resolution_source")).isEqualTo("EXEMPLAR_IGNORE");
    }

    // ---------- 位置の札・大秤の上の車（F8／F9・大王 2026-11-24） ----------

    private YardArrivalService located(boolean enabled) {
        return new YardArrivalService(jdbc, new YardPlateHistory(jdbc), hub, enabled, 90, 60, 180,
                "cam-gate=GATE,nvr-ch6=SCALE,nvr-ch7=SCALE", 600);
    }

    @Test
    void 来車には_いちばん新しく写したカメラの場所の札が付く_設定に無いカメラは札なし() {
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "cam-gate", 10);
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch6", 2);
        event("DONE", "2222", "湘南", "330", "す", "OPEN", "cam-gate", 3);
        event("DONE", "3333", "湘南", "330", "す", "OPEN", "cam-yard", 4);

        assertThat(located(true).snapshot().arrivals())
                .extracting(Arrival::plateNo, Arrival::location)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("1111", "SCALE"),
                        org.assertj.core.groups.Tuple.tuple("2222", "GATE"),
                        org.assertj.core.groups.Tuple.tuple("3333", null));
    }

    @Test
    void 大秤の二台が同じ車を読めば_SOLID_入口のカメラの読みは数えない() {
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch6", 0);
        long ch7 = event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch7", 0);
        frame(ch7, true);
        event("DONE", "2222", "湘南", "330", "す", "OPEN", "cam-gate", 0);

        ScaleNow now = located(true).scaleNow(null);

        assertThat(now.state()).isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("1111");
        assertThat(now.cameras()).isEqualTo(2);
        assertThat(now.imageEventId()).isEqualTo(ch7);
    }

    @Test
    void 大秤の車を外したら_F8_でも出さない() {
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch6", 0);
        long ch7 = event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch7", 0);
        YardArrivalService svc = located(true);
        svc.dismiss(ch7, "架空 操作員");

        assertThat(svc.scaleNow(null).state()).isEqualTo(State.NONE);
    }

    @Test
    void 窓より前の大秤の読みと_読み取りが切のときは_NONE() {
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch6", 11);
        event("DONE", "1111", "湘南", "330", "す", "OPEN", "nvr-ch7", 11);
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.NONE);

        event("DONE", "2222", "湘南", "330", "す", "OPEN", "nvr-ch6", 0);
        event("DONE", "2222", "湘南", "330", "す", "OPEN", "nvr-ch7", 0);
        assertThat(located(false).scaleNow(null).state()).isEqualTo(State.NONE);
        assertThat(service.scaleNow(null).state()).as("大秤のカメラが設定に無い").isEqualTo(State.NONE);
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.SOLID);
    }

    // ---------- F8／F9 も上秤の時刻で錨づける（scaleNow・前の車を借りない） ----------

    /** 今から secondsAgo 秒前に写った大秤の 1 枚（受け取りは写りの receivedLag 秒後）。 */
    private static long nowShot(String serial, String cameraId, long capturedSecondsAgo, long receivedLag) {
        LocalDateTime cap = LocalDateTime.now(JstBusinessDate.ZONE).minusSeconds(capturedSecondsAgo);
        LocalDateTime rec = cap.plusSeconds(receivedLag);
        return jdbc.queryForObject(
                "INSERT INTO yard_vehicle_events (event_key, source, agent_id, camera_id, zone, captured_at, received_at, "
                        + "read_status, plate_no_guess, plate_region_guess, plate_class_guess, plate_kana_guess, "
                        + "resolution, created_at) "
                        + "VALUES (?, 'AGENT', 'agent-1', ?, 'WORK', ?, ?, 'DONE', ?, '湘南', '330', 'す', 'OPEN', ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), cameraId, Timestamp.valueOf(cap), Timestamp.valueOf(rec),
                serial, Timestamp.valueOf(rec));
    }

    /** 大秤の記録に、tripSecondsAgo 秒前に乗った車の止まった値を 1 行（F8 を押す時点の状態）。 */
    private static void truckTrip(long tripSecondsAgo) {
        LocalDateTime trip = LocalDateTime.now(JstBusinessDate.ZONE).minusSeconds(tripSecondsAgo);
        jdbc.update("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at) "
                        + "VALUES ('truck', 'STABLE', 4200, ?, ?)",
                Timestamp.valueOf(trip), Timestamp.valueOf(trip.plusSeconds(8)));
    }

    @Test
    void F8_上秤より前の前の車は見ない_今の車だけで_SOLID() {
        nowShot("1111", "nvr-ch6", 80, 5);
        nowShot("1111", "nvr-ch7", 80, 5);
        truckTrip(40);
        // 上秤の 3 秒前の写りも今の車として数える（秤とカメラの時計のずれ 5 秒の余白）
        nowShot("5678", "nvr-ch6", 43, 5);
        nowShot("5678", "nvr-ch7", 35, 5);

        ScaleNow now = located(true).scaleNow(null);

        assertThat(now.state()).as("錨なしなら 90 秒の束に 2 台が入って AMBIGUOUS").isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("5678");
    }

    @Test
    void F8_今の車がまだ写っていなければ_前の車を借りずに_NONE() {
        nowShot("1111", "nvr-ch6", 70, 5);
        nowShot("1111", "nvr-ch7", 70, 5);
        truckTrip(20);

        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.NONE);
    }

    @Test
    void F8_大秤の記録が無い_または窓より前なら_従来どおり束で見る() {
        nowShot("1111", "nvr-ch6", 70, 5);
        nowShot("1111", "nvr-ch7", 70, 5);
        assertThat(located(true).scaleNow(null).state()).as("記録なし").isEqualTo(State.SOLID);

        truckTrip(700);
        assertThat(located(true).scaleNow(null).state()).as("窓（600 秒）より前の乗り降りは錨にしない").isEqualTo(State.SOLID);
    }

    @Test
    void F8_小秤の乗り降りは錨にしない_大秤の後に小秤が乗っても今の大秤の車を捨てない() {
        // A 審 #1863 nit ①（source='truck' の守り）。大秤は 70 秒前に乗った・今の車は 55 秒前に写った。
        // 小秤に 20 秒前に別の客が乗った。小秤を錨にすると下限が 50 秒前になり、今の大秤の車を捨てて NONE
        truckTrip(70);
        LocalDateTime small = LocalDateTime.now(JstBusinessDate.ZONE).minusSeconds(20);
        jdbc.update("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at) "
                        + "VALUES ('small', 'STABLE', 35, ?, ?)",
                Timestamp.valueOf(small), Timestamp.valueOf(small.plusSeconds(5)));
        nowShot("1111", "nvr-ch6", 55, 5);
        nowShot("1111", "nvr-ch7", 55, 5);

        ScaleNow now = located(true).scaleNow(null);

        assertThat(now.state()).as("小秤の乗り降りを錨にしていない").isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("1111");
    }

    @Test
    void F8_錨と比べるのは写った時刻_受け取りが錨の内でも写りが前なら前の車() {
        truckTrip(40);
        // 写りは上秤の 12 秒前（余白 5 秒の外）・受け取りは 8 秒遅れて余白の内
        nowShot("1111", "nvr-ch6", 52, 8);
        nowShot("1111", "nvr-ch7", 52, 8);

        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.NONE);
    }

    /** 大秤の 1 行。endedSecondsAgo が null なら続いている（まだ秤の上）。行の id を返す。 */
    private static long truckRow(long tripSecondsAgo, long startedSecondsAgo, Long endedSecondsAgo) {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        return jdbc.queryForObject("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at) "
                        + "VALUES ('truck', 'STABLE', 4200, ?, ?, ?) RETURNING id", Long.class,
                Timestamp.valueOf(now.minusSeconds(tripSecondsAgo)), Timestamp.valueOf(now.minusSeconds(startedSecondsAgo)),
                endedSecondsAgo == null ? null : Timestamp.valueOf(now.minusSeconds(endedSecondsAgo)));
    }

    @Test
    void F8_降りた後に写った後の車は見ない() {
        truckRow(60, 50, 40L);
        nowShot("5678", "nvr-ch6", 25, 5);
        nowShot("5678", "nvr-ch7", 20, 5);
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.NONE);

        nowShot("1111", "nvr-ch6", 50, 5);
        nowShot("1111", "nvr-ch7", 45, 5);
        ScaleNow now = located(true).scaleNow(null);
        assertThat(now.state()).isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("1111");
    }

    @Test
    void F8_前の車が上秤の前に二枚_今の車は読めなかった_前の車を書かない() {
        truckRow(40, 30, null);
        nowShot("1111", "nvr-ch6", 65, 5);
        nowShot("1111", "nvr-ch6", 60, 5);
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.NONE);
    }

    @Test
    void F8_聞き直しの間に次の車が乗っても_押したときの車を答える() {
        long first = truckRow(80, 70, 50L);
        nowShot("1111", "nvr-ch6", 65, 5);
        nowShot("1111", "nvr-ch7", 60, 5);
        YardArrivalService svc = located(true);
        ScaleNow pressed = svc.scaleNow(null);
        assertThat(pressed.plateNo()).isEqualTo("1111");
        assertThat(pressed.trip()).isEqualTo(first);

        truckRow(30, 20, null);
        nowShot("2222", "nvr-ch6", 20, 5);
        nowShot("2222", "nvr-ch7", 15, 5);
        assertThat(svc.scaleNow(pressed.trip()).plateNo()).as("押したときの車").isEqualTo("1111");
        assertThat(svc.scaleNow(null).plateNo()).as("新しく押せば今の車").isEqualTo("2222");
        assertThat(svc.scaleNow(999_999L).plateNo()).as("知らない trip は直近の乗り降り").isEqualTo("2222");
    }

    // ---------- 秤が止まる前の F8（予約・揺れの値・A 審 #1880 RETURN） ----------

    /** 前の車 1111: 200 秒前に乗り 150 秒前に降りた・乗っている間に 2 台で写った。 */
    private static long previousCar1111() {
        long id = truckRow(200, 190, 150L);
        nowShot("1111", "nvr-ch6", 195, 5);
        nowShot("1111", "nvr-ch7", 185, 5);
        return id;
    }

    @Test
    void F8_揺れている間に押した_今の車が写っていれば今の車_前の客を返さない() {
        previousCar1111();
        nowShot("2222", "nvr-ch6", 12, 3);
        nowShot("2222", "nvr-ch7", 9, 3);

        ScaleNow now = located(true).scaleNow(null, true);

        assertThat(now.state()).isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("2222");
        assertThat(now.trip()).as("行がまだ無いので乗り降りは返さない（前の車に固定しない）").isNull();
    }

    @Test
    void F8_揺れている間に押した_今の車がまだ写っていなければ_前の客ではなく_NONE() {
        previousCar1111();

        ScaleNow now = located(true).scaleNow(null, true);

        assertThat(now.state()).isEqualTo(State.NONE);
        assertThat(now.trip()).isNull();
    }

    @Test
    void F8_揺れている間に押した_聞き直しても前の客に固定されず_止まれば今の車の乗り降り() {
        previousCar1111();
        YardArrivalService svc = located(true);
        ScaleNow first = svc.scaleNow(null, true);
        assertThat(first.trip()).isNull();
        nowShot("2222", "nvr-ch6", 6, 2);
        nowShot("2222", "nvr-ch7", 5, 2);
        assertThat(svc.scaleNow(first.trip(), true).plateNo()).as("聞き直し").isEqualTo("2222");

        // 止まった＝今の車の行が出来た → その乗り降りを返す（以後はそれで聞き直す）
        long current = truckRow(20, 4, null);
        ScaleNow stable = svc.scaleNow(null, true);
        assertThat(stable.plateNo()).isEqualTo("2222");
        assertThat(stable.trip()).isEqualTo(current);
    }

    @Test
    void F8_直前の取り入れは止まった値_前の乗り降りのまま前の車() {
        // 降りた後 60 秒以内の「直前」は、降りた車の重さ。車号もその車（moving ではない）
        truckRow(100, 90, 40L);
        nowShot("1111", "nvr-ch6", 95, 5);
        nowShot("1111", "nvr-ch7", 85, 5);
        nowShot("2222", "nvr-ch6", 10, 3);

        ScaleNow now = located(true).scaleNow(null, false);

        assertThat(now.state()).isEqualTo(State.SOLID);
        assertThat(now.plateNo()).isEqualTo("1111");
    }

    @Test
    void F8_写りが無い答えにも_どの乗り降りかを返す() {
        long id = truckRow(20, 10, null);
        ScaleNow now = located(true).scaleNow(null);
        assertThat(now.state()).isEqualTo(State.NONE);
        assertThat(now.trip()).isEqualTo(id);
    }

    // ---------- 量った時刻の車（scaleAt・秤の記録が呼ぶ・2.6 窓との約束 2026-11-24） ----------

    /** 量った時刻（過去の固定時刻）。 */
    private static final LocalDateTime T = LocalDateTime.of(2026, 11, 24, 10, 0, 0);

    /** 写った時刻（captured_at）と受け取った時刻（received_at）を別々に書く 1 行。 */
    private static long shot(String readStatus, String serial, String cameraId, String vehicleType,
                             LocalDateTime capturedAt, LocalDateTime receivedAt) {
        return jdbc.queryForObject(
                "INSERT INTO yard_vehicle_events (event_key, source, agent_id, camera_id, zone, captured_at, received_at, "
                        + "read_status, plate_no_guess, plate_region_guess, plate_class_guess, plate_kana_guess, "
                        + "vehicle_type, resolution, created_at) "
                        + "VALUES (?, 'AGENT', 'agent-1', ?, 'WORK', ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), cameraId,
                capturedAt == null ? null : Timestamp.valueOf(capturedAt), Timestamp.valueOf(receivedAt), readStatus,
                serial, serial == null ? null : "湘南", serial == null ? null : "330", serial == null ? null : "す",
                vehicleType, Timestamp.valueOf(receivedAt));
    }

    @Test
    void 量った時刻の車は_上秤から数え_前の車を借りない_写った時刻で窓に入れる() {
        // 前の車 2222 は上秤の 2 分前
        shot("DONE", "2222", "nvr-ch6", "truck", T.minusSeconds(140), T.minusSeconds(134));
        shot("DONE", "2222", "nvr-ch7", "truck", T.minusSeconds(138), T.minusSeconds(132));
        // 今の車 1111: 写ったのは上秤の 12 秒前（窓の端の外）〜 受け取りは 4 秒前（窓の中）
        //   → captured_at で見ると窓の外・received_at で見ると窓の中。captured_at を使っていれば NONE
        shot("DONE", "1111", "nvr-ch6", "truck", T.minusSeconds(15 + 12), T.minusSeconds(15 + 4));
        shot("DONE", "1111", "nvr-ch7", "truck", T.minusSeconds(15 + 11), T.minusSeconds(15 + 3));

        assertThat(located(true).scaleAt(T, T.minusSeconds(15)).state())
                .as("写った時刻は窓の外。受け取った時刻で判断していない")
                .isEqualTo(AtState.NONE);

        long ch6 = shot("DONE", "1111", "nvr-ch6", "truck", T.minusSeconds(10), T.minusSeconds(4));
        frame(ch6, true);
        shot("DONE", "1111", "nvr-ch7", "truck", T.minusSeconds(9), T.minusSeconds(3));
        ScaleAt r = located(true).scaleAt(T, T.minusSeconds(15));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1111");
        assertThat(r.cameras()).isEqualTo(2);
        assertThat(r.imageEventId()).isEqualTo(ch6);
        assertThat(r.seenAt()).as("見えた時刻は captured_at").isEqualTo(T.minusSeconds(9));
        assertThat(r.vehicleType()).isEqualTo("truck");
    }

    @Test
    void 代理の時計が狂って_captured_at_が大きくずれていれば_received_at_を使う() {
        // 代理の時計が 1 時間進んでいる。受け取りは T の 5 秒前
        shot("DONE", "1111", "nvr-ch6", "truck", T.plusHours(1), T.minusSeconds(5));
        shot("DONE", "1111", "nvr-ch7", "truck", null, T.minusSeconds(4));
        ScaleAt r = located(true).scaleAt(T, T.minusSeconds(15));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.seenAt()).isEqualTo(T.minusSeconds(4));
    }

    @Test
    void 代理の時計が少し進んでいて_受け取りが窓の下限より前でも_写った時刻が窓の中なら拾う() {
        // A 審 #1857 nit ②: SQL の下限を received_at のずれの上限ぶん広げている理由の守り。
        // 上秤 T−15 → 窓の下限は T−20。代理の時計が 15 秒進んでいて、写ったのは T−14（窓の中）・
        // 受け取りは T−29（下限より前）。ずれ 15 秒は 120 秒以内なので captured_at を信じる
        shot("DONE", "1111", "nvr-ch6", "truck", T.minusSeconds(14), T.minusSeconds(29));
        shot("DONE", "1111", "nvr-ch7", "truck", T.minusSeconds(13), T.minusSeconds(28));
        ScaleAt r = located(true).scaleAt(T, T.minusSeconds(15));
        assertThat(r.state()).as("SQL の下限を広げていなければ 2 枚とも取りこぼして NONE").isEqualTo(AtState.SOLID);
        assertThat(r.seenAt()).isEqualTo(T.minusSeconds(13));
    }

    @Test
    void フォークリフトは_UNPLATED_読んでいない写りは_UNREAD_入口のカメラは数えない() {
        shot("DONE", null, "nvr-ch6", "forklift", T.minusSeconds(8), T.minusSeconds(3));
        shot("DONE", "2222", "cam-gate", "truck", T.minusSeconds(8), T.minusSeconds(3));
        ScaleAt fork = located(true).scaleAt(T, T.minusSeconds(15));
        assertThat(fork.state()).isEqualTo(AtState.UNPLATED);
        assertThat(fork.vehicleType()).isEqualTo("forklift");

        shot("PENDING", null, "nvr-ch7", null, T.minusSeconds(7), T.minusSeconds(2));
        assertThat(located(true).scaleAt(T, T.minusSeconds(15)).state()).isEqualTo(AtState.UNREAD);
    }

    @Test
    void 読み取りが切でも読んだ行には答え_大秤のカメラが設定に無ければ_NONE() {
        shot("DONE", "1111", "nvr-ch6", "truck", T.minusSeconds(8), T.minusSeconds(3));
        shot("DONE", "1111", "nvr-ch7", "truck", T.minusSeconds(7), T.minusSeconds(2));
        assertThat(located(false).scaleAt(T, null).state()).isEqualTo(AtState.SOLID);
        assertThat(service.scaleAt(T, null).state()).as("大秤のカメラが設定に無い").isEqualTo(AtState.NONE);
        assertThat(located(true).scaleAt(null, null).state()).isEqualTo(AtState.NONE);
    }

    @Test
    void scaleAt_量った後に同じ番号を外しても_その時の答えは変えない_前に外した分は効く() {
        shot("DONE", "1234", "nvr-ch6", "truck", T.minusSeconds(10), T.minusSeconds(5));
        long ch7 = shot("DONE", "1234", "nvr-ch7", "truck", T.minusSeconds(9), T.minusSeconds(4));
        // 量った後（翌日）に同じ番号の来場提示を「不要」にした
        jdbc.update("UPDATE yard_vehicle_events SET resolution = 'IGNORED', resolution_source = 'MANUAL', resolved_at = ? "
                + "WHERE id = ?", Timestamp.valueOf(T.plusDays(1)), ch7);

        assertThat(located(true).scaleAt(T, T.minusSeconds(15)).state()).isEqualTo(AtState.SOLID);

        // 量る前に外していれば、その番号は居なかったことにする（従来どおり）
        jdbc.update("UPDATE yard_vehicle_events SET resolved_at = ? WHERE id = ?", Timestamp.valueOf(T.minusSeconds(2)), ch7);
        assertThat(located(true).scaleAt(T, T.minusSeconds(15)).state()).isEqualTo(AtState.NONE);
    }

    /** 大秤の 1 行（時刻を直に）。 */
    private static void truckAt(String source, LocalDateTime trip, LocalDateTime started, LocalDateTime ended) {
        jdbc.update("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at) "
                        + "VALUES (?, 'STABLE', 4200, ?, ?, ?)",
                source, Timestamp.valueOf(trip), Timestamp.valueOf(started), ended == null ? null : Timestamp.valueOf(ended));
    }

    @Test
    void scaleAt_秤の記録の降りた時刻までを見る_後の車は借りない() {
        LocalDateTime board = T.minusSeconds(60);
        truckAt("truck", board, T, T.plusSeconds(8));
        truckAt("small", board, T, T.plusSeconds(300));
        shot("DONE", "2222", "nvr-ch6", "truck", T.plusSeconds(20), T.plusSeconds(25));
        shot("DONE", "2222", "nvr-ch7", "truck", T.plusSeconds(22), T.plusSeconds(27));
        assertThat(located(true).scaleAt(T, board).state()).as("降りた後の車・小秤の行は数えない").isEqualTo(AtState.NONE);

        shot("DONE", "1111", "nvr-ch6", "truck", T.plusSeconds(6), T.plusSeconds(11));
        shot("DONE", "1111", "nvr-ch7", "truck", T.plusSeconds(12), T.plusSeconds(17));
        ScaleAt r = located(true).scaleAt(T, board);
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1111");
    }

    @Test
    void scaleAt_次の車が乗った時刻で切る() {
        LocalDateTime board = T.minusSeconds(60);
        truckAt("truck", board, T, T.plusSeconds(3));
        truckAt("truck", T.plusSeconds(5), T.plusSeconds(15), null);
        shot("DONE", "2222", "nvr-ch6", "truck", T.plusSeconds(6), T.plusSeconds(11));
        shot("DONE", "2222", "nvr-ch7", "truck", T.plusSeconds(7), T.plusSeconds(12));
        assertThat(located(true).scaleAt(T, board).state()).isEqualTo(AtState.NONE);
    }

    @Test
    void scaleAt_終わりの無い古い行は居るとみない_今まだ居れば_UNREAD() {
        truckAt("truck", T.minusSeconds(60), T, null);
        shot("DONE", "2222", "nvr-ch6", "truck", T.plusSeconds(20), T.plusSeconds(25));
        assertThat(located(true).scaleAt(T, T.minusSeconds(60)).state()).as("後端の再起動などで終わりが無い過去の行").isEqualTo(AtState.NONE);

        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE).withNano(0);
        truckAt("truck", now.minusSeconds(90), now.minusSeconds(70), null);
        assertThat(located(true).scaleAt(now.minusSeconds(70), now.minusSeconds(90)).state()).isEqualTo(AtState.UNREAD);
        shot("DONE", "1111", "nvr-ch6", "truck", now.minusSeconds(20), now.minusSeconds(15));
        shot("DONE", "1111", "nvr-ch6", "truck", now.minusSeconds(19), now.minusSeconds(14));
        assertThat(located(true).scaleAt(now.minusSeconds(70), now.minusSeconds(90)).state()).as("居る間の写りは今の車")
                .isEqualTo(AtState.SOLID);
    }

    @Test
    void scaleAt_終わりの書けなかった行でも_次の車が来ていれば_居るとみない() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE).withNano(0);
        truckAt("truck", now.minusSeconds(90), now.minusSeconds(70), null);
        truckAt("truck", now.minusSeconds(40), now.minusSeconds(30), null);
        assertThat(located(true).scaleAt(now.minusSeconds(70), now.minusSeconds(90)).state()).isEqualTo(AtState.NONE);
    }

    @Test
    void scaleAt_長く居る車は_量って何分か後の写りも今の車() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE).withNano(0);
        LocalDateTime weighed = now.minusSeconds(300);
        truckAt("truck", now.minusSeconds(320), weighed, null);
        shot("DONE", "1111", "nvr-ch6", "truck", now.minusSeconds(20), now.minusSeconds(15));
        shot("DONE", "1111", "nvr-ch7", "truck", now.minusSeconds(19), now.minusSeconds(14));
        assertThat(located(true).scaleAt(weighed, now.minusSeconds(320)).state()).isEqualTo(AtState.SOLID);
    }

    // ---------- 過去の伝票で補う・試行の成績（大王 2026-11-25） ----------

    /** 大秤の前（nvr-ch6 を流用）で secondsAgo 秒前に読めた 1 枚。 */
    private static long readShot(String serial, String region, String classNo, String kana, String partial,
                                 LocalDateTime receivedAt, LocalDateTime readAt) {
        return jdbc.queryForObject(
                "INSERT INTO yard_vehicle_events (event_key, source, agent_id, camera_id, zone, received_at, read_at, "
                        + "read_status, plate_no_guess, plate_region_guess, plate_class_guess, plate_kana_guess, "
                        + "observation_json, resolution, created_at) "
                        + "VALUES (?, 'AGENT', 'agent-1', 'nvr-ch6', 'WORK', ?, ?, 'DONE', ?, ?, ?, ?, ?, 'OPEN', ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), Timestamp.valueOf(receivedAt), Timestamp.valueOf(readAt),
                serial, region, classNo, kana, partial == null ? null : "{\"partial\":\"" + partial + "\"}",
                Timestamp.valueOf(receivedAt));
    }

    private static long detailSlip(String plateNo, String region, String classNo, String kana, LocalDateTime at, String status) {
        return jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, plate_region, plate_class, plate_kana, "
                        + "status, slip_type, payment_method, is_test) "
                        + "VALUES (?, ?, '架空 太郎', ?, ?, ?, ?, ?, 'PURCHASE', 'CASH', false) RETURNING id",
                Long.class, SLIP_NO.incrementAndGet(), Timestamp.valueOf(at), plateNo, region, classNo, kana, status);
    }

    private static void kanaPair(String serial, LocalDateTime at) {
        readShot(serial, null, null, "す", null, at.minusSeconds(8), at.minusSeconds(5));
        readShot(serial, null, null, "す", null, at.minusSeconds(4), at.minusSeconds(2));
    }

    @Test
    void 番号とかなが揃えば_過去の伝票で詳細を補う_作廃_古すぎ_欠けた伝票は見ない() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        kanaPair("1111", now);
        assertThat(located(true).scaleNow(null).full()).as("過去の伝票なし").isFalse();

        detailSlip("1111", "相模", "400", "す", now.minusDays(3), "VOID");
        detailSlip("1111", "多摩", "400", "す", now.minusDays(401), "PRINTED");
        detailSlip("1111", "多摩", "", "す", now.minusDays(2), "PRINTED");
        detailSlip("2222", "多摩", "400", "す", now.minusDays(2), "PRINTED");
        assertThat(located(true).scaleNow(null).full()).isFalse();

        detailSlip("1111", "湘南", "330", "す", now.minusDays(399), "PRINTED");
        detailSlip("1111", "横浜", "100", "あ", now.minusDays(1), null);
        ScaleNow r = located(true).scaleNow(null);
        assertThat(r.state()).isEqualTo(State.WEAK);
        assertThat(r.full()).isTrue();
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.classNo()).isEqualTo("330");

        detailSlip("1111", "相模", "400", "す", now.minusDays(1), "PRINTED");
        assertThat(located(true).scaleNow(null).full()).as("二通りになった").isFalse();
    }

    @Test
    void 四つとも読めても_過去の伝票と違えば_直接は書かない() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        detailSlip("1111", "横浜", "100", "あ", now.minusDays(1), "PRINTED");
        readShot("1111", "湘南", "330", "す", null, now.minusSeconds(8), now.minusSeconds(5));
        readShot("1111", "湘南", "330", "す", null, now.minusSeconds(4), now.minusSeconds(2));
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.WEAK);
        detailSlip("1111", "湘南", "330", "す", now.minusDays(9), "PRINTED");
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.SOLID);
    }

    @Test
    void 欠けた読みは_F8_と量った時刻の両方で裏づけになる() {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        readShot("1111", "湘南", "330", "す", null, now.minusSeconds(8), now.minusSeconds(5));
        readShot(null, null, null, null, "?119", now.minusSeconds(4), now.minusSeconds(2));
        assertThat(located(true).scaleNow(null).state()).isEqualTo(State.AMBIGUOUS);
        assertThat(located(true).scaleAt(now, null).state()).isEqualTo(AtState.AMBIGUOUS);
    }

    private com.scrapmetalrecycling.service.YardPlateTrialReport report() {
        // 試行中は開単へ出さない（enabled=false）。成績はそれでも取れる
        return new com.scrapmetalrecycling.service.YardPlateTrialReport(jdbc, located(false), true);
    }

    private static long take(LocalDateTime at, Long slipId, boolean discarded) {
        return jdbc.queryForObject(
                "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, "
                        + "truck_enabled_at, unit, channel, taken_by, taken_at, target_slip_id, target_field, discarded_at, discarded_by) "
                        + "VALUES ('truck', 'trial', ?, 4200, 4200, 10, true, true, 'kg', 'PC', 'op', ?, ?, 'gross', ?, ?) RETURNING id",
                Long.class, SLIP_NO.incrementAndGet(), Timestamp.valueOf(at), slipId,
                discarded ? Timestamp.valueOf(at) : null, discarded ? "op" : null);
    }

    @Test
    void 試行の成績_押して四十秒後の答えを_伝票の車牌と比べる() {
        java.time.LocalDate day = java.time.LocalDate.of(2026, 11, 20);
        LocalDateTime base = day.atTime(9, 0);
        jdbc.update("DELETE FROM scale_takes WHERE boot_id = 'trial'");

        // ① 番号が合う（番号だけの候補）。伝票は押す前に起こしてある（見ていれば自分で自分を補って full になる）。
        //    40 秒より後に届いた写りは、そのときまだ無かった（見ていれば束の始まりがずれて番号が消える）
        kanaPair("1111", base);
        readShot("1111", null, null, null, null, base.plusSeconds(95), base.plusSeconds(99));
        take(base, detailSlip("1111", "湘南", "330", "す", base.minusMinutes(2), "PRINTED"), false);
        // ② 補った候補が合う —— 過去の伝票から。正解の伝票そのものは見ない（①で見ていれば ① も full になる）
        LocalDateTime t2 = base.plusHours(1);
        kanaPair("2222", t2);
        detailSlip("2222", "湘南", "330", "す", base.minusDays(5), "PRINTED");
        take(t2, detailSlip("2222", "湘南", "330", "す", t2.minusMinutes(1), "PRINTED"), false);
        // ③ SOLID で違う
        LocalDateTime t3 = base.plusHours(2);
        readShot("3333", "湘南", "330", "す", null, t3.minusSeconds(8), t3.minusSeconds(5));
        readShot("3333", "湘南", "330", "す", null, t3.minusSeconds(4), t3.minusSeconds(2));
        long wrong = take(t3, detailSlip("3338", "湘南", "330", "す", t3.plusMinutes(1), "PRINTED"), false);
        // ④ SOLID で合う
        LocalDateTime t4 = base.plusHours(3);
        readShot("4444", "湘南", "330", "す", null, t4.minusSeconds(8), t4.minusSeconds(5));
        readShot("4444", "湘南", "330", "す", null, t4.plusSeconds(20), t4.plusSeconds(23));
        take(t4, detailSlip("4444", "湘南", "330", "す", t4.plusMinutes(1), "PRINTED"), false);
        // ⑤ 2 枚目が 40 秒に間に合わない（読み終わりが後・受け取りが後）→ 答えなし
        LocalDateTime t5 = base.plusHours(4);
        readShot("5555", "湘南", "330", "す", null, t5.plusSeconds(30), t5.plusSeconds(33));
        readShot("5555", "湘南", "330", "す", null, t5.plusSeconds(34), t5.plusSeconds(41));
        readShot("5555", "湘南", "330", "す", null, t5.plusSeconds(41), t5.plusSeconds(42));
        take(t5, detailSlip("5555", "湘南", "330", "す", t5.plusMinutes(1), "PRINTED"), false);
        // ⑥ 補った候補が違う（詳細だけ違う）
        LocalDateTime t6 = base.plusHours(5);
        kanaPair("6666", t6);
        detailSlip("6666", "湘南", "330", "す", base.minusDays(5), "PRINTED");
        long wrong6 = take(t6, detailSlip("6666", "相模", "330", "す", t6.plusMinutes(1), "PRINTED"), false);
        // ⑦ 番号だけの候補が違う
        LocalDateTime t7 = base.plusHours(6);
        kanaPair("7777", t7);
        long wrong7 = take(t7, detailSlip("7771", "湘南", "330", "す", t7.plusMinutes(1), "PRINTED"), false);
        // 数えない物: 車牌の無い伝票（別に数える）・作廃・捨てた取り入れ・前の日・伝票に入らなかった
        take(base.plusHours(7), detailSlip("", null, null, null, base.plusHours(7), "PRINTED"), false);
        take(base.plusHours(7), detailSlip("8888", null, null, null, base.plusHours(7), "VOID"), false);
        take(base.plusHours(7), detailSlip("8888", null, null, null, base.plusHours(7), "PRINTED"), true);
        take(day.atStartOfDay().minusSeconds(1), detailSlip("8888", null, null, null, base, "PRINTED"), false);
        take(base.plusHours(7), null, false);

        var r = report().score(day);

        assertThat(r.presses()).isEqualTo(7);
        assertThat(r.noPlate()).isEqualTo(1);
        assertThat(r.serialRight()).as("①").isEqualTo(1);
        assertThat(r.filledRight()).as("②").isEqualTo(1);
        assertThat(r.solidWrong()).as("③").isEqualTo(1);
        assertThat(r.solidRight()).as("④").isEqualTo(1);
        assertThat(r.none()).as("⑤").isEqualTo(1);
        assertThat(r.filledWrong()).as("⑥").isEqualTo(1);
        assertThat(r.serialWrong()).as("⑦").isEqualTo(1);
        assertThat(r.wrongTakeIds()).containsExactly(wrong, wrong6, wrong7);
        assertThat(located(false).scaleNow(null).state()).as("開単へは出さない").isEqualTo(State.NONE);
    }

    @Test
    void 試行の成績_取り入れの印は明細が先_伝票の詳細が空なら番号だけで比べる() {
        java.time.LocalDate day = java.time.LocalDate.of(2026, 11, 19);
        LocalDateTime t = day.atTime(9, 0);
        jdbc.update("DELETE FROM scale_takes WHERE boot_id = 'trial'");
        readShot("1111", "湘南", "330", "す", null, t.minusSeconds(8), t.minusSeconds(5));
        readShot("1111", "湘南", "330", "す", null, t.minusSeconds(4), t.minusSeconds(2));
        long other = detailSlip("9999", null, null, null, t, "PRINTED");
        long real = detailSlip("1111", "", null, null, t.plusMinutes(1), "PRINTED");
        long id = take(t, other, false);
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, tare_scale_take_id) VALUES (?, 1, '架空', ?)", real, id);

        var r = report().score(day);

        assertThat(r.solidRight()).isEqualTo(1);
        assertThat(r.presses()).isEqualTo(1);
    }
}
