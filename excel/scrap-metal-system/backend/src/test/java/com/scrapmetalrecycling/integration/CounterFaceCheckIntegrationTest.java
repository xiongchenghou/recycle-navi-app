package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.face.CounterFaceCheckService;
import com.scrapmetalrecycling.service.face.CounterFaceCheckServiceTestAccess;
import com.scrapmetalrecycling.service.face.FaceMatcher;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 顔照合（V216）を本物の PG15 で。エンジンは偽物: 画像の中身 "face:X" を 1 人の顔 X、
 * "none" を顔なし、"two" を 2 人とみなし、同じ X なら 99・違えば 20。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterFaceCheckIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;

    final AtomicInteger compares = new AtomicInteger();
    boolean engineOn = true;
    boolean engineFails = false;
    Runnable duringCount = () -> {};
    final Map<String, List<Long>> plates = new HashMap<>();
    final MutableClock clock = new MutableClock(LocalDateTime.of(2026, 11, 13, 10, 0));
    CounterFaceCheckService svc;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void clean() {
        jdbc.execute("TRUNCATE customers, customer_faces, customer_face_opt_outs, counter_face_checks CASCADE");
        jdbc.update("UPDATE counter_face_settings SET enabled = false, notice_posted_at = NULL WHERE id = 1");
        FaceMatcher fake = new FaceMatcher() {
            public boolean isConfigured() { return engineOn; }
            public int countFaces(byte[] jpeg) {
                if (engineFails) throw new FaceEngineException("x", null);
                duringCount.run();
                String s = str(jpeg);
                return s.equals("none") ? 0 : s.equals("two") ? 2 : 1;
            }
            public double similarity(byte[] p, byte[] r) {
                if (engineFails) throw new FaceEngineException("x", null);
                compares.incrementAndGet();
                String ps = str(p);
                if (ps.contains("@")) { // "face:X@89.9" = X 本人で似ている度合いが 89.9（閾値の境目を試す）
                    String[] x = ps.split("@");
                    return x[0].equals(str(r)) ? Double.parseDouble(x[1]) : 20;
                }
                return ps.equals(str(r)) ? 99 : 20;
            }
        };
        svc = CounterFaceCheckServiceTestAccess.create(jdbc, fake, p -> plates.getOrDefault(p, List.of()), clock);
    }

    static String str(byte[] b) { return new String(b, StandardCharsets.UTF_8); }
    static byte[] img(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    long customer(String name, String plate) {
        return jdbc.queryForObject("INSERT INTO customers(name, plate_no, customer_kind) VALUES (?,?,'INDIVIDUAL') RETURNING id",
                Long.class, name, plate);
    }

    void enable() { svc.updateSettings(true, true, "qaadmin"); }

    void storeFace(long id, String who) {
        jdbc.update("INSERT INTO customer_faces(customer_id, photo_jpeg, captured_at, last_seen_at) VALUES (?,?,?,?)",
                id, img(who), clock.now(), clock.now());
    }

    // ── 開関 ──

    @Test void cannotEnableWithoutTheNoticeAndTheDatabaseAgrees() {
        assertThatThrownBy(() -> svc.updateSettings(true, false, "qaadmin")).isInstanceOf(IllegalArgumentException.class);
        assertThat(svc.settings().enabled()).isFalse();
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_face_settings SET enabled = true, notice_posted_at = NULL WHERE id = 1"))
                .isInstanceOf(DataIntegrityViolationException.class);
        enable();
        assertThat(svc.settings().enabled()).isTrue();
        assertThat(svc.settings().noticePostedAt()).isEqualTo(clock.now());
        assertThat(svc.settings().updatedBy()).isEqualTo("qaadmin");
    }

    @Test void offMeansNothingIsCapturedOrWritten() {
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        assertThat(svc.active()).isFalse();
        assertThat(svc.probe(UUID.randomUUID(), a, "1234", false, img("face:A"))).isEmpty();
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("face:A"))).isFalse();
        assertThat(count("counter_face_checks")).isZero();
        enable();
        engineOn = false;
        assertThat(svc.active()).isFalse();
        assertThat(svc.view(UUID.randomUUID(), a, "1234", false).enabled()).isFalse();
    }

    // ── 照合 ──

    @Test void samePersonMatchesAndRefreshesLastSeen() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        clock.plusDays(3);
        UUID s = UUID.randomUUID();
        var r = svc.probe(s, a, "1234", false, img("face:A")).orElseThrow();
        assertThat(r.result()).isEqualTo("MATCH");
        assertThat(r.similarity()).isEqualTo(99.0);
        assertThat(jdbc.queryForObject("SELECT last_seen_at FROM customer_faces WHERE customer_id=?", LocalDateTime.class, a))
                .isEqualTo(clock.now());
        var v = svc.view(s, a, "1234", false);
        assertThat(v.result()).isEqualTo("MATCH");
        assertThat(v.customerName()).isEqualTo("合成 一郎");
        assertThat(v.probePhoto()).isTrue();
    }

    @Test void wrongPersonIsFlaggedAndTheLookalikeOnTheSamePlateIsSuggestedNotSwitched() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        long c = customer("合成 花子", "1234");
        storeFace(a, "face:A");
        storeFace(b, "face:B");
        storeFace(c, "face:C");
        plates.put("1234", List.of(a, b, c));
        UUID s = UUID.randomUUID();
        var r = svc.probe(s, a, "1234", false, img("face:B")).orElseThrow();
        assertThat(r.result()).isEqualTo("MISMATCH");
        assertThat(r.suggestedCustomerId()).isEqualTo(b);
        var v = svc.view(s, a, "1234", false);
        assertThat(v.customerId()).as("選んだ方は替えない").isEqualTo(a);
        assertThat(v.suggestedName()).isEqualTo("合成 健");
        assertThat(svc.photo(s, "suggested")).map(CounterFaceCheckIntegrationTest::str).contains("face:B");
        assertThat(svc.photo(s, "selected")).map(CounterFaceCheckIntegrationTest::str).contains("face:A");
        assertThat(svc.photo(s, "probe")).map(CounterFaceCheckIntegrationTest::str).contains("face:B");
    }

    @Test void whenTheOperatorPicksTheRightPersonItRechecksOnceFromTheHeldPhoto() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        storeFace(a, "face:A");
        storeFace(b, "face:B");
        UUID s = UUID.randomUUID();
        svc.probe(s, a, "1234", false, img("face:B"));
        int before = compares.get();
        assertThat(svc.view(s, b, "1234", false).result()).isEqualTo("MATCH");
        assertThat(svc.view(s, b, "1234", false).result()).isEqualTo("MATCH");
        assertThat(compares.get() - before).as("1.5 秒ごとの読み取りで毎回お金を使わない").isEqualTo(1);
    }

    @Test void photoTakenBeforeTheCustomerIsPickedIsComparedWhenPicked() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        UUID s = UUID.randomUUID();
        assertThat(svc.probe(s, null, "1234", false, img("face:A")).orElseThrow().reason()).isEqualTo("NO_CUSTOMER");
        assertThat(svc.view(s, a, "1234", false).result()).isEqualTo("MATCH");
    }

    @Test void heldPhotoExpiresAfterTenMinutesAndAStaleResultIsNotShownForAnotherPerson() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        storeFace(a, "face:A");
        UUID s = UUID.randomUUID();
        svc.probe(s, a, "1234", false, img("face:A"));
        clock.plusMinutes(11);
        assertThat(svc.photo(s, "probe")).isEmpty();
        var v = svc.view(s, b, "1234", false);
        assertThat(v.result()).isEqualTo("UNCHECKED");
        assertThat(v.reason()).isEqualTo("STALE");
    }

    @Test void uncheckableCasesSayWhyAndKeepNoPhoto() {
        enable();
        long a = customer("合成 一郎", "1234");
        UUID s1 = UUID.randomUUID(), s2 = UUID.randomUUID(), s3 = UUID.randomUUID(), s4 = UUID.randomUUID();
        assertThat(svc.probe(s1, a, "1234", false, img("face:A")).orElseThrow().reason()).isEqualTo("NO_REFERENCE");
        assertThat(svc.probe(s2, a, "1234", false, img("none")).orElseThrow().reason()).isEqualTo("NO_FACE");
        assertThat(svc.probe(s3, a, "1234", false, img("two")).orElseThrow().reason()).isEqualTo("TWO_PEOPLE");
        assertThat(svc.photo(s2, "probe")).isEmpty();
        assertThat(svc.photo(s3, "probe")).isEmpty();
        engineFails = true;
        assertThat(svc.probe(s4, a, "1234", false, img("face:A")).orElseThrow().reason()).isEqualTo("ENGINE_ERROR");
    }

    /** 個人は 証明書の頁・確認の頁 の 2 回撮る（11-18）。後の 1 枚が顔なし・2 人・故障でも、先に出た結果と預かった写真は消さない */
    @Test void aLaterBadShotDoesNotEraseAnEarlierResultOrHeldPhoto() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        UUID s = UUID.randomUUID();
        assertThat(svc.probe(s, a, "1234", false, img("face:A")).orElseThrow().result()).isEqualTo("MATCH");
        assertThat(svc.probe(s, a, "1234", false, img("none")).orElseThrow().result()).isEqualTo("MATCH");
        assertThat(svc.probe(s, a, "1234", false, img("two")).orElseThrow().result()).isEqualTo("MATCH");
        engineFails = true;
        assertThat(svc.probe(s, a, "1234", false, img("face:A")).orElseThrow().result()).isEqualTo("MATCH");
        engineFails = false;
        assertThat(svc.row(s).orElseThrow().result()).isEqualTo("MATCH");
        assertThat(svc.photo(s, "probe")).isPresent();

        UUID t = UUID.randomUUID(); // 客をまだ選んでいない受付：預かった写真が残る
        assertThat(svc.probe(t, null, null, false, img("face:A")).orElseThrow().reason()).isEqualTo("NO_CUSTOMER");
        assertThat(svc.probe(t, null, null, false, img("none")).orElseThrow().reason()).isEqualTo("NO_CUSTOMER");
        assertThat(svc.view(t, a, "1234", false).result()).isEqualTo("MATCH");
    }

    @Test void tooLargeIsRejected() {
        enable();
        assertThatThrownBy(() -> svc.probe(UUID.randomUUID(), null, null, false, new byte[CounterFaceCheckService.MAX_BYTES + 1]))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ── 署名時の顔 ──

    @Test void firstSignatureStoresTheFace() {
        enable();
        long a = customer("合成 一郎", "1234");
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("face:A"))).isTrue();
        assertThat(svc.status(a).hasFace()).isTrue();
    }

    @Test void anExistingFaceIsOnlyReplacedAfterAMatchSoAStrangerCannotOverwriteIt() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        UUID wrong = UUID.randomUUID();
        svc.probe(wrong, a, "1234", false, img("face:B"));
        assertThat(svc.reference(wrong, a, false, img("face:B"))).isFalse();
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("face:B"))).as("照合が無い受付でも上書きしない").isFalse();
        assertThat(str(jdbc.queryForObject("SELECT photo_jpeg FROM customer_faces WHERE customer_id=?", byte[].class, a))).isEqualTo("face:A");
        UUID ok = UUID.randomUUID();
        svc.probe(ok, a, "1234", false, img("face:A"));
        assertThat(svc.reference(ok, a, false, img("face:A"))).isTrue();
    }

    @Test void testSessionsAndBadShotsNeverStoreAFace() {
        enable();
        long a = customer("合成 一郎", "1234");
        assertThat(svc.reference(UUID.randomUUID(), a, true, img("face:A"))).isFalse();
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("two"))).isFalse();
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("none"))).isFalse();
        assertThat(svc.reference(UUID.randomUUID(), null, false, img("face:A"))).isFalse();
        assertThat(count("customer_faces")).isZero();
    }

    // ── 申し出 ──

    @Test void optOutDeletesTheFaceStopsCheckingAndKeepsItOutOfSuggestions() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        storeFace(a, "face:A");
        storeFace(b, "face:B");
        plates.put("1234", List.of(a, b));
        UUID s = UUID.randomUUID();
        svc.probe(s, a, "1234", false, img("face:B"));
        svc.optOut(b, "qaop");
        assertThat(svc.status(b).hasFace()).isFalse();
        assertThat(svc.status(b).optedOut()).isTrue();
        assertThat(svc.row(s)).as("推薦に出ていた行も消える").isEmpty();
        UUID s2 = UUID.randomUUID();
        assertThat(svc.probe(s2, a, "1234", false, img("face:B")).orElseThrow().suggestedCustomerId()).isNull();
        assertThat(svc.probe(UUID.randomUUID(), b, "1234", false, img("face:B")).orElseThrow().reason()).isEqualTo("OPTED_OUT");
        assertThat(svc.reference(UUID.randomUUID(), b, false, img("face:B"))).isFalse();
        svc.optIn(b);
        assertThat(svc.reference(UUID.randomUUID(), b, false, img("face:B"))).isTrue();
    }

    // ── Codex 審 #1713 の 3 点（11-19） ──

    /** P1: 先に署名・印刷の前に PC が人を決める流れ（先签后认）。署名の 1 枚を捨てず、人が決まった時点で基準の顔にする */
    @Test void signatureTakenBeforeTheCustomerIsPickedIsStoredOnceTheyArePicked() {
        enable();
        long a = customer("合成 一郎", "1234");
        UUID s = UUID.randomUUID();
        assertThat(svc.reference(s, null, false, img("face:A"))).as("まだ人が決まっていない").isFalse();
        assertThat(count("customer_faces")).isZero();
        svc.view(s, a, "1234", false);
        assertThat(svc.status(a).hasFace()).as("PC が決めたら保存").isTrue();
        assertThat(str(jdbc.queryForObject("SELECT photo_jpeg FROM customer_faces WHERE customer_id=?", byte[].class, a))).isEqualTo("face:A");
        assertThat(jdbc.queryForObject("SELECT source_session_id FROM customer_faces WHERE customer_id=?", UUID.class, a)).isEqualTo(s);
    }

    @Test void aHeldSignatureFollowsTheSameRulesAsAnyOther() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        storeFace(b, "face:B");
        UUID test = UUID.randomUUID();
        svc.reference(test, null, true, img("face:A"));
        svc.view(test, a, "1234", true);
        assertThat(svc.status(a).hasFace()).as("テストの受付は保存しない").isFalse();

        UUID bad = UUID.randomUUID();
        compares.set(0);
        svc.reference(bad, null, false, img("two"));
        svc.view(bad, a, "1234", false);
        assertThat(svc.status(a).hasFace()).as("2 人写り").isFalse();

        UUID stranger = UUID.randomUUID();
        svc.reference(stranger, null, false, img("face:A"));
        svc.view(stranger, b, "1234", false);
        assertThat(str(jdbc.queryForObject("SELECT photo_jpeg FROM customer_faces WHERE customer_id=?", byte[].class, b)))
                .as("顔のある方は一致しない限り上書きしない").isEqualTo("face:B");

        UUID late = UUID.randomUUID();
        svc.reference(late, null, false, img("face:A"));
        clock.plusMinutes(11);
        svc.view(late, a, "1234", false);
        assertThat(svc.status(a).hasFace()).as("10 分を過ぎた 1 枚は使わない").isFalse();

        svc.optOut(a, "qaop");
        UUID out = UUID.randomUUID();
        svc.reference(out, null, false, img("face:A"));
        svc.view(out, a, "1234", false);
        assertThat(svc.status(a).hasFace()).as("停止の申し出").isFalse();
    }

    /** P2: 顔を数えている（AWS を待っている）間に停止の申し出が入ったら、戻ってきても保存しない */
    @Test void anOptOutWhileTheEngineIsCountingStillWins() {
        enable();
        long a = customer("合成 一郎", "1234");
        duringCount = () -> svc.optOut(a, "qaop");
        assertThat(svc.reference(UUID.randomUUID(), a, false, img("face:A"))).isFalse();
        assertThat(svc.status(a).hasFace()).isFalse();
        assertThat(svc.status(a).optedOut()).isTrue();
    }

    /** P2: 停止の申し出と顔の保存は同じお客様の鍵で順番にする（片方が鍵を持っている間、もう片方は待つ） */
    @Test void savingTheFaceWaitsForAnOptOutInProgressAndThenDoesNotSave() throws Exception {
        enable();
        long a = customer("合成 一郎", "1234");
        try (var c = jdbc.getDataSource().getConnection()) {
            c.setAutoCommit(false);
            try (var st = c.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended('customer_face:' || ?, 0))")) {
                st.setLong(1, a);
                st.execute();
            }
            var saving = java.util.concurrent.CompletableFuture.supplyAsync(
                    () -> svc.reference(UUID.randomUUID(), a, false, img("face:A")));
            Thread.sleep(400);
            assertThat(saving).as("申し出の途中は待つ").isNotDone();
            try (var st = c.prepareStatement("INSERT INTO customer_face_opt_outs (customer_id, opted_out_at, opted_out_by) VALUES (?, now(), 'qaop')")) {
                st.setLong(1, a);
                st.execute();
            }
            c.commit();
            assertThat(saving.get(5, java.util.concurrent.TimeUnit.SECONDS)).isFalse();
        }
        assertThat(svc.status(a).hasFace()).isFalse();
    }

    @Test void anOptOutWaitsForASaveInProgressAndThenDeletesIt() throws Exception {
        enable();
        long a = customer("合成 一郎", "1234");
        try (var c = jdbc.getDataSource().getConnection()) {
            c.setAutoCommit(false);
            try (var st = c.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended('customer_face:' || ?, 0))")) {
                st.setLong(1, a);
                st.execute();
            }
            try (var st = c.prepareStatement("INSERT INTO customer_faces(customer_id, photo_jpeg, captured_at, last_seen_at) VALUES (?, ?, now(), now())")) {
                st.setLong(1, a);
                st.setBytes(2, img("face:A"));
                st.execute();
            }
            var opting = java.util.concurrent.CompletableFuture.supplyAsync(() -> svc.optOut(a, "qaop"));
            Thread.sleep(400);
            assertThat(opting).as("保存の途中は待つ").isNotDone();
            c.commit();
            assertThat(opting.get(5, java.util.concurrent.TimeUnit.SECONDS).hasFace()).isFalse();
        }
        assertThat(count("customer_faces")).isZero();
    }

    /** P3: メモリの写真は 10 分で消す（毎時の掃除を待たない） */
    @Test void heldPhotosLeaveMemoryWithinTenMinutesNotAtTheHourlyPurge() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        UUID s = UUID.randomUUID();
        svc.probe(s, a, "1234", false, img("face:A"));
        svc.reference(UUID.randomUUID(), null, false, img("face:A"));
        clock.plusMinutes(9);
        svc.dropExpiredPhotos();
        assertThat(svc.heldPhotoCount()).as("9 分ではまだ持つ").isEqualTo(2);
        clock.plusMinutes(2);
        svc.dropExpiredPhotos();
        assertThat(svc.heldPhotoCount()).as("11 分で消える").isZero();
        clock.plusMinutes(-11);
        assertThat(svc.photo(s, "probe")).as("時計を戻しても戻らない＝本当にメモリから消えた").isEmpty();
    }

    @Test void theMemorySweepRunsEveryThirtySeconds() throws Exception {
        var m = CounterFaceCheckService.class.getMethod("dropExpiredPhotos");
        var sch = m.getAnnotation(org.springframework.scheduling.annotation.Scheduled.class);
        assertThat(sch).isNotNull();
        assertThat(sch.fixedDelay()).isEqualTo(30_000L);
    }

    @Test void deletingTheCustomerDeletesTheFace() {
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        jdbc.update("DELETE FROM customers WHERE id=?", a);
        assertThat(count("customer_faces")).isZero();
    }

    // ── 保存期間 ──

    @Test void purgeDropsFacesUnseenForAYearAndResultsAfterADay() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "5678");
        storeFace(a, "face:A");
        clock.plusDays(200);
        storeFace(b, "face:B");
        UUID s = UUID.randomUUID();
        svc.probe(s, b, "5678", false, img("face:B"));
        clock.plusDays(170);
        svc.purge();
        assertThat(svc.status(a).hasFace()).as("最後に見えてから 370 日").isFalse();
        assertThat(svc.status(b).hasFace()).as("170 日").isTrue();
        assertThat(svc.row(s)).isEmpty();
    }

    // ── 境目（A 審 #1713 の生き残り変異: MATCH_AT を 60 に・SUGGEST_AT を下げる・24 時間を 48 時間に・testMode の門を外す、どれも緑だった） ──

    @Test void matchStartsExactlyAtNinety() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        assertThat(svc.probe(UUID.randomUUID(), a, "1234", false, img("face:A@90")).orElseThrow().result()).isEqualTo("MATCH");
        assertThat(svc.probe(UUID.randomUUID(), a, "1234", false, img("face:A@89.9")).orElseThrow().result()).isEqualTo("MISMATCH");
    }

    @Test void lookalikeIsSuggestedOnlyFromNinety() {
        enable();
        long a = customer("合成 一郎", "1234");
        long b = customer("合成 健", "1234");
        storeFace(a, "face:A");
        storeFace(b, "face:B");
        plates.put("1234", List.of(a, b));
        var at = svc.probe(UUID.randomUUID(), a, "1234", false, img("face:B@90")).orElseThrow();
        assertThat(at.suggestedCustomerId()).isEqualTo(b);
        var below = svc.probe(UUID.randomUUID(), a, "1234", false, img("face:B@89.9")).orElseThrow();
        assertThat(below.result()).isEqualTo("MISMATCH");
        assertThat(below.suggestedCustomerId()).as("90 未満は勧めない").isNull();
    }

    @Test void checkResultsLiveTwentyFourHoursNotLonger() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        UUID s = UUID.randomUUID();
        svc.probe(s, a, "1234", false, img("face:A"));
        clock.plusHours(23);
        svc.purge();
        assertThat(svc.row(s)).as("23 時間").isPresent();
        clock.plusHours(2);
        svc.purge();
        assertThat(svc.row(s)).as("25 時間").isEmpty();
    }

    @Test void testSessionsDoNotRefreshLastSeen() {
        enable();
        long a = customer("合成 一郎", "1234");
        storeFace(a, "face:A");
        LocalDateTime stored = clock.now();
        clock.plusDays(3);
        assertThat(svc.probe(UUID.randomUUID(), a, "1234", true, img("face:A")).orElseThrow().result()).isEqualTo("MATCH");
        assertThat(jdbc.queryForObject("SELECT last_seen_at FROM customer_faces WHERE customer_id=?", LocalDateTime.class, a))
                .as("テストの受付で 1 年の数え直しをしない").isEqualTo(stored);
    }

    int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }

    static final class MutableClock extends Clock {
        private Instant now;
        MutableClock(LocalDateTime t) { now = t.atZone(ZoneId.of("Asia/Tokyo")).toInstant(); }
        LocalDateTime now() { return LocalDateTime.ofInstant(now, ZoneId.of("Asia/Tokyo")); }
        void plusDays(long d) { now = now.plus(Duration.ofDays(d)); }
        void plusMinutes(long m) { now = now.plus(Duration.ofMinutes(m)); }
        void plusHours(long h) { now = now.plus(Duration.ofHours(h)); }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Tokyo"); }
        @Override public Clock withZone(ZoneId z) { return this; }
        @Override public Instant instant() { return now; }
    }
}
