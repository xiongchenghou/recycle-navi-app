package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PlateHistoryEntry;
import com.scrapmetalrecycling.service.face.*;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * C「顔で客を探す」（V217〔仮番〕）を本物の PG15 で。顔庫は偽物:
 * 預ける画像は "face:X" の文字列か、{@link #docImage} で作った PNG（{@link #docPerson} で誰の顔か決める）。
 * 探す画像 "face:X" は、預けた X の face を似ている度 {@link #similarity} で返す。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterFaceSearchIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;

    final MutableClock clock = new MutableClock(LocalDateTime.of(2026, 11, 18, 10, 0));
    /** AWS 側に在る face: faceId → 人 */
    final Map<String, String> aws = new LinkedHashMap<>();
    final Map<Integer, String> docPerson = new HashMap<>();
    final AtomicInteger searches = new AtomicInteger();
    final AtomicInteger faceSeq = new AtomicInteger();
    final Map<Long, List<PlateHistoryEntry>> cars = new HashMap<>();
    double similarity = 97;
    boolean engineFails = false;

    CounterFaceCheckService a;
    CounterFaceSearchSettings settings;
    CounterFaceIndexService index;
    CounterFaceSearchService svc;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void clean() {
        jdbc.execute("TRUNCATE customers, customer_faces, customer_face_opt_outs, counter_face_checks, customer_face_index, "
                + "counter_face_searches, customer_id_document_audit, slips CASCADE");
        jdbc.update("UPDATE counter_face_settings SET enabled = false, notice_posted_at = NULL, search_enabled = false, "
                + "search_notice_posted_at = NULL, lookup_align_seconds = DEFAULT, lookup_camera_side = DEFAULT WHERE id = 1");
        FaceMatcher matcher = new FaceMatcher() {
            public boolean isConfigured() { return true; }
            public int countFaces(byte[] jpeg) { return str(jpeg).equals("none") ? 0 : 1; }
            public double similarity(byte[] p, byte[] r) { return str(p).equals(str(r)) ? 99 : 20; }
        };
        FaceCollection fake = new FaceCollection() {
            public boolean isConfigured() { return true; }
            public Optional<Indexed> index(byte[] image, String externalId) {
                if (engineFails) throw new FaceMatcher.FaceEngineException("x", null);
                String who = person(image);
                if (who == null) return Optional.empty();
                String id = "f" + faceSeq.incrementAndGet();
                aws.put(id, who);
                return Optional.of(new Indexed(id, 0.25, 0.2, 0.3, 0.4));
            }
            public List<Hit> search(byte[] image, int maxFaces, double threshold) {
                searches.incrementAndGet();
                if (engineFails) throw new FaceMatcher.FaceEngineException("x", null);
                String who = person(image);
                if (similarity < threshold) return List.of();
                return aws.entrySet().stream().filter(e -> e.getValue().equals(who))
                        .map(e -> new Hit(e.getKey(), similarity)).limit(maxFaces).toList();
            }
            public void delete(Collection<String> faceIds) {
                if (engineFails) throw new FaceMatcher.FaceEngineException("x", null);
                faceIds.forEach(aws::remove);
            }
        };
        a = CounterFaceCheckServiceTestAccess.create(jdbc, matcher, p -> List.of(), clock);
        settings = CounterFaceSearchTestAccess.settings(jdbc, clock);
        index = CounterFaceSearchTestAccess.index(jdbc, fake, settings, clock);
        svc = CounterFaceSearchTestAccess.search(jdbc, fake, a, settings, id -> cars.getOrDefault(id, List.of()), clock);
    }

    String person(byte[] image) {
        String s = str(image);
        if (s.startsWith("face:")) return s.substring(5);
        return docPerson.get(Arrays.hashCode(image));
    }

    static String str(byte[] b) { return new String(b, StandardCharsets.UTF_8); }
    static byte[] img(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    long customer(String name, String plate) {
        return jdbc.queryForObject("INSERT INTO customers(name, name_kana, plate_no, customer_kind, phone, address) "
                        + "VALUES (?,?,?,'INDIVIDUAL','090-0000-1111','神奈川県横浜市中区山下町1-2-3') RETURNING id",
                Long.class, name, "ゴウセイ", plate);
    }

    byte[] docImage(String who) throws Exception {
        BufferedImage im = new BufferedImage(400, 250, BufferedImage.TYPE_INT_RGB);
        var g = im.createGraphics();
        g.setColor(new Color(who.hashCode()));
        g.fillRect(0, 0, 400, 250);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(im, "png", out);
        byte[] b = out.toByteArray();
        docPerson.put(Arrays.hashCode(b), who);
        return b;
    }

    long idDoc(long customerId, Long contactId, String who, String docType, String docNo) throws Exception {
        byte[] b = docImage(who);
        return jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id, contact_id, side, mime, byte_size, sha256, image_bytes, "
                        + "source, doc_type, doc_no, created_at) VALUES (?,?,'FRONT','image/png',?,?,?,'SCANNER',?,?,?) RETURNING id",
                Long.class, customerId, contactId, b.length, "0".repeat(64), b, docType, docNo, Timestamp.valueOf(clock.now()));
    }

    void slip(long customerId, LocalDateTime at) {
        long no = 990000 + faceSeq.incrementAndGet();
        jdbc.update("INSERT INTO slips(slip_no, transaction_date, customer_id, customer_name, status, slip_type, is_test) "
                + "VALUES (?,?,?,'x','SAVED','PURCHASE',false)", no, Timestamp.valueOf(at), customerId);
    }

    void storeFace(long id, String who) {
        jdbc.update("INSERT INTO customer_faces(customer_id, photo_jpeg, captured_at, last_seen_at) VALUES (?,?,?,?)",
                id, img(who), clock.now(), clock.now());
    }

    void enableAll() {
        a.updateSettings(true, true, "qaadmin");
        settings.update(true, true, null, "qaadmin");
    }

    /** iPad が客の決まっていない受付で 1 枚撮った（A が NO_CUSTOMER を書いてから C が探す・本番の流れ） */
    UUID shoot(String who) {
        UUID s = UUID.randomUUID();
        shoot(s, who);
        return s;
    }

    void shoot(UUID s, String who) {
        var row = a.probe(s, null, null, false, img(who));
        if (row.isPresent() && "NO_CUSTOMER".equals(row.get().reason())) svc.onProbe(s, img(who));
    }

    int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }

    // ── 開関 ──

    @Test void cannotTurnOnWithoutTheSearchNotice() {
        // 2026-11-23: 「顔で探す」は A（顔の照合）の開関を見ない —— A を閉じたままでも告示があれば開く
        assertThatThrownBy(() -> settings.update(true, false, null, "qaadmin")).hasMessageContaining("告示");
        assertThat(settings.read().searchEnabled()).isFalse();
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_face_settings SET search_enabled = true WHERE id = 1"))
                .isInstanceOf(DataIntegrityViolationException.class);
        settings.update(true, true, null, "qaadmin");
        assertThat(settings.read().searchEnabled()).isTrue();
        assertThat(settings.read().checkEnabled()).as("A は閉じたまま").isFalse();
        assertThat(settings.read().searchNoticePostedAt()).isEqualTo(clock.now());
        assertThat(svc.lookupActive()).as("A が閉じていても顔で探せる").isTrue();
        assertThat(svc.active()).as("収めた旧い道（iPad が黙って撮る）は A が閉じていれば動かない").isFalse();
        settings.update(false, true, null, "qaadmin");
        assertThat(svc.lookupActive()).isFalse();
    }

    @Test void alignSecondsIsASettingBetween10And60() {
        assertThat(settings.read().lookupAlignSeconds()).as("既定は 20 秒（大王 2026-11-23）").isEqualTo(20);
        settings.update(false, false, 45, "qaadmin");
        assertThat(settings.read().lookupAlignSeconds()).isEqualTo(45);
        settings.update(false, false, null, "qaadmin");
        assertThat(settings.read().lookupAlignSeconds()).as("秒数を送らなければ今の値のまま").isEqualTo(45);
        assertThatThrownBy(() -> settings.update(false, false, 9, "qaadmin")).hasMessageContaining("秒数");
        assertThatThrownBy(() -> settings.update(false, false, 61, "qaadmin")).hasMessageContaining("秒数");
        assertThat(settings.read().lookupAlignSeconds()).isEqualTo(45);
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_face_settings SET lookup_align_seconds = 5 WHERE id = 1"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void cameraSideIsAKnownSettingDefaultAuto() {
        assertThat(settings.read().lookupCameraSide()).as("既定は AUTO（iPad の向きから判じる・大王 2026-11-24）").isEqualTo("AUTO");
        settings.update(false, false, null, "LEFT", "qaadmin");
        assertThat(settings.read().lookupCameraSide()).isEqualTo("LEFT");
        assertThat(settings.read().lookupAlignSeconds()).as("カメラ位置だけ変えても秒数はそのまま").isEqualTo(20);
        settings.update(false, false, 30, "qaadmin");
        assertThat(settings.read().lookupCameraSide()).as("位置を送らない古い画面は今の値のまま").isEqualTo("LEFT");
        settings.update(false, false, null, "TOP", "qaadmin");
        assertThat(settings.read().lookupCameraSide()).isEqualTo("TOP");
        assertThatThrownBy(() -> settings.update(false, false, null, "left", "qaadmin")).hasMessageContaining("カメラの位置");
        assertThatThrownBy(() -> settings.update(false, false, null, "BOTTOM", "qaadmin")).hasMessageContaining("カメラの位置");
        assertThat(settings.read().lookupCameraSide()).isEqualTo("TOP");
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_face_settings SET lookup_camera_side = 'X' WHERE id = 1"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test void offMeansNoSearchAndNoIndex() throws Exception {
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        a.updateSettings(true, true, "qaadmin");
        index.scheduledSync();
        assertThat(aws).as("C が閉じている間は預けない").isEmpty();
        UUID s = shoot("face:A");
        assertThat(searches.get()).isZero();
        assertThat(svc.view(s, null).status()).isEqualTo("OFF");
    }

    // ── 顔庫の同期 ──

    /** 設定画面は「切っても最後の来店から 1 年・申し出で消える」と約束している（大王 2026-11-25 問答卡） */
    @Test void offStillRemovesFacesThatMustGoButAddsNothing() throws Exception {
        enableAll();
        long keep = customer("合成 残る", "1");
        long old = customer("合成 昔", "2");
        long optOut = customer("合成 申出", "3");
        long merged = customer("合成 統合", "4");
        long gone = customer("合成 削除", "5");
        for (long id : List.of(keep, old, optOut, merged, gone)) idDoc(id, null, "P" + id, "運転免許証", "000000001111");
        index.sync();
        assertThat(aws).hasSize(5);

        settings.update(false, true, null, "qaadmin");
        clock.plusDays(366);
        for (long id : List.of(keep, optOut, merged, gone)) slip(id, clock.now().minusDays(1));
        jdbc.update("INSERT INTO customer_face_opt_outs(customer_id, opted_out_at) VALUES (?, ?)", optOut, Timestamp.valueOf(clock.now()));
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", keep, merged);
        jdbc.update("DELETE FROM customers WHERE id = ?", gone);
        long fresh = customer("合成 新しい", "6");
        idDoc(fresh, null, "P" + fresh, "運転免許証", "000000002222");

        index.scheduledSync();

        assertThat(aws.values()).as("残る方はそのまま（開き直せばすぐ探せる）・新しい方は預けない").containsExactly("P" + keep);
        assertThat(count("customer_face_index")).isEqualTo(1);
    }

    @Test void offAndAwsDownKeepsTheRowsAndTheNextRoundRemovesThem() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1");
        idDoc(c, null, "A", "運転免許証", "000000001111");
        index.sync();
        settings.update(false, true, null, "qaadmin");
        clock.plusDays(366);
        engineFails = true;
        index.scheduledSync();
        assertThat(count("customer_face_index")).as("行だけ消えて AWS に顔が残る形を作らない").isEqualTo(1);
        engineFails = false;
        index.scheduledSync();
        assertThat(aws).isEmpty();
        assertThat(count("customer_face_index")).isZero();
    }

    @Test void idDocumentPhotoIsIndexedFirstAndAudited() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        long doc = idDoc(c, null, "A", "運転免許証", "123456789012");
        var r = index.sync();
        assertThat(r.added()).isEqualTo(1);
        assertThat(aws.values()).containsExactly("A");
        assertThat(jdbc.queryForObject("SELECT source FROM customer_face_index WHERE customer_id = ?", String.class, c)).isEqualTo("ID_DOCUMENT");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE customer_id = ? AND document_id = ? AND action = 'FACE_INDEX'",
                Integer.class, c, doc)).isEqualTo(1);
        assertThat(index.sync().added()).as("2 回目は何もしない").isZero();
    }

    @Test void counterFaceReplacesTheIdPhotoAndTheOldFaceIsDeletedInAws() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        String oldFace = aws.keySet().iterator().next();
        storeFace(c, "face:A");
        index.sync();
        assertThat(aws).doesNotContainKey(oldFace).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT source FROM customer_face_index WHERE customer_id = ?", String.class, c)).isEqualTo("COUNTER");
    }

    @Test void reuploadedIdDocumentReplacesTheIndexedFace() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        long doc = idDoc(c, null, "A", "運転免許証", "123456789012");
        long contact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) VALUES (?, '合成 花子', now(), now()) RETURNING id", Long.class, c);
        long cdoc = idDoc(c, contact, "K", "運転免許証", "999988887777");
        index.sync();
        assertThat(aws.values()).containsExactlyInAnyOrder("A", "K");
        // 本番の保存（CustomerIdDocumentService.save）は ON CONFLICT DO UPDATE で同じ id のまま画像と sha256 を差し替える
        for (var p : List.of(new Object[]{doc, "B"}, new Object[]{cdoc, "L"})) {
            byte[] b = docImage((String) p[1]);
            jdbc.update("UPDATE customer_id_documents SET image_bytes = ?, byte_size = ?, sha256 = encode(sha256(?), 'hex') WHERE id = ?",
                    b, b.length, b, p[0]);
        }
        index.sync();
        assertThat(aws.values()).as("撮り直した証明書の顔に入れ替わり、古い顔は AWS から消える").containsExactlyInAnyOrder("B", "L");
        assertThat(count("customer_face_index")).isEqualTo(2);
    }

    @Test void testMergedOptedOutAndDeletedCustomersLeaveTheCollection() throws Exception {
        enableAll();
        long keep = customer("合成 残る", "1");
        long merged = customer("合成 統合", "2");
        long optOut = customer("合成 申出", "3");
        long gone = customer("合成 削除", "4");
        long test = customer("合成 試験", "5");
        jdbc.update("UPDATE customers SET is_test = true WHERE id = ?", test);
        for (long id : List.of(keep, merged, optOut, gone, test)) idDoc(id, null, "P" + id, "運転免許証", "000000001111");
        index.sync();
        assertThat(aws).as("テストの方は最初から預けない").hasSize(4);
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", keep, merged);
        jdbc.update("INSERT INTO customer_face_opt_outs(customer_id, opted_out_at) VALUES (?, ?)", optOut, Timestamp.valueOf(clock.now()));
        jdbc.update("DELETE FROM customers WHERE id = ?", gone);
        var r = index.sync();
        assertThat(r.removed()).isEqualTo(3);
        assertThat(aws.values()).containsExactly("P" + keep);
        assertThat(count("customer_face_index")).isEqualTo(1);
    }

    @Test void optOutForgetsAtOnce() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        a.optOut(c, "op1");
        index.forget(c);
        assertThat(aws).isEmpty();
        assertThat(count("customer_face_index")).isZero();
        index.sync();
        assertThat(aws).as("申し出がある間は預け直さない").isEmpty();
    }

    @Test void notSeenForAYearIsNotIndexedAndIsRemoved() throws Exception {
        enableAll();
        long old = customer("合成 昔", "1");
        long recent = customer("合成 今", "2");
        idDoc(old, null, "OLD", "運転免許証", "000000001111");
        idDoc(recent, null, "NEW", "運転免許証", "000000002222");
        jdbc.update("UPDATE customer_id_documents SET created_at = ? WHERE customer_id = ?", Timestamp.valueOf(clock.now().minusYears(2)), old);
        slip(old, clock.now().minusMonths(13));
        index.sync();
        assertThat(aws.values()).containsExactly("NEW");
        clock.plusDays(366);
        assertThat(index.sync().removed()).isEqualTo(1);
        assertThat(aws).isEmpty();
    }

    @Test void engineFailureStopsTheRoundAndLeavesNoRows() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        engineFails = true;
        assertThat(index.sync().engineFailed()).isTrue();
        assertThat(count("customer_face_index")).isZero();
        engineFails = false;
        assertThat(index.sync().added()).isEqualTo(1);
    }

    // ── 探す ──

    @Test void unknownCustomerSessionShowsCandidateCardsWithoutPhoneOrFullAddress() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "1234-5678-9012");
        slip(c, clock.now().minusDays(10));
        slip(c, clock.now().minusDays(3));
        PlateHistoryEntry car = new PlateHistoryEntry();
        car.setPlateNo("1234");
        car.setUseCount(2);
        cars.put(c, List.of(car));
        index.sync();
        UUID s = shoot("face:A");
        var v = svc.view(s, null);
        assertThat(v.status()).isEqualTo("FOUND");
        assertThat(v.candidates()).hasSize(1);
        var card = v.candidates().getFirst();
        assertThat(card.customerId()).isEqualTo(c);
        assertThat(card.name()).isEqualTo("合成 一郎");
        assertThat(card.nameKana()).isEqualTo("ゴウセイ");
        assertThat(card.idType()).isEqualTo("運転免許証");
        assertThat(card.idLast4()).isEqualTo("9012");
        assertThat(card.area()).isEqualTo("神奈川県横浜市中区");
        assertThat(card.visits()).isEqualTo(2);
        assertThat(card.lastVisit()).isEqualTo(clock.now().minusDays(3).toLocalDate().toString());
        assertThat(card.cars()).extracting(PlateHistoryEntry::getPlateNo).containsExactly("1234");
        String json = new ObjectMapper().findAndRegisterModules().writeValueAsString(v);
        assertThat(json).doesNotContain("090-0000-1111").doesNotContain("山下町").doesNotContain("123456789012");
    }

    @Test void onceACustomerIsChosenNothingIsShown() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        UUID s = shoot("face:A");
        assertThat(svc.view(s, c).candidates()).isEmpty();
    }

    @Test void lowSimilarityAndEngineFailureShowNothing() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        similarity = 82; // AWS は返すが画面の下限 85 未満
        assertThat(svc.view(shoot("face:A"), null).status()).isEqualTo("NONE");
        similarity = 97;
        engineFails = true;
        UUID s = shoot("face:A");
        assertThat(svc.view(s, null).status()).isEqualTo("ERROR");
        assertThat(svc.view(s, null).candidates()).isEmpty();
    }

    @Test void searchesAtMostThreeTimesPerSessionAndStopsWhenFound() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        UUID s = UUID.randomUUID();
        for (int i = 0; i < 5; i++) shoot(s, "face:NOBODY");
        assertThat(searches.get()).isEqualTo(CounterFaceSearchService.MAX_ATTEMPTS);
        UUID t = UUID.randomUUID();
        shoot(t, "face:A");
        shoot(t, "face:A");
        assertThat(searches.get()).as("見つかった受付はもう探さない").isEqualTo(CounterFaceSearchService.MAX_ATTEMPTS + 1);
    }

    @Test void driversAreFoundPerContactAndMyNumberIsNeverShown() throws Exception {
        enableAll();
        long co = jdbc.queryForObject("INSERT INTO customers(name, customer_kind) VALUES ('合成商事','CORPORATE') RETURNING id", Long.class);
        long k = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, furigana, created_at, updated_at) "
                + "VALUES (?, '合成 運転', 'ウンテン', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, co);
        idDoc(co, k, "D", "マイナンバーカード", "123456789012");
        index.sync();
        var card = svc.view(shoot("face:D"), null).candidates().getFirst();
        assertThat(card.corporate()).isTrue();
        assertThat(card.contactId()).isEqualTo(k);
        assertThat(card.contactName()).isEqualTo("合成 運転");
        assertThat(card.idLast4()).as("マイナンバーは番号を一字も出さない").isNull();
    }

    @Test void mergedAfterSearchDropsOutOfTheCards() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        long other = customer("合成 統合先", "9");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        UUID s = shoot("face:A");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", other, c);
        assertThat(svc.view(s, null).candidates()).isEmpty();
    }

    // A 審 #1740 の生き残り変異 B3・B4: 顔庫の行がまだ残っている（巡回の前）間に統合・申し出があっても、
    // 探した結果そのもの（counter_face_searches）に入れない。画面側の絞り込みに頼らない。

    String storedSearch(UUID s) {
        return jdbc.queryForObject("SELECT status || ' ' || candidates FROM counter_face_searches WHERE session_id = ?", String.class, s);
    }

    @Test void mergedBeforeTheNextSyncIsNotACandidate() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        long other = customer("合成 統合先", "9");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        assertThat(count("customer_face_index")).isEqualTo(1);
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", other, c);
        UUID s = shoot("face:A");
        assertThat(count("customer_face_index")).as("巡回の前なので行はまだ在る（この試験の前提）").isEqualTo(1);
        assertThat(storedSearch(s)).isEqualTo("NONE []");
        assertThat(svc.view(s, null).candidates()).isEmpty();
    }

    @Test void optedOutBeforeTheIndexIsCleanedIsNeverACandidate() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        // 申し出の行だけが先に入り、forget が AWS の停止で間に合わなかった形
        jdbc.update("INSERT INTO customer_face_opt_outs(customer_id, opted_out_at) VALUES (?, ?)", c, Timestamp.valueOf(clock.now()));
        UUID s = shoot("face:A");
        assertThat(count("customer_face_index")).as("巡回の前なので行はまだ在る（この試験の前提）").isEqualTo(1);
        assertThat(storedSearch(s)).isEqualTo("NONE []");
        assertThat(svc.view(s, null).status()).isEqualTo("NONE");
        assertThat(svc.view(s, null).candidates()).isEmpty();
        assertThat(svc.candidatePhoto(s, c, null, null)).isEmpty();
    }

    @Test void positiveControlTheSameFaceIsACandidateWithoutMergeOrOptOut() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        UUID s = shoot("face:A");
        assertThat(storedSearch(s)).startsWith("FOUND ").contains("\"customerId\":" + c);
    }

    // A 審 #1740 の生き残り変異 B10: AWS を消してから行を消す。AWS が落ちたら行を残し、次の巡回が AWS ごと消す
    // （逆順だと「行は無いのに AWS に顔が残る」＝誰も消さない顔ができる）。

    @Test void whenAwsIsDownForgetKeepsTheRowSoTheNextSyncDeletesTheFace() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        a.optOut(c, "op1");
        engineFails = true;
        index.forget(c);
        assertThat(aws).as("AWS が落ちていて消せなかった").hasSize(1);
        assertThat(count("customer_face_index")).as("だから行を残す（次の巡回の手がかり）").isEqualTo(1);
        engineFails = false;
        index.sync();
        assertThat(aws).as("次の巡回が AWS の顔を消す").isEmpty();
        assertThat(count("customer_face_index")).isZero();
    }

    // ── 候補の顔 ──

    @Test void candidatePhotoIsACroppedFaceAuditedAndOnlyForThisSessionsCandidates() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        long stranger = customer("合成 他人", "5555");
        long doc = idDoc(c, null, "A", "運転免許証", "123456789012");
        idDoc(stranger, null, "S", "運転免許証", "999999999999");
        index.sync();
        UUID s = shoot("face:A");
        CurrentActor op = new CurrentActor(7L, "op1", "合成 店員", "OPERATOR", Set.of());
        byte[] face = svc.candidatePhoto(s, c, null, op).orElseThrow();
        BufferedImage im = ImageIO.read(new ByteArrayInputStream(face));
        assertThat(im.getWidth()).as("原図 400×250 から顔の部分だけ").isLessThan(400);
        assertThat(im.getHeight()).isLessThan(250);
        assertThat(jdbc.queryForObject("SELECT actor_login_code FROM customer_id_document_audit WHERE document_id = ? AND action = 'FACE_VIEW'",
                String.class, doc)).isEqualTo("op1");
        assertThat(svc.candidatePhoto(s, stranger, null, op)).as("この受付の候補でない方の顔は出さない").isEmpty();
        assertThat(svc.candidatePhoto(UUID.randomUUID(), c, null, op)).isEmpty();
    }

    @Test void searchResultsArePurgedAfter24Hours() throws Exception {
        enableAll();
        long c = customer("合成 一郎", "1234");
        idDoc(c, null, "A", "運転免許証", "123456789012");
        index.sync();
        shoot("face:A");
        clock.plusMinutes(60 * 24 + 1);
        svc.purge();
        assertThat(count("counter_face_searches")).isZero();
    }

    static final class MutableClock extends Clock {
        private Instant now;
        MutableClock(LocalDateTime t) { now = t.atZone(ZoneId.of("Asia/Tokyo")).toInstant(); }
        LocalDateTime now() { return LocalDateTime.ofInstant(now, ZoneId.of("Asia/Tokyo")); }
        void plusDays(long d) { now = now.plus(Duration.ofDays(d)); }
        void plusMinutes(long m) { now = now.plus(Duration.ofMinutes(m)); }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Tokyo"); }
        @Override public Clock withZone(ZoneId z) { return this; }
        @Override public Instant instant() { return now; }
    }
}
