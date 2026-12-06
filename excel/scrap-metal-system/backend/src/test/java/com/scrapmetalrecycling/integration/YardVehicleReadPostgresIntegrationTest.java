package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.YardAgentHeartbeatService;
import com.scrapmetalrecycling.service.YardImagePayload;
import com.scrapmetalrecycling.service.YardPlateReader;
import com.scrapmetalrecycling.service.YardPlateReader.RawPlate;
import com.scrapmetalrecycling.service.YardVehicleEventService;
import com.scrapmetalrecycling.service.YardVehicleReadService;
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

import javax.imageio.ImageIO;
import javax.sql.DataSource;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;
import java.util.ArrayDeque;
import java.util.Base64;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Executor;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 来場カメラのナンバー読み取りを<b>実 PostgreSQL</b>で走らせる（視覚モデルだけ替え玉）。
 *
 * <p>確かめたいのは SQL の側 —— {@code PENDING} の柵・BYTEA の差し替え・V80 の CHECK
 * （原図 1MB・サムネ 24KB・NOT NULL）と噛み合うか。替え玉の jdbc では出ない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("来場カメラ: ナンバーを読んで書き戻し、原図を捨てて小図だけ残す")
class YardVehicleReadPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("yard_read_test")
                    .withUsername("test")
                    .withPassword("test");

    private static final Executor DIRECT = Runnable::run;

    private static JdbcTemplate jdbc;
    private static YardVehicleEventService events;
    private static byte[] frameJpeg;
    private static byte[] thumbJpeg;

    private FakeReader reader;
    private final com.scrapmetalrecycling.service.YardArrivalHub arrivalHub =
            new com.scrapmetalrecycling.service.YardArrivalHub();

    /** 替え玉の読み手。答えを順に返し、呼ばれた回数を数える。 */
    private static final class FakeReader implements YardPlateReader {
        final Deque<Optional<RawPlate>> answers = new ArrayDeque<>();
        boolean configured = true;
        int calls;

        @Override public boolean isConfigured() { return configured; }
        @Override public String modelId() { return "fake-model"; }
        @Override public Optional<RawPlate> read(byte[] imageBytes, String mime) {
            calls++;
            assertThat(imageBytes).isNotEmpty();
            return answers.isEmpty() ? Optional.empty() : answers.poll();
        }
        FakeReader answer(RawPlate plate) { answers.add(Optional.of(plate)); return this; }
        FakeReader noAnswer() { answers.add(Optional.empty()); return this; }
    }

    @BeforeAll
    static void migrate() throws Exception {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        events = new YardVehicleEventService(jdbc, new YardAgentHeartbeatService(jdbc));

        // 暗い地に白い「ナンバー」を置いた 1280×720 のコマ（枠 0.5〜0.65 × 0.5〜0.6）
        BufferedImage img = new BufferedImage(1280, 720, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(30, 30, 30));
        g.fillRect(0, 0, 1280, 720);
        g.setColor(Color.WHITE);
        g.fillRect(640, 360, 192, 72);
        g.dispose();
        frameJpeg = jpeg(img);
        thumbJpeg = jpeg(new BufferedImage(160, 90, BufferedImage.TYPE_INT_RGB));
    }

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM yard_vehicle_events");
        reader = new FakeReader();
    }

    // ---------- helpers ----------

    private static byte[] jpeg(BufferedImage img) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpeg", out);
        return out.toByteArray();
    }

    private YardVehicleReadService service(boolean enabled, int dailyCap) {
        return new YardVehicleReadService(jdbc, reader, DIRECT, arrivalHub, enabled, dailyCap, "");
    }

    private YardVehicleReadService service() {
        return service(true, 1500);
    }

    private static long ingest(int frames) {
        List<YardVehicleEventService.FrameInput> inputs = new java.util.ArrayList<>();
        for (int position = 1; position <= frames; position++) {
            inputs.add(new YardVehicleEventService.FrameInput(position,
                    YardImagePayload.ofImage("image", "image/jpeg",
                            Base64.getEncoder().encodeToString(frameJpeg)),
                    YardImagePayload.ofThumb("thumb", "image/jpeg",
                            Base64.getEncoder().encodeToString(thumbJpeg)),
                    1280, 720, 50.0 - position));
        }
        return events.ingest(UUID.randomUUID().toString(), "agent-1", "cam-" + UUID.randomUUID().toString().substring(0, 8),
                "WORK", LocalDateTime.now(), false, null, null, "AGENT", inputs).eventId();
    }

    private static RawPlate full(String serial) {
        return new RawPlate("clear", "湘南", "330", "す", serial, null, 0.5, 0.5, 0.65, 0.6, "truck");
    }

    private static Map<String, Object> event(long id) {
        return jdbc.queryForMap(
                "SELECT read_status, plate_no_guess, plate_region_guess, plate_class_guess, "
                        + "plate_kana_guess, plate_visibility, read_error, read_model, read_at, vehicle_type "
                        + "FROM yard_vehicle_events WHERE id = ?", id);
    }

    private static List<Map<String, Object>> frames(long eventId) {
        return jdbc.queryForList(
                "SELECT id, byte_size, thumb_byte_size, image_bytes, thumb_bytes, sha256 "
                        + "FROM yard_vehicle_event_frames WHERE event_id = ? ORDER BY position", eventId);
    }

    // ---------- 読めたとき ----------

    @Test
    void 四要素が読めたら書き戻し_原図を捨ててナンバーの小図だけ残す() throws Exception {
        long id = ingest(2);
        reader.answer(full("12-34"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(e.get("read_status")).isEqualTo("DONE");
        assertThat(e.get("plate_no_guess")).isEqualTo("1234");
        assertThat(e.get("plate_region_guess")).isEqualTo("湘南");
        assertThat(e.get("plate_class_guess")).isEqualTo("330");
        assertThat(e.get("plate_kana_guess")).isEqualTo("す");
        assertThat(e.get("plate_visibility")).isEqualTo("clear");
        assertThat(e.get("read_model")).isEqualTo("fake-model");
        assertThat(e.get("read_at")).isNotNull();
        assertThat(e.get("read_error")).isNull();
        assertThat(reader.calls).as("1 枚目で四要素が読めたら 2 枚目は読まない").isEqualTo(1);

        List<Map<String, Object>> left = frames(id);
        assertThat(left).as("残るのは小図の 1 行だけ").hasSize(1);
        byte[] image = (byte[]) left.get(0).get("image_bytes");
        byte[] thumb = (byte[]) left.get(0).get("thumb_bytes");
        assertThat(image).as("原図の列にも小図が入る＝原図は残っていない").isEqualTo(thumb);
        assertThat(image.length).isLessThanOrEqualTo(24_576);
        assertThat(image).isNotEqualTo(frameJpeg);
        BufferedImage crop = ImageIO.read(new ByteArrayInputStream(image));
        assertThat(crop.getWidth()).as("全景（1280）ではなく切り抜き").isLessThan(400);
        assertThat(crop.getRGB(crop.getWidth() / 2, crop.getHeight() / 2) & 0xFF).isGreaterThan(200);
    }

    @Test
    void 車号が読めたら_開単で待っている画面を起こし_その車が小図つきで来車に並ぶ() {
        long id = ingest(1);
        reader.answer(full("12-34"));
        String before = arrivalHub.token();

        service().submit(id);

        assertThat(arrivalHub.token()).as("読めた＝来車の並びが変わった").isNotEqualTo(before);
        var arrivals = new com.scrapmetalrecycling.service.YardArrivalService(jdbc,
                new com.scrapmetalrecycling.service.YardPlateHistory(jdbc), arrivalHub, true, 90, 60, 180, "", 600)
                .snapshot().arrivals();
        assertThat(arrivals).hasSize(1);
        assertThat(arrivals.get(0).plateNo()).isEqualTo("1234");
        assertThat(arrivals.get(0).full()).as("読み 1 件では地名・かなを埋めない（多数決・2026-11-23）").isFalse();
        assertThat(arrivals.get(0).imageEventId()).as("読みが残した小図をそのまま見せられる").isEqualTo(id);
    }

    @Test
    void 車号が読めなければ_待っている画面は起こさない() {
        long id = ingest(1);
        reader.answer(RawPlate.withoutBox("none", null, null, null, null, null));
        String before = arrivalHub.token();

        service().submit(id);

        assertThat(event(id).get("read_status")).isEqualTo("DONE");
        assertThat(arrivalHub.token()).isEqualTo(before);
    }

    @Test
    void 一枚目で欠けた要素を二枚目が補う() {
        long id = ingest(2);
        reader.answer(new RawPlate("partial", "湘南", "330", "?", "12-34", "斜め", 0.5, 0.5, 0.65, 0.6, "truck"))
              .answer(full("12-34"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(reader.calls).isEqualTo(2);
        assertThat(e.get("plate_no_guess")).isEqualTo("1234");
        assertThat(e.get("plate_kana_guess")).isEqualTo("す");
        assertThat(e.get("plate_visibility")).isEqualTo("clear");
        assertThat(frames(id)).hasSize(1);
    }

    /**
     * 管理者が会社設定でモデルを切り替えた瞬間に、1 つの事象を読んでいた（Codex P2・#1926）。
     * 事象の頭で 1 回だけモデルを取り、2 枚目も同じモデルで読み、{@code read_model} にもそれを書く ——
     * 1 枚目と 2 枚目でモデルが割れたり、記録が実際に使っていないモデルを指したりしない。
     */
    @Test
    void 読んでいる途中でモデルを切り替えても_その事象は最初のモデルで読み切りそれを記録する() {
        long id = ingest(2);
        List<String> used = new java.util.ArrayList<>();
        String[] current = {"model-a"};
        Deque<RawPlate> answers = new ArrayDeque<>(List.of(
                new RawPlate("partial", "湘南", "330", "?", "12-34", "斜め", 0.5, 0.5, 0.65, 0.6, "truck"),
                full("12-34")));
        YardPlateReader switching = new YardPlateReader() {
            @Override public boolean isConfigured() { return true; }
            @Override public String modelId() { return current[0]; }
            @Override public Optional<RawPlate> read(byte[] imageBytes, String mime) {
                return read(imageBytes, mime, current[0]);
            }
            // 修正前の interface には無い形でも通るよう @Override を付けない
            public Optional<RawPlate> read(byte[] imageBytes, String mime, String model) {
                used.add(model);
                current[0] = "model-b";   // 1 枚目を読んだ直後に管理者が切り替えた
                return Optional.of(answers.poll());
            }
        };

        new YardVehicleReadService(jdbc, switching, DIRECT, arrivalHub, true, 1500, "").submit(id);

        assertThat(used).as("1 つの事象の中でモデルが割れない").containsExactly("model-a", "model-a");
        assertThat(event(id).get("read_model")).as("記録は実際に使ったモデル").isEqualTo("model-a");
        assertThat(event(id).get("plate_no_guess")).isEqualTo("1234");
    }

    @Test
    void 一連番号しか読めなければ車号だけ書く() {
        long id = ingest(1);
        reader.answer(new RawPlate("partial", null, "3?0", null, "・1 23", "遠い", 0.5, 0.5, 0.65, 0.6, "truck"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(e.get("read_status")).isEqualTo("DONE");
        assertThat(e.get("plate_no_guess")).isEqualTo("123");
        assertThat(e.get("plate_region_guess")).isNull();
        assertThat(e.get("plate_class_guess")).isNull();
        assertThat(e.get("plate_kana_guess")).isNull();
        assertThat(e.get("plate_visibility")).isEqualTo("partial");
    }

    @Test
    void 二枚の一連番号が割れたら採らず_画像も残さない() {
        long id = ingest(2);
        reader.answer(new RawPlate("partial", "湘南", "330", "?", "12-34", null, 0.5, 0.5, 0.65, 0.6, "truck"))
              .answer(full("12-84"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(e.get("read_status")).isEqualTo("DONE");
        assertThat(e.get("plate_no_guess")).isNull();
        assertThat(e.get("plate_region_guess")).isNull();
        assertThat(e.get("plate_visibility")).isEqualTo("partial");
        assertThat((String) e.get("read_error")).contains("食い違った");
        assertThat(frames(id)).isEmpty();
    }

    @Test
    void 読めない桁が一つでもあれば車号を書かない() {
        long id = ingest(1);
        reader.answer(new RawPlate("partial", "湘南", "330", "す", "12-?4", "泥", 0.5, 0.5, 0.65, 0.6, "truck"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(e.get("read_status")).isEqualTo("DONE");
        assertThat(e.get("plate_no_guess")).isNull();
        assertThat(e.get("plate_region_guess")).as("車号が無いなら詳細も書かない").isNull();
        assertThat(frames(id)).isEmpty();
    }

    @Test
    void ナンバーが写っていなければ一枚で止め_画像を残さない() {
        long id = ingest(2);
        reader.answer(RawPlate.withoutBox("none", null, null, null, null, "車なし"));

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(reader.calls).isEqualTo(1);
        assertThat(e.get("read_status")).isEqualTo("DONE");
        assertThat(e.get("plate_no_guess")).isNull();
        assertThat(e.get("plate_visibility")).isEqualTo("none");
        assertThat(frames(id)).isEmpty();
    }

    @Test
    void 読めても枠が無ければ_全景は残さない() {
        long id = ingest(1);
        reader.answer(RawPlate.withoutBox("clear", "湘南", "330", "す", "12-34", null));

        service().submit(id);

        assertThat(event(id).get("plate_no_guess")).isEqualTo("1234");
        assertThat(frames(id)).as("切り抜けないなら 1 枚も残さない").isEmpty();
    }

    // ---------- 読めなかった・読まないとき ----------

    @Test
    void 応答が無ければ_FAILED_二回までしか呼ばない() {
        long id = ingest(3);

        service().submit(id);

        Map<String, Object> e = event(id);
        assertThat(e.get("read_status")).isEqualTo("FAILED");
        assertThat(e.get("plate_no_guess")).isNull();
        assertThat(reader.calls).isEqualTo(2);
        assertThat(frames(id)).as("外へ送った原図は応答が無くても残さない（FAILED は読み直さない）").isEmpty();
    }

    @Test
    void 鍵が無ければ_SKIPPED_で_何も送らない() {
        long id = ingest(1);
        reader.configured = false;

        service().submit(id);

        assertThat(event(id).get("read_status")).isEqualTo("SKIPPED");
        assertThat(reader.calls).isZero();
    }

    @Test
    void 切なら何もしない() {
        long id = ingest(1);
        reader.answer(full("12-34"));
        YardVehicleReadService off = service(false, 1500);

        off.submit(id);
        off.sweepStalled();
        off.purgeExpired();

        assertThat(event(id).get("read_status")).isEqualTo("PENDING");
        assertThat(reader.calls).isZero();
        assertThat(frames(id)).as("期限内の画像は切でも消さない").hasSize(1);
    }

    @Test
    void 切なら受け取った時点で原図を残さず_縮略図だけ置く() {
        long id = ingest(2);

        service(false, 1500).submit(id);

        List<Map<String, Object>> left = frames(id);
        assertThat(left).as("行は残す（来車の並びの縮略図に使う）").hasSize(2);
        for (Map<String, Object> row : left) {
            assertThat((byte[]) row.get("image_bytes"))
                    .as("裁定 319: 大図は存さない —— 原図の列にも縮略図が入る").isEqualTo(thumbJpeg);
            assertThat(((Number) row.get("byte_size")).intValue()).isEqualTo(thumbJpeg.length);
        }
        assertThat(event(id).get("read_status")).isEqualTo("PENDING");
        assertThat(reader.calls).isZero();
    }

    @Test
    void 原図が残っていなければ_読まずに_SKIPPED() {
        long id = ingest(1);
        service(false, 1500).submit(id);   // 切の間に受け取った＝縮略図だけ
        reader.answer(full("12-34"));

        service().submit(id);

        assertThat(event(id).get("read_status")).isEqualTo("SKIPPED");
        assertThat(reader.calls).as("縮略図を AI へ送らない（読めても当てにならない）").isZero();
        assertThat(frames(id)).hasSize(1);
    }

    @Test
    void 切った後も_残した小図は七日で消える() {
        long id = ingest(1);
        reader.answer(full("12-34"));
        service().submit(id);
        assertThat(frames(id)).hasSize(1);
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?",
                LocalDateTime.now().minusDays(8), id);

        service(false, 1500).purgeExpired();

        assertThat(frames(id)).as("読み取りを切っても、消す約束（裁定 255・319）は止めない").isEmpty();
    }

    @Test
    void 読み終えたイベントは二度読まない() {
        long id = ingest(1);
        reader.answer(full("12-34")).answer(full("99-99"));
        YardVehicleReadService service = service();

        service.submit(id);
        service.submit(id);

        assertThat(reader.calls).isEqualTo(1);
        assertThat(event(id).get("plate_no_guess")).isEqualTo("1234");
    }

    @Test
    void 一日の上限に達したら_SKIPPED() {
        long first = ingest(1);
        long second = ingest(1);
        reader.answer(full("12-34")).answer(full("56-78"));
        YardVehicleReadService capped = service(true, 1);

        capped.submit(first);
        capped.submit(second);

        assertThat(event(first).get("read_status")).isEqualTo("DONE");
        assertThat(event(second).get("read_status")).isEqualTo("SKIPPED");
        assertThat((String) event(second).get("read_error")).contains("上限");
        assertThat(reader.calls).isEqualTo(1);
    }

    // ---------- 掃除 ----------

    @Test
    void 掃除は取りこぼしを拾い_十分より古い物は読まずに閉じる() {
        long stale = ingest(1);
        long stalled = ingest(1);
        long fresh = ingest(1);
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE yard_vehicle_events SET received_at = ? WHERE id = ?", now.minusMinutes(11), stale);
        jdbc.update("UPDATE yard_vehicle_events SET received_at = ? WHERE id = ?", now.minusMinutes(2), stalled);
        reader.answer(full("12-34"));

        service().sweepStalled();

        assertThat(event(stale).get("read_status")).isEqualTo("SKIPPED");
        assertThat(event(stalled).get("read_status")).isEqualTo("DONE");
        assertThat(event(fresh).get("read_status")).as("受け取ったばかりの物は列の中に居る").isEqualTo("PENDING");
        assertThat(reader.calls).isEqualTo(1);
    }

    @Test
    void 期限切れの画像を消す_小図は七日_読めていない原図は十五分で縮略図に替える() {
        YardVehicleReadService service = service();
        long cropOld = ingest(1);
        long cropRecent = ingest(1);
        long originalOld = ingest(1);
        long originalRecent = ingest(1);
        reader.answer(full("12-34")).answer(full("56-78"));
        service.submit(cropOld);
        service.submit(cropRecent);
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?", now.minusDays(8), cropOld);
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?", now.minusDays(6), cropRecent);
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?", now.minusMinutes(16), originalOld);
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?", now.minusMinutes(5), originalRecent);

        service.purgeExpired();

        assertThat(frames(cropOld)).isEmpty();
        assertThat(frames(cropRecent)).hasSize(1);
        assertThat(frames(originalOld)).as("原図だけ捨て、縮略図は 7 日残す").hasSize(1);
        assertThat((byte[]) frames(originalOld).get(0).get("image_bytes")).isEqualTo(thumbJpeg);
        assertThat((byte[]) frames(originalRecent).get(0).get("image_bytes"))
                .as("まだ読む途中かもしれない原図は残す").isEqualTo(frameJpeg);
    }

    @Test
    void 縮略図に替えた行も_七日で消える() {
        long id = ingest(1);
        service(false, 1500).submit(id);
        jdbc.update("UPDATE yard_vehicle_event_frames SET created_at = ? WHERE event_id = ?",
                LocalDateTime.now().minusDays(8), id);

        service(false, 1500).purgeExpired();

        assertThat(frames(id)).isEmpty();
    }

    // ---------- 車両の種類・読まないカメラ（量った時刻の車のため・2026-11-24） ----------

    @Test
    void 車両の種類を書く_知らない語は書かず_一枚でも車両なら何も無いにしない() {
        long truck = ingest(1);
        reader.answer(full("12-34"));
        service().submit(truck);
        assertThat(event(truck).get("vehicle_type")).isEqualTo("truck");

        long fork = ingest(1);
        reader.answer(new RawPlate("none", null, null, null, null, "フォークリフト", null, null, null, null, "Forklift"));
        service().submit(fork);
        assertThat(event(fork).get("vehicle_type")).as("大文字でも知っている語へ均す").isEqualTo("forklift");
        assertThat(event(fork).get("plate_no_guess")).isNull();

        long odd = ingest(1);
        reader.answer(new RawPlate("none", null, null, null, null, null, null, null, null, null, "spaceship"));
        service().submit(odd);
        assertThat(event(odd).get("vehicle_type")).as("モデルの自由な語は DB へ入れない").isNull();

        long twoFrames = ingest(2);
        reader.answer(new RawPlate("partial", null, null, null, "12-?4", null, null, null, null, null, "none"))
              .answer(new RawPlate("partial", null, null, null, "12-?4", null, null, null, null, null, "cart"));
        service().submit(twoFrames);
        assertThat(event(twoFrames).get("vehicle_type")).isEqualTo("cart");
    }

    @Test
    void 読まないカメラの写りは_API_を呼ばずに_SKIPPED_原図も捨てる_他のカメラは読む() {
        long gate = ingest(1);
        jdbc.update("UPDATE yard_vehicle_events SET camera_id = 'nvr-ch1' WHERE id = ?", gate);
        long scale = ingest(1);
        jdbc.update("UPDATE yard_vehicle_events SET camera_id = 'nvr-ch6' WHERE id = ?", scale);
        reader.answer(full("12-34"));
        YardVehicleReadService svc = new YardVehicleReadService(jdbc, reader, DIRECT, arrivalHub, true, 1500,
                " nvr-ch1 , nvr-ch5 ");

        svc.submit(gate);
        assertThat(event(gate).get("read_status")).isEqualTo("SKIPPED");
        assertThat(reader.calls).isZero();
        assertThat(frames(gate)).isEmpty();

        svc.submit(scale);
        assertThat(event(scale).get("read_status")).isEqualTo("DONE");
        assertThat(reader.calls).isEqualTo(1);
    }

    @Test
    void 一桁だけ欠けた読みは_車号にせず_裏づけの形で残す_読めた番号や割れた読みには残さない() {
        long id = ingest(1);
        reader.answer(full("?2-34"));
        service().submit(id);
        assertThat(event(id).get("plate_no_guess")).isNull();
        assertThat(observation(id)).isEqualTo("{\"partial\":\"?234\"}");

        reader = new FakeReader();
        long clean = ingest(2);
        reader.answer(full("?2-34")).answer(full("12-34"));
        service().submit(clean);
        assertThat(event(clean).get("plate_no_guess")).isEqualTo("1234");
        assertThat(observation(clean)).isNull();

        reader = new FakeReader();
        long two = ingest(1);
        reader.answer(full("??-34"));
        service().submit(two);
        assertThat(observation(two)).as("二桁欠けは票にならない").isNull();
    }

    private static String observation(long id) {
        return jdbc.queryForObject("SELECT observation_json FROM yard_vehicle_events WHERE id = ?", String.class, id);
    }
}
