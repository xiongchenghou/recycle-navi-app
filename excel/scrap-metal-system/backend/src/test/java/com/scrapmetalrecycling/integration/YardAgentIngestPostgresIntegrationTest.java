package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.YardAgentException;
import com.scrapmetalrecycling.service.YardAgentHeartbeatService;
import com.scrapmetalrecycling.service.YardImagePayload;
import com.scrapmetalrecycling.service.YardVehicleEventService;
import com.scrapmetalrecycling.service.YardWaitingSnapshotService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.Base64;
import java.util.List;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 来場カメラの受け取り（V80）を<b>実 PostgreSQL</b>で走らせる。
 *
 * <p>この repo の教訓のとおり、SQL 原文を固定する守衛は SQL を 1 文も実行しない
 * （{@code sql-guard-tests-never-execute-sql}）。ここで扱う 3 つは
 * <b>替え玉の jdbc では原理的に確かめられない</b>:</p>
 * <ul>
 *   <li>{@code ON CONFLICT DO NOTHING RETURNING id} —— 衝突時に<b>行を返さない</b>という
 *       PostgreSQL の挙動。Mockito は「何を返すか」をこちらが決めてしまうので、
 *       冪等が本当に効くかは実 DB でしか出ない</li>
 *   <li>移行の CHECK と Java 側の検査が<b>同じ値で切れているか</b>。片方だけ緩いと
 *       「アプリは通すのに DB が 500 を返す」になる</li>
 *   <li>日次上限が数える窓（{@code received_at} の日境界）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V80 来場カメラの受け取り: 実 DB で冪等・CHECK・日次上限を走らせる")
class YardAgentIngestPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("yard_test")
                    .withUsername("test")
                    .withPassword("test");

    private static JdbcTemplate jdbc;
    private static YardAgentHeartbeatService heartbeats;
    private static YardVehicleEventService events;
    private static YardWaitingSnapshotService waiting;

    /** 上限を小さくして、上限の検査が数十回の INSERT を要らないようにする */
    private static final int DAILY_CAP = 3;
    private static final int GATE_CAP = 2;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        heartbeats = new YardAgentHeartbeatService(jdbc);
        events = new YardVehicleEventService(jdbc, heartbeats);
        waiting = new YardWaitingSnapshotService(jdbc, heartbeats, DAILY_CAP, GATE_CAP);
    }

    // ---------- helpers ----------

    /** 最小の本物の JPEG（SOI + APP0 + EOI）。magic 検査を通る実体が要る */
    private static String jpegBase64(int filler) {
        byte[] head = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0};
        byte[] bytes = new byte[head.length + filler + 2];
        System.arraycopy(head, 0, bytes, 0, head.length);
        for (int i = head.length; i < bytes.length - 2; i++) {
            bytes[i] = (byte) (i % 251);   // 中身を変えて sha256 を散らす
        }
        bytes[bytes.length - 2] = (byte) 0xFF;
        bytes[bytes.length - 1] = (byte) 0xD9;
        return Base64.getEncoder().encodeToString(bytes);
    }

    private static YardImagePayload image(int filler) {
        return YardImagePayload.ofImage("image", "image/jpeg", jpegBase64(filler));
    }

    private static YardImagePayload thumb(int filler) {
        return YardImagePayload.ofThumb("thumb", "image/jpeg", jpegBase64(filler));
    }

    private static YardVehicleEventService.FrameInput frame(int position) {
        return new YardVehicleEventService.FrameInput(
                position, image(1000 + position), thumb(100 + position), 1280, 720, 42.5);
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }

    private int countFrames(long eventId) {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM yard_vehicle_event_frames WHERE event_id = ?",
                Integer.class, eventId);
        return n == null ? 0 : n;
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("作業位のイベント")
    class Events {

        @Test
        @DisplayName("【陽性対照】1 件仕舞うと行と画像が実在し、PENDING/OPEN で置かれる")
        void storesTheEventAndItsFrames() {
            String k = key();
            YardVehicleEventService.Ingested r = events.ingest(
                    k, "yard-work", "cam-work-1", "WORK", null, false, null, "0,0,100,70",
                    "AGENT", List.of(frame(1), frame(2)));

            assertThat(r.duplicate()).isFalse();
            assertThat(countFrames(r.eventId())).isEqualTo(2);

            List<?> row = jdbc.queryForList(
                    "SELECT read_status, resolution, customer_id, zone, received_at "
                            + "FROM yard_vehicle_events WHERE id = ?", r.eventId());
            assertThat(row).hasSize(1);
            java.util.Map<?, ?> m = (java.util.Map<?, ?>) row.get(0);
            assertThat(m.get("read_status")).as("読み取りは次の便。まず PENDING で置く").isEqualTo("PENDING");
            assertThat(m.get("resolution")).isEqualTo("OPEN");
            assertThat(m.get("customer_id")).as("OPEN の行に顧客は付かない（CHECK と同じ約束）").isNull();
            assertThat(m.get("zone")).isEqualTo("WORK");
            assertThat(m.get("received_at")).as("受け取り時刻はアプリが入れる（DB DEFAULT を持たない）")
                    .isNotNull();
        }

        @Test
        @DisplayName("🔴 同じ eventKey の再送は 2 枚目を作らない — 画像も 1 バイト増えない")
        void resendIsIdempotentAndWritesNoSecondImage() {
            String k = key();
            YardVehicleEventService.Ingested first = events.ingest(
                    k, "yard-work", "cam-idem", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1)));
            YardVehicleEventService.Ingested again = events.ingest(
                    k, "yard-work", "cam-idem", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1), frame(2)));

            assertThat(again.duplicate()).isTrue();
            assertThat(again.eventId()).isEqualTo(first.eventId());
            assertThat(countFrames(first.eventId()))
                    .as("2 回目は画像を書かない。書くと UNIQUE(event_id, position) で 500 になるか、"
                            + "枚数が増えて費用が倍になる")
                    .isEqualTo(1);
        }

        @Test
        @DisplayName("🔴 再送で人の決めた結果が巻き戻らない（上書きにしていないこと）")
        void resendDoesNotUndoAHumanDecision() {
            String k = key();
            long id = events.ingest(k, "yard-work", "cam-decided", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1))).eventId();
            // 人が「この客」と決めた状態を作る
            jdbc.update("UPDATE yard_vehicle_events SET resolution = 'LEARNED', customer_id = 1 "
                    + "WHERE id = ?", id);

            events.ingest(k, "yard-work", "cam-decided", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1)));

            String resolution = jdbc.queryForObject(
                    "SELECT resolution FROM yard_vehicle_events WHERE id = ?", String.class, id);
            assertThat(resolution)
                    .as("再送は電波の都合で起きる。上書きにすると事務員には"
                            + "「さっき選んだのに戻っている」と見える")
                    .isEqualTo("LEARNED");
        }

        @Test
        @DisplayName("同じカメラの前の未決イベントは SUPERSEDED になる（古い車が居座らない）")
        void theOlderOpenEventOnTheSameCameraIsSuperseded() {
            long older = events.ingest(key(), "yard-work", "cam-super", "WORK", null, false, null,
                    null, "AGENT", List.of(frame(1))).eventId();
            long newer = events.ingest(key(), "yard-work", "cam-super", "WORK", null, false, null,
                    null, "AGENT", List.of(frame(1))).eventId();

            assertThat(jdbc.queryForObject("SELECT resolution FROM yard_vehicle_events WHERE id = ?",
                    String.class, older)).isEqualTo("SUPERSEDED");
            assertThat(jdbc.queryForObject("SELECT resolution FROM yard_vehicle_events WHERE id = ?",
                    String.class, newer)).as("【陽性対照】新しいほうは OPEN のまま").isEqualTo("OPEN");
        }

        @Test
        @DisplayName("別のカメラの未決イベントは巻き添えにしない")
        void otherCamerasAreNotTouched() {
            long other = events.ingest(key(), "yard-gate", "cam-other", "GATE", null, false, null,
                    null, "AGENT", List.of(frame(1))).eventId();
            events.ingest(key(), "yard-work", "cam-mine", "WORK", null, false, null,
                    null, "AGENT", List.of(frame(1)));

            assertThat(jdbc.queryForObject("SELECT resolution FROM yard_vehicle_events WHERE id = ?",
                    String.class, other))
                    .as("場内と門外は別々に動く。片方が来たからといって他方の車は消えていない")
                    .isEqualTo("OPEN");
        }

        @Test
        @DisplayName("送り方の誤りは 400 で返す（DB の制約に当てて 500 にしない）")
        void badRequestsAreRefusedBeforeTheDatabase() {
            assertThatThrownBy(() -> events.ingest(key(), "a", "c", "WORK", null, false, null, null,
                    "AGENT", List.of()))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("frames");

            assertThatThrownBy(() -> events.ingest(key(), "a", "c", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1), frame(1))))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("position");

            assertThatThrownBy(() -> events.ingest(key(), "a", "c", "BASEMENT", null, false, null,
                    null, "AGENT", List.of(frame(1))))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("zone");

            assertThatThrownBy(() -> events.ingest(null, "a", "c", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1))))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("eventKey");
        }

        @Test
        @DisplayName("🔴 DB の CHECK と Java の検査が同じ値で切れている（4 枚目・position 0）")
        void javaAndTheDatabaseAgreeOnTheLimits() {
            assertThatThrownBy(() -> events.ingest(key(), "a", "c", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1), frame(2), frame(3), frame(4))))
                    .as("Java 側が先に断る。抜けると DB の CHECK に当たって 500 になる")
                    .isInstanceOf(YardAgentException.class);

            // 【陽性対照】DB 側の CHECK も本当に 4 枚目を拒むことを直に確かめる
            long id = events.ingest(key(), "a", "c", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1))).eventId();
            assertThatThrownBy(() -> jdbc.update(
                    "INSERT INTO yard_vehicle_event_frames "
                            + "(event_id, position, mime, byte_size, sha256, image_bytes, "
                            + " thumb_mime, thumb_byte_size, thumb_bytes, created_at) "
                            + "VALUES (?, 4, 'image/jpeg', 3, ?, ?, 'image/jpeg', 3, ?, now())",
                    id, "0".repeat(64), new byte[]{1, 2, 3}, new byte[]{1, 2, 3}))
                    .as("この対照が緑になったら、上の Java 側の断りは何も守っていない")
                    .hasMessageContaining("ck_yard_vehicle_event_frames_position");
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("待機エリアのスナップ")
    class Waiting {

        @Test
        @DisplayName("【陽性対照】1 枚仕舞える。再送は 2 枚目を作らない")
        void storesAndIsIdempotent() {
            String k = key();
            YardWaitingSnapshotService.Ingested first = waiting.ingest(
                    k, "yard-wait", "cam-w1", "WAITING", null, "CHANGE", "0,0,100,100", 5, false,
                    image(2000), thumb(200), 1280, 720);
            YardWaitingSnapshotService.Ingested again = waiting.ingest(
                    k, "yard-wait", "cam-w1", "WAITING", null, "CHANGE", "0,0,100,100", 5, false,
                    image(2000), thumb(200), 1280, 720);

            assertThat(first.duplicate()).isFalse();
            assertThat(again.duplicate()).isTrue();
            assertThat(again.snapshotId()).isEqualTo(first.snapshotId());
            assertThat(jdbc.queryForObject(
                    "SELECT COUNT(*) FROM yard_waiting_snapshots WHERE snapshot_key = ?",
                    Integer.class, k)).isEqualTo(1);
        }

        @Test
        @DisplayName("🔴 裁定 319: 原図は 15 分で縮略図に替え、行は 7 日で消す")
        void purgeKeepsOnlyTheThumbForSevenDays() {
            java.util.function.Function<Integer, Long> put = i -> waiting.ingest(
                    key(), "yard-wait", "cam-purge-" + i, "WAITING", null, "CHANGE", null, 4, false,
                    image(5000 + i), thumb(500 + i), 1280, 720).snapshotId();
            long expired = put.apply(1), recentThumb = put.apply(2), oldOriginal = put.apply(3), fresh = put.apply(4);
            LocalDateTime now = com.scrapmetalrecycling.util.JstBusinessDate.now();
            String age = "UPDATE yard_waiting_snapshots SET created_at = ? WHERE id = ?";
            jdbc.update(age, now.minusDays(8), expired);
            jdbc.update(age, now.minusDays(6), recentThumb);
            jdbc.update(age, now.minusMinutes(16), oldOriginal);
            jdbc.update(age, now.minusMinutes(5), fresh);

            waiting.purgeExpired();

            String sameAsThumb = "SELECT image_bytes = thumb_bytes AND byte_size = thumb_byte_size "
                    + "AND sha256 = encode(sha256(thumb_bytes), 'hex') FROM yard_waiting_snapshots WHERE id = ?";
            String count = "SELECT COUNT(*) FROM yard_waiting_snapshots WHERE id = ?";
            assertThat(jdbc.queryForObject(count, Integer.class, expired)).as("7 日を過ぎた行は消す").isZero();
            assertThat(jdbc.queryForObject(sameAsThumb, Boolean.class, recentThumb)).as("6 日前＝縮略図だけで残る").isTrue();
            assertThat(jdbc.queryForObject(sameAsThumb, Boolean.class, oldOriginal)).as("16 分前の原図は縮略図へ").isTrue();
            assertThat(jdbc.queryForObject(sameAsThumb, Boolean.class, fresh)).as("5 分前の原図はまだ残す").isFalse();
        }

        @Test
        @DisplayName("🔴 日次上限に達したら 429（400 ではない — 明日また撮ればよい）")
        void theDailyCapRefusesWithTooManyRequests() {
            String camera = "cam-cap";
            for (int i = 0; i < DAILY_CAP; i++) {
                YardWaitingSnapshotService.Ingested r = waiting.ingest(
                        key(), "yard-wait", camera, "WAITING", null, "CHANGE", null, 4, false,
                        image(3000 + i), thumb(300 + i), 640, 360);
                assertThat(r.capReached())
                        .as("最後の 1 枚で capReached が立つ（心跳にも載せて撮る前に止める）")
                        .isEqualTo(i == DAILY_CAP - 1);
            }

            assertThatThrownBy(() -> waiting.ingest(
                    key(), "yard-wait", camera, "WAITING", null, "CHANGE", null, 4, false,
                    image(9000), thumb(900), 640, 360))
                    .isInstanceOf(YardAgentException.class)
                    .satisfies(e -> assertThat(((YardAgentException) e).status().value())
                            .as("429 なら spool に残して翌日へ。400 だと捨てられる")
                            .isEqualTo(429));
        }

        @Test
        @DisplayName("上限はカメラごとに独立（門外の混雑が場内を止めない）")
        void theCapIsPerCamera() {
            for (int i = 0; i < DAILY_CAP; i++) {
                waiting.ingest(key(), "yard-wait", "cam-busy", "WAITING", null, "CHANGE", null,
                        4, false, image(4000 + i), thumb(400 + i), 640, 360);
            }
            YardWaitingSnapshotService.Ingested quiet = waiting.ingest(
                    key(), "yard-wait", "cam-quiet", "WAITING", null, "CHANGE", null, 4, false,
                    image(5000), thumb(500), 640, 360);
            assertThat(quiet.duplicate()).isFalse();
            assertThat(quiet.capReached()).isFalse();
        }

        @Test
        @DisplayName("門外は場内より低い上限を持つ（公共道路なので撮る回数を抑える）")
        void theGateHasItsOwnLowerCap() {
            String camera = "cam-gate-cap";
            for (int i = 0; i < GATE_CAP; i++) {
                waiting.ingest(key(), "yard-gate", camera, "GATE", null, "CHANGE", null, 4, false,
                        image(6000 + i), thumb(600 + i), 640, 360);
            }
            assertThatThrownBy(() -> waiting.ingest(
                    key(), "yard-gate", camera, "GATE", null, "CHANGE", null, 4, false,
                    image(9100), thumb(910), 640, 360))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining(String.valueOf(GATE_CAP));
        }

        @Test
        @DisplayName("知らない区画・きっかけは 400（DB の CHECK に当てない）")
        void unknownZoneOrTriggerIsRefused() {
            assertThatThrownBy(() -> waiting.ingest(key(), "a", "c", "WORK", null, "CHANGE", null,
                    1, false, image(100), thumb(50), 1, 1))
                    .as("WORK は作業位イベントの区画で、待機スナップには使わない")
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("zone");

            assertThatThrownBy(() -> waiting.ingest(key(), "a", "c", "WAITING", null, "WHENEVER",
                    null, 1, false, image(101), thumb(51), 1, 1))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("triggerKind");
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("心跳")
    class Heartbeat {

        @Test
        @DisplayName("実例ごとに 1 行（単一行にすると 3 台が互いを上書きする）")
        void eachAgentInstanceKeepsItsOwnRow() {
            heartbeats.beat("yard-work", "1.0.0", "cam-a", "WORK", "READY", "model-a", null, null, null);
            heartbeats.beat("yard-gate", "1.0.0", "cam-b", "GATE", "READY", "model-b", null, null, null);

            Integer rows = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM yard_agent_heartbeat WHERE agent_id IN ('yard-work','yard-gate')",
                    Integer.class);
            assertThat(rows).isEqualTo(2);
        }

        @Test
        @DisplayName("知らないカメラ状態は ERROR へ倒す（NULL にすると画面が正常と同じ顔になる）")
        void unknownCameraStatusBecomesError() {
            heartbeats.beat("yard-odd", "1.0.0", "cam-c", "WORK", "WEIRD", null, null, null, null);
            assertThat(jdbc.queryForObject(
                    "SELECT camera_status FROM yard_agent_heartbeat WHERE agent_id = 'yard-odd'",
                    String.class)).isEqualTo("ERROR");
        }

        @Test
        @DisplayName("🔴 長すぎる detail で心跳が落ちない（落ちると元気なカメラがオフラインに見える）")
        void anOverlongDetailDoesNotBreakTheHeartbeat() {
            heartbeats.beat("yard-long", "1.0.0", "cam-d", "WORK", "READY", null,
                    "あ".repeat(500), null, null);
            String detail = jdbc.queryForObject(
                    "SELECT detail FROM yard_agent_heartbeat WHERE agent_id = 'yard-long'",
                    String.class);
            // 200 は移行の `detail VARCHAR(200)` と同じ値。ここに直書きするのは、
            // 片方だけ動かしたら落ちるようにするため（列を広げたらこの数字も動かす）
            assertThat(detail).hasSize(200);
        }

        @Test
        @DisplayName("知らない区画は断る（黙って NULL にすると、そのカメラの事件がどこにも出ない）")
        void unknownZoneIsRefused() {
            assertThatThrownBy(() -> heartbeats.beat("yard-bad", "1.0.0", "cam-e", "BASEMENT",
                    "READY", null, null, null, null))
                    .isInstanceOf(YardAgentException.class)
                    .hasMessageContaining("zone");
        }

        @Test
        @DisplayName("イベントを受け取ると last_event_at と件数が動く")
        void eventsAdvanceTheCounter() {
            heartbeats.beat("yard-count", "1.0.0", "cam-f", "WORK", "READY", null, null, null, null);
            events.ingest(key(), "yard-count", "cam-f", "WORK", null, false, null, null,
                    "AGENT", List.of(frame(1)));

            java.util.Map<String, Object> row = jdbc.queryForMap(
                    "SELECT event_count, last_event_at FROM yard_agent_heartbeat WHERE agent_id = 'yard-count'");
            assertThat(((Number) row.get("event_count")).intValue()).isEqualTo(1);
            assertThat(row.get("last_event_at")).isNotNull();
        }
    }
}
