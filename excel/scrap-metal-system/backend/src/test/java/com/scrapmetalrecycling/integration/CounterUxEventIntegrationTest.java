package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.mapper.CounterUxEventRepository;
import com.scrapmetalrecycling.service.CounterUxEventService;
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

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * OCR 使用統計（V159）の集計 SQL を実 DB で。頁の停留（中位数・P90）・流失・控件・日／週の推移・テストの除外・再送の重複。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: OCR 使用統計の集計（実 DB）")
class CounterUxEventIntegrationTest {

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

    @Autowired CounterUxEventRepository repo;
    @Autowired CounterUxEventService service;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDateTime D1 = LocalDateTime.of(2026, 10, 19, 10, 0);   // 月曜
    private static final LocalDateTime D2 = LocalDateTime.of(2026, 10, 20, 10, 0);
    private final UUID device = UUID.randomUUID();
    private final List<CounterUxEventRepository.Row> rows = new ArrayList<>();
    private static int slipSeq;   // 伝票番号は表全体で一意。試験ごとに作り直される欄に置くと 2 本目がぶつかる

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM counter_ux_events");
        rows.clear();
    }

    private void add(UUID session, String type, String page, String control, Integer dwell, LocalDateTime at, String ver) {
        rows.add(new CounterUxEventRepository.Row(UUID.randomUUID(), device, session, type, page, control, dwell, ver,
                0L, at, at, null, null));
    }

    /** 完了した受付: p09 に dwell 秒いて p16 → p18 */
    private UUID completed(LocalDateTime at, int p09Secs, String ver) {
        UUID s = UUID.randomUUID();
        add(s, "PAGE_ENTER", "p09", null, null, at, ver);
        add(s, "FIELD_EDIT", "p09", "phone", null, at.plusSeconds(2), ver);
        add(s, "TAP", "p09", "go", null, at.plusSeconds(p09Secs), ver);
        add(s, "PAGE_LEAVE", "p09", null, p09Secs * 1000, at.plusSeconds(p09Secs), ver);
        add(s, "PAGE_ENTER", "p16", null, null, at.plusSeconds(p09Secs), ver);
        add(s, "PAGE_LEAVE", "p16", null, 10_000, at.plusSeconds(p09Secs + 10), ver);
        add(s, "PAGE_ENTER", "p18", null, null, at.plusSeconds(p09Secs + 10), ver);
        return s;
    }

    @Test
    @DisplayName("頁ごとの停留の中位数と P90・流失（超時／取消）・控件の回数")
    void pageAndControlStats() {
        completed(D1, 10, "v1");
        completed(D1.plusMinutes(5), 20, "v1");
        completed(D1.plusMinutes(10), 30, "v1");
        UUID stuck = UUID.randomUUID();
        add(stuck, "PAGE_ENTER", "p09", null, null, D1.plusMinutes(20), "v1");
        add(stuck, "VALIDATION_BLOCK", "p09", "phone", null, D1.plusMinutes(20).plusSeconds(5), "v1");
        add(stuck, "TIMEOUT", "p09", null, null, D1.plusMinutes(23), "v1");
        repo.insertAll(rows);

        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        CounterUxEventRepository.PageStat p09 = out.pages().stream().filter(p -> p.page().equals("p09")).findFirst().orElseThrow();
        assertThat(p09.enters()).isEqualTo(4);
        assertThat(p09.sessions()).isEqualTo(4);
        assertThat(p09.medianMs()).isEqualTo(20_000L);
        assertThat(p09.p90Ms()).isEqualTo(28_000L);   // percentile_cont: 20 + 0.8×10
        assertThat(p09.dwellSamples()).isEqualTo(3);
        assertThat(p09.timeouts()).isEqualTo(1);
        assertThat(p09.cancels()).isZero();

        CounterUxEventRepository.ControlStat phone = out.controls().stream()
                .filter(c -> c.page().equals("p09") && c.control().equals("phone")).findFirst().orElseThrow();
        assertThat(phone.edits()).isEqualTo(3);
        assertThat(phone.blocks()).isEqualTo(1);
        CounterUxEventRepository.ControlStat go = out.controls().stream()
                .filter(c -> c.control().equals("go")).findFirst().orElseThrow();
        assertThat(go.taps()).isEqualTo(3);

        assertThat(out.daily()).singleElement().satisfies(d -> {
            assertThat(d.sessions()).isEqualTo(4);
            assertThat(d.completed()).isEqualTo(3);
            assertThat(d.dropped()).isEqualTo(1);
            assertThat(d.medianTotalMs()).isEqualTo(30_000L);   // 20s + 10s
        });
        // 期間全体の 1 行（看板の要約。日ごとの中位数を平均しない）
        assertThat(out.total()).isNotNull();
        assertThat(out.total().sessions()).isEqualTo(4);
        assertThat(out.total().completed()).isEqualTo(3);
        assertThat(out.total().medianTotalMs()).isEqualTo(30_000L);
    }

    @Test
    @DisplayName("10-22 以前の平板: 受付 ID なしの p18 は同じ端末の直前 10 分以内の受付の完了として数える")
    void orphanDoneAttributedToPrecedingSession() {
        UUID s = UUID.randomUUID();
        add(s, "PAGE_ENTER", "p16", null, null, D1, "v1");
        add(s, "PAGE_LEAVE", "p16", null, 15_000, D1.plusSeconds(15), "v1");
        add(null, "PAGE_ENTER", "p18", null, null, D1.plusSeconds(15), "v1");
        // 10 分を超えて離れた ID なしの p18 は、どの受付の完了にもしない
        UUID late = UUID.randomUUID();
        add(late, "PAGE_ENTER", "p16", null, null, D1.plusMinutes(30), "v1");
        add(null, "PAGE_ENTER", "p18", null, null, D1.plusMinutes(45), "v1");
        repo.insertAll(rows);
        // 別の端末の ID なしの p18 も数えない
        rows.clear();
        UUID other = UUID.randomUUID();
        UUID s2 = UUID.randomUUID();
        rows.add(new CounterUxEventRepository.Row(UUID.randomUUID(), other, s2, "PAGE_ENTER", "p16", null, null, "v1",
                0L, D1.plusHours(1), D1.plusHours(1), null, null));
        add(null, "PAGE_ENTER", "p18", null, null, D1.plusHours(1).plusSeconds(5), "v1");
        repo.insertAll(rows);

        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        assertThat(out.total().sessions()).isEqualTo(3);
        assertThat(out.total().completed()).isEqualTo(1);
        assertThat(out.total().medianTotalMs()).isEqualTo(15_000L);
    }

    @Test
    @DisplayName("期間全体の中位数は日をまたいで取る（日ごとの中位数の平均ではない）・記録が無ければ 0 件")
    void totalAcrossDays() {
        completed(D1, 10, "v1");          // 計 20s
        completed(D2, 30, "v1");          // 計 40s
        completed(D2.plusMinutes(5), 50, "v1");   // 計 60s
        repo.insertAll(rows);
        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D2.toLocalDate(), false);
        assertThat(out.total().sessions()).isEqualTo(3);
        assertThat(out.total().medianTotalMs()).isEqualTo(40_000L);   // 日ごとの平均なら (20+50)/2=35s
        assertThat(out.total().bucket()).isNull();

        CounterUxEventService.StatsOut none = service.stats(D1.minusDays(10).toLocalDate(), D1.minusDays(9).toLocalDate(), false);
        assertThat(none.total().sessions()).isZero();
        assertThat(none.total().medianTotalMs()).isNull();
    }

    @Test
    @DisplayName("テストの回の受付は既定で外す・含める指定で数える（待機など受付の無い事象は常に数える）")
    void excludesTestSessions() {
        UUID live = completed(D1, 10, "v1");
        UUID test = completed(D1.plusMinutes(1), 10, "v1");
        add(null, "PAGE_ENTER", "idle", null, null, D1.plusMinutes(2), "v1");
        repo.insertAll(rows);
        insertSession(live, false);
        insertSession(test, true);

        assertThat(service.stats(D1.toLocalDate(), D1.toLocalDate(), false).daily().get(0).sessions()).isEqualTo(1);
        assertThat(service.stats(D1.toLocalDate(), D1.toLocalDate(), true).daily().get(0).sessions()).isEqualTo(2);
        assertThat(service.stats(D1.toLocalDate(), D1.toLocalDate(), false).pages())
                .anySatisfy(p -> assertThat(p.page()).isEqualTo("idle"));
    }

    @Test
    @DisplayName("日は両端を含み、週は月曜で束ねる・版は初めて見えた時刻つき")
    void trendAndVersions() {
        completed(D1, 10, "v1");
        completed(D2, 10, "v2");
        completed(D2.plusDays(1), 10, "v2");   // 期間の外
        repo.insertAll(rows);

        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D2.toLocalDate(), false);
        assertThat(out.daily()).extracting(CounterUxEventRepository.TrendPoint::bucket)
                .containsExactly(D1.toLocalDate(), D2.toLocalDate());
        assertThat(out.weekly()).singleElement().satisfies(w -> {
            assertThat(w.bucket()).isEqualTo(LocalDate.of(2026, 10, 19));
            assertThat(w.sessions()).isEqualTo(2);
        });
        assertThat(service.versions()).extracting(CounterUxEventRepository.VersionSeen::appVersion)
                .containsExactly("v2", "v1");
    }

    @Test
    @DisplayName("V173: 声（VOICE）の行が入り、頁・控件の集計には混ざらない。知らない種類は DB の CHECK が拒む")
    void voiceRowsStayOutOfPageStats() {
        UUID s = completed(D1, 10, "v1");
        add(s, "VOICE", "p09", "p09.ja.start", 120, D1.plusSeconds(1), "v1");
        add(s, "VOICE", "p09", "p09.ja.cut", 99_000, D1.plusSeconds(5), "v1");
        repo.insertAll(rows);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_ux_events WHERE event_type = 'VOICE'", Integer.class))
                .isEqualTo(2);
        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        CounterUxEventRepository.PageStat p09 = out.pages().stream().filter(p -> p.page().equals("p09")).findFirst().orElseThrow();
        assertThat(p09.medianMs()).isEqualTo(10_000L);   // 声の 99 秒が停留に混ざらない
        assertThat(out.controls()).noneMatch(c -> c.control().contains(".ja."));
        // event_type を見る CHECK は 1 本だけ（古い CHECK を落とし損ねていない）
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'counter_ux_events'::regclass"
                + " AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%event_type%'", Integer.class)).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO counter_ux_events (event_uid, device_id, event_type, page, app_version, client_ts, occurred_at, received_at)"
                        + " VALUES (gen_random_uuid(), gen_random_uuid(), 'NAME_TYPED', 'p09', 'v1', 0, now(), now())"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("V220: 接口の待ち（API）が server_ms・http_status つきで入り、看板の頁・控件・推移には 1 つも混ざらない")
    void apiRowsStayOutOfDashboard() {
        UUID s = completed(D1, 10, "v1");
        repo.insertAll(rows);
        rows.clear();
        CounterUxEventService.StatsOut before = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        // 同じ日の同じ受付の接口・接口しか無い受付（推移の受付数を 1 つ増やしてはいけない）・頁の停留より長い待ち
        rows.add(new CounterUxEventRepository.Row(UUID.randomUUID(), device, s, "API", "p09", "api:confirm", 840, "v1",
                0L, D1.plusSeconds(3), D1.plusSeconds(3), 120, 200));
        rows.add(new CounterUxEventRepository.Row(UUID.randomUUID(), device, UUID.randomUUID(), "API", "p03", "api:enter",
                99_000, "v1", 0L, D1.minusMinutes(5), D1.minusMinutes(5), null, 0));
        repo.insertAll(rows);
        assertThat(jdbc.queryForList("SELECT control, dwell_ms, server_ms, http_status FROM counter_ux_events"
                + " WHERE event_type = 'API' ORDER BY dwell_ms")).extracting(m -> List.of(
                        String.valueOf(m.get("control")), String.valueOf(m.get("dwell_ms")),
                        String.valueOf(m.get("server_ms")), String.valueOf(m.get("http_status"))))
                .containsExactly(List.of("api:confirm", "840", "120", "200"), List.of("api:enter", "99000", "null", "0"));
        CounterUxEventService.StatsOut after = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        assertThat(after).isEqualTo(before);
        assertThat(after.total().sessions()).isEqualTo(1);
        // 受け口（Service）を通しても同じ列へ入る
        assertThat(service.append(device, "v1", List.of(new CounterUxEventService.EventIn(UUID.randomUUID(), null, "API",
                "p10", "api:postal.code", 75, System.currentTimeMillis(), 9, 200))).accepted()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT server_ms FROM counter_ux_events WHERE control = 'api:postal.code'",
                Integer.class)).isEqualTo(9);
        // CHECK は event_type を見るもの 1 本（古いものを落とし損ねていない）・範囲外の server_ms は DB も拒む
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'counter_ux_events'::regclass"
                + " AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%event_type%'", Integer.class)).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO counter_ux_events (event_uid, device_id, event_type, page, app_version, client_ts, occurred_at,"
                        + " received_at, server_ms) VALUES (gen_random_uuid(), gen_random_uuid(), 'API', 'p09', 'v1', 0, now(),"
                        + " now(), 600001)"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("同じ event_uid の再送は 1 行だけ")
    void duplicateResendIgnored() {
        add(null, "TAP", "p03", "no_id", null, D1, "v1");
        repo.insertAll(rows);
        assertThat(repo.insertAll(rows)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_ux_events", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 表の列は機械の語だけ（氏名・住所・電話・証明書の列を持たない）")
    void noPersonalColumns() {
        List<String> cols = jdbc.queryForList(
                "SELECT column_name FROM information_schema.columns WHERE table_name = 'counter_ux_events' ORDER BY column_name",
                String.class);
        assertThat(cols).containsExactlyInAnyOrder("id", "event_uid", "device_id", "session_id", "event_type", "page",
                "control", "dwell_ms", "app_version", "client_ts", "occurred_at", "received_at",
                // V220: 接口の待ちの数字 2 つ（ms と状態）。請求の中身・番号の列は無い
                "server_ms", "http_status");
        // 時刻は応用側が JST で書く（RDS は UTC）
        Integer defaults = jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'counter_ux_events'
                  AND column_name IN ('occurred_at', 'received_at') AND column_default IS NOT NULL
                """, Integer.class);
        assertThat(defaults).isZero();
    }

    @Test
    @DisplayName("④b-2: 口コミのお願いを日ごとに数える（大きい画面・角の小さい QR・押した・閉じた）。無関係の釦と期間外は数えない")
    void reviewAskDaily() {
        UUID a = UUID.randomUUID();
        add(a, "TAP", "p16", "review-full-shown", null, D1, "v1");
        add(a, "TAP", "p16", "go", null, D1.plusSeconds(5), "v1");
        add(null, "TAP", "p18", "review-small-shown", null, D1.plusMinutes(3), "v1");
        add(null, "TAP", "p18", "review-small", null, D1.plusMinutes(3).plusSeconds(2), "v1");
        add(null, "TAP", "p18", "review-big-close", null, D1.plusMinutes(3).plusSeconds(9), "v1");
        add(null, "TAP", "p18", "review-small-shown", null, D1.plusMinutes(9), "v1");
        add(UUID.randomUUID(), "TAP", "p16", "review-full-shown", null, D2, "v1");
        add(UUID.randomUUID(), "TAP", "p16", "review-full-shown", null, D1.minusDays(5), "v1");
        repo.insertAll(rows);

        List<CounterUxEventRepository.ReviewDay> got = service.stats(D1.toLocalDate(), D2.toLocalDate(), false).reviewDaily();
        assertThat(got).containsExactly(
                new CounterUxEventRepository.ReviewDay(D1.toLocalDate(), 1, 2, 1, 1),
                new CounterUxEventRepository.ReviewDay(D2.toLocalDate(), 1, 0, 0, 0));
    }

    @Test
    @DisplayName("D1: 完了しなかった受付を来源×頁で数える（PC の 2 つの釦を分け、旧い無理由は UNKNOWN・完了扱いの EXPIRED とテスト回は数えない）")
    void restartSourcesBySourceAndStep() {
        LocalDateTime at = D1.withHour(11);
        endedSession("CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, false, at);
        endedSession("CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, false, at);
        endedSession("CANCELLED", "IDENTITY", "PC_CANCEL_ZONE", false, false, at);
        endedSession("CANCELLED", "PROFILE", null, false, false, at);
        endedSession("CANCELLED", "SIGNATURE", "RST:" + UUID.randomUUID(), false, false, at);
        endedSession("CANCELLED", "PROFILE", "NOT_ME", false, false, at);
        endedSession("CANCELLED", "DETAILS", "FORCE_RELEASE:admin", false, false, at);
        endedSession("EXPIRED", "PROFILE", null, false, false, at);
        // 数えない: 販売の印刷済み（DONE）・PC が受け取った後の片付け・テスト回・期間外
        endedSession("EXPIRED", "DONE", "SALE_PRINTED", false, false, at);
        endedSession("EXPIRED", "DETAILS", null, true, false, at);
        endedSession("CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, true, at);
        endedSession("CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, false, D1.minusDays(3));

        List<CounterUxEventRepository.RestartStat> got =
                service.stats(D1.toLocalDate(), D1.toLocalDate(), false).restarts();
        assertThat(got).containsExactlyInAnyOrder(
                new CounterUxEventRepository.RestartStat("PC_CANCEL_STRIP", "PROFILE", 2),
                new CounterUxEventRepository.RestartStat("PC_CANCEL_ZONE", "IDENTITY", 1),
                new CounterUxEventRepository.RestartStat("UNKNOWN", "PROFILE", 1),
                new CounterUxEventRepository.RestartStat("RESTART", "SIGNATURE", 1),
                new CounterUxEventRepository.RestartStat("NOT_ME", "PROFILE", 1),
                new CounterUxEventRepository.RestartStat("FORCE_RELEASE", "DETAILS", 1),
                new CounterUxEventRepository.RestartStat("EXPIRED", "PROFILE", 1));
        assertThat(got.get(0)).isEqualTo(new CounterUxEventRepository.RestartStat("PC_CANCEL_STRIP", "PROFILE", 2));
        // テスト回を含めると PC_CANCEL_STRIP×PROFILE が 3 になる
        assertThat(service.stats(D1.toLocalDate(), D1.toLocalDate(), true).restarts())
                .contains(new CounterUxEventRepository.RestartStat("PC_CANCEL_STRIP", "PROFILE", 3));
    }

    @Test
    @DisplayName("🔴 裁定 181: 取消の後に同じ開単タブが 10 分内に渡し直せば「送り直し」。別タブ・10 分超・旧い無理由・テスト回は振り分けない")
    void restartSourceCountsResendOnSameTab() {
        // 他の試験の受付と混ざらない日（この表は試験ごとに消していない）
        LocalDateTime at = LocalDateTime.of(2026, 9, 7, 11, 0);
        // 数える: 取消 → 同じタブの次の受付（両方の釦）。次の受付は取消でなくても 1 件の送り直しの相手
        tabSession("tab-a", "CANCELLED", "PROFILE", "PC_CANCEL_ZONE", false, at);
        tabSession("tab-a", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(9));
        tabSession("tab-b", "CANCELLED", "IDENTITY", "PC_CANCEL_STRIP", false, at);
        tabSession("tab-b", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(1));
        // 送り直しではない: 別のタブ・10 分を超えた・相手がテスト回
        tabSession("tab-c", "CANCELLED", "PROFILE", "PC_CANCEL_ZONE", false, at);
        tabSession("tab-other", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(1));
        tabSession("tab-d", "CANCELLED", "PROFILE", "PC_CANCEL_ZONE", false, at);
        tabSession("tab-d", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(11));
        tabSession("tab-e", "CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, at);
        tabSession("tab-e", "IN_PROGRESS", "IDENTITY", null, true, at.plusMinutes(1));
        // 旧い無理由は、渡し直していても推測で振り分けない
        tabSession("tab-f", "CANCELLED", "PROFILE", null, false, at);
        tabSession("tab-f", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(1));
        // 取消より前の受付は「送り直し」の相手にならない
        tabSession("tab-g", "IN_PROGRESS", "IDENTITY", null, false, at.minusMinutes(1));
        tabSession("tab-g", "CANCELLED", "SIGNATURE", "PC_CANCEL_ZONE", false, at);
        // 🔴 古い受付を後から取り消したとき: 取消より前に作った受付は相手にならない（作成の順ではなく取消の時刻で見る）
        tabSession("tab-h", "CANCELLED", "SIGNATURE", "PC_CANCEL_ZONE", false, at, at.plusMinutes(30));
        tabSession("tab-h", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(5));
        // 10 分は取消から数える（作成から 31 分後でも、取消の 1 分後なら送り直し）
        tabSession("tab-i", "CANCELLED", "IDENTITY", "PC_CANCEL_STRIP", false, at, at.plusMinutes(30));
        tabSession("tab-i", "IN_PROGRESS", "IDENTITY", null, false, at.plusMinutes(31));

        assertThat(service.stats(at.toLocalDate(), at.toLocalDate(), false).restarts()).containsExactlyInAnyOrder(
                new CounterUxEventRepository.RestartStat("RESEND", "PROFILE", 1),
                new CounterUxEventRepository.RestartStat("RESEND", "IDENTITY", 2),
                new CounterUxEventRepository.RestartStat("PC_CANCEL_ZONE", "PROFILE", 2),
                new CounterUxEventRepository.RestartStat("PC_CANCEL_STRIP", "PROFILE", 1),
                new CounterUxEventRepository.RestartStat("UNKNOWN", "PROFILE", 1),
                new CounterUxEventRepository.RestartStat("PC_CANCEL_ZONE", "SIGNATURE", 2));
    }

    @Test
    @DisplayName("🔴 大王 12-21: 離脱は客が終えた便だけ（時間切れ・「私ではありません」）。係員の取消と送り直しは別に数える")
    void dropSplitsCustomerFromStaff() {
        jdbc.update("DELETE FROM counter_sessions");
        completed(D1, 10, "v1");
        // 送り直し: 係員が取り消し、同じ開単タブが 10 分内に渡し直した
        UUID resent = tabSession("tab-1", "CANCELLED", "PROFILE", "PC_CANCEL_ZONE", false, D1.plusMinutes(1));
        tabSession("tab-1", "IN_PROGRESS", "PROFILE", null, false, D1.plusMinutes(3));
        UUID staff = tabSession("tab-2", "CANCELLED", "PROFILE", "PC_CANCEL_STRIP", false, D1.plusMinutes(5));
        UUID notMe = tabSession("tab-3", "CANCELLED", "PROFILE", "NOT_ME", false, D1.plusMinutes(7));
        UUID expired = tabSession("tab-4", "EXPIRED", "PROFILE", null, false, D1.plusMinutes(9));
        for (UUID s : List.of(resent, staff, notMe, expired)) add(s, "PAGE_ENTER", "p09", null, null, D1.plusMinutes(10), "v1");
        for (UUID s : List.of(resent, staff, notMe)) add(s, "CANCEL", "p09", null, null, D1.plusMinutes(11), "v1");
        add(expired, "TIMEOUT", "p09", null, null, D1.plusMinutes(12), "v1");
        repo.insertAll(rows);

        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        CounterUxEventRepository.PageStat p09 = out.pages().stream().filter(p -> p.page().equals("p09")).findFirst().orElseThrow();
        // 旧い画面が読む 2 つは意味を変えない（取消 3 件・時間切れ 1 件）
        assertThat(p09.timeouts()).isEqualTo(1);
        assertThat(p09.cancels()).isEqualTo(3);
        assertThat(p09.resends()).isEqualTo(1);
        assertThat(p09.notMe()).isEqualTo(1);
        assertThat(out.total().dropped()).isEqualTo(4);
        assertThat(out.total().resent()).isEqualTo(1);
        assertThat(out.total().customerDropped()).as("時間切れ 1 ＋ 私ではありません 1").isEqualTo(2);
        assertThat(out.daily()).singleElement().satisfies(d -> assertThat(d.customerDropped()).isEqualTo(2));
    }

    @Test
    @DisplayName("🔴 大王 12-21: 取り消さずに客を切り替えた便は、送り直しに数える（来源は別の語で残す）")
    void switchedByPcCountsAsResend() {
        jdbc.update("DELETE FROM counter_sessions");
        UUID switched = tabSession("tab-9", "CANCELLED", "PROFILE", "REPLACED_BY_PC", false, D1.plusMinutes(1));
        add(switched, "PAGE_ENTER", "p09", null, null, D1.plusMinutes(1), "v1");
        add(switched, "CANCEL", "p09", null, null, D1.plusMinutes(2), "v1");
        repo.insertAll(rows);

        CounterUxEventService.StatsOut out = service.stats(D1.toLocalDate(), D1.toLocalDate(), false);
        assertThat(out.pages()).filteredOn(p -> p.page().equals("p09")).singleElement()
                .satisfies(p -> assertThat(p.resends()).isEqualTo(1));
        assertThat(out.total().resent()).isEqualTo(1);
        assertThat(out.total().customerDropped()).isZero();
        assertThat(repo.restartStats(D1.toLocalDate().atStartOfDay(), D1.toLocalDate().plusDays(1).atStartOfDay(), false))
                .containsExactly(new CounterUxEventRepository.RestartStat("PC_SWITCH", "PROFILE", 1));
    }

    /**
     * 明細を確認した受付。{@code before}＝この受付より前に来たことがある客（前の伝票がある）・null＝顧客が付かなかった受付。秒は始まりからの刻。
     * printedAt は係員が「印刷成功」を押した刻（null＝まだ）、p18At は完了の頁が出た刻。
     * 🔴 受付の {@code returning} の印にはわざと逆を入れる（「送る瞬間に顧客 id が付いているか」なので、来たかどうかは答えない）。
     */
    private UUID confirmed(LocalDateTime at, Boolean before, int detailsAt, int okAt, Integer printedAt, int p18At) {
        Long customer = before == null ? null : newCustomer();
        if (Boolean.TRUE.equals(before)) slipOf(customer, at.minusDays(3), "PRINTED", null);
        return confirmed(customer, "{\"returning\":" + !Boolean.TRUE.equals(before) + "}", at, detailsAt, okAt, printedAt, p18At);
    }

    private UUID confirmed(Long customer, String display, LocalDateTime at, int detailsAt, int okAt, Integer printedAt, int p18At) {
        UUID s = UUID.randomUUID();
        insertSession(s, false);
        Long slip = printedAt == null ? null : slipOf(customer, at.minusSeconds(30), "PRINTED", at.plusSeconds(printedAt));
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, slip_id = ?, created_at = ?, details_confirmed_at = ?, display_json = ? WHERE id = ?",
                customer, slip, at, at.plusSeconds(okAt), display, s);
        add(s, "PAGE_ENTER", "p09", null, null, at, "v1");
        add(s, "PAGE_ENTER", "p17", null, null, at.plusSeconds(detailsAt), "v1");
        add(s, "TAP", "p17", "details-ok", null, at.plusSeconds(okAt), "v1");
        add(s, "PAGE_ENTER", "p18", null, null, at.plusSeconds(p18At), "v1");
        return s;
    }

    private Long newCustomer() {
        return jdbc.queryForObject("INSERT INTO customers (name, customer_kind) VALUES ('架空 太郎', 'INDIVIDUAL') RETURNING id", Long.class);
    }

    private Long slipOf(Long customer, LocalDateTime at, String status, LocalDateTime printedAt) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, "
                + "operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, version, printed_at) "
                + "VALUES (?, ?, ?, '架空 太郎', '試験担当', 10, 1000, 0, 'PURCHASE', ?, 'CASH', 0, ?) RETURNING id",
                Long.class, 970_000 + slipSeq++, at, customer, status, printedAt);
    }

    private void endedReception(Long customer, String status, LocalDateTime at) {
        UUID s = UUID.randomUUID();
        insertSession(s, false);
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, created_at = ?, status = ?, submitted_at = ?, submitted_json = '{}' WHERE id = ?",
                customer, at, status, at, s);
    }

    /** 期間の中の {初めて, 来たことがある} の件数 */
    private List<Long> visits(LocalDateTime day) {
        List<CounterUxEventRepository.PhaseStat> phases = service.stats(day.toLocalDate(), day.toLocalDate(), false).phases();
        return List.of("FIRST", "RETURN").stream().map(v -> phases.stream().filter(p -> p.visit().equals(v))
                .mapToLong(CounterUxEventRepository.PhaseStat::sessions).sum()).toList();
    }

    @Test
    @DisplayName("🔴 A 審査 12-21: 初めてかどうかは、その受付より前の伝票・受付で決める。後でまた来ても 1 回目は「初めて」のまま")
    void firstVisitIsDecidedByWhatHappenedBefore() {
        Long c = newCustomer();
        // 初めての客。係員が先に顧客登録したので、送った印は returning=true
        UUID one = confirmed(c, "{\"returning\":true}", D1, 50, 54, 94, 90);
        // 分けた 2 枚目の伝票は同じ受付の物（1 回目を「来た客」にしない）
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 2, ?)",
                one, slipOf(c, D1.minusSeconds(20), "PRINTED", null), D1);
        // 作廃した伝票だけがある客も「初めて」
        Long voided = newCustomer();
        slipOf(voided, D1.minusDays(1), "VOID", null);
        confirmed(voided, "{\"returning\":true}", D1.plusMinutes(3), 50, 54, 94, 90);
        repo.insertAll(rows);
        assertThat(visits(D1)).containsExactly(2L, 0L);

        // 翌日また来た: その受付だけが「来たことがある」。前の日の数は動かない
        rows.clear();
        confirmed(c, "{\"returning\":false}", D2, 20, 22, 52, 55);
        // 伝票の無い前回（終わった受付だけ）でも「来たことがある」。取り消した受付は数えない
        Long bySession = newCustomer();
        Long cancelledOnly = newCustomer();
        endedReception(bySession, "COMPLETED", D1.plusHours(1));
        endedReception(cancelledOnly, "CANCELLED", D1.plusHours(1));
        confirmed(bySession, "{}", D2.plusMinutes(5), 20, 22, 52, 55);
        confirmed(cancelledOnly, "{}", D2.plusMinutes(10), 20, 22, 52, 55);
        // 前の日の 2 人目も、伝票を残さず受付だけ終えてまた来ている
        endedReception(voided, "COMPLETED", D2);
        repo.insertAll(rows);
        assertThat(visits(D2)).as("初めて: 取消だけの客／来た: 伝票で 1・受付で 1").containsExactly(1L, 2L);
        assertThat(visits(D1)).as("前の日は変わらない").containsExactly(2L, 0L);
    }

    @Test
    @DisplayName("🔴 大王 12-21: 明細の頁を「見て押すまで」と「確認後に係員を待った時間」に分け、初めての客と来たことのある客を分ける")
    void phasesSplitReadingFromWaiting() {
        confirmed(D1, false, 50, 54, 94, 90);                    // 初めて: 見る 4 秒・待ち 40 秒
        confirmed(D1.plusMinutes(5), true, 20, 22, 52, 55);      // 来た客: 2 秒・30 秒
        // 🔴 待ち 90 秒の便。完了の頁は秒読みの後（40 秒）に出ているので、p18 で測ると 40 秒に化ける
        confirmed(D1.plusMinutes(10), true, 22, 26, 116, 66);
        // まだ印刷していない便は「待ち」に入れない（見る時間には入る）
        confirmed(D1.plusMinutes(15), true, 20, 26, null, 66);
        // 顧客が付かなかった受付は「初めて」側。明細を直して 76 秒に確認し直した便: 見る時間は最初の 1 回・待ちは最後の確認から
        UUID twice = confirmed(D1.plusMinutes(20), null, 40, 46, 106, 90);   // 6 秒・30 秒
        add(twice, "TAP", "p17", "details-ok", null, D1.plusMinutes(20).plusSeconds(76), "v1");
        jdbc.update("UPDATE counter_sessions SET details_confirmed_at = ? WHERE id = ?",
                D1.plusMinutes(20).plusSeconds(76), twice);
        // 後日の印刷（10 分超）は待ちではない
        confirmed(D1.plusMinutes(25), true, 20, 24, 24 + 601, 60);
        // 確認を押さなかった便は数えない
        completed(D1.plusMinutes(30), 10, "v1");
        repo.insertAll(rows);

        List<CounterUxEventRepository.PhaseStat> phases =
                service.stats(D1.toLocalDate(), D1.toLocalDate(), false).phases();
        assertThat(phases).extracting(CounterUxEventRepository.PhaseStat::visit).containsExactly("ALL", "FIRST", "RETURN");
        CounterUxEventRepository.PhaseStat all = phases.get(0);
        assertThat(all.sessions()).isEqualTo(6);
        assertThat(all.readMedianMs()).isEqualTo(4_000L);    // 2・4・4・4・6・6
        assertThat(all.waitSamples()).isEqualTo(4);
        assertThat(all.waitMedianMs()).isEqualTo(35_000L);   // 30・30・40・90
        CounterUxEventRepository.PhaseStat first = phases.get(1);
        assertThat(first.sessions()).isEqualTo(2);
        assertThat(first.toOkMedianMs()).isEqualTo(50_000L);  // 54・46
        assertThat(first.waitMedianMs()).isEqualTo(35_000L);  // 30・40
        CounterUxEventRepository.PhaseStat back = phases.get(2);
        assertThat(back.sessions()).isEqualTo(4);
        assertThat(back.toOkMedianMs()).isEqualTo(25_000L);   // 22・24・26・26
        assertThat(back.waitMedianMs()).isEqualTo(60_000L);   // 30・90
        assertThat(service.stats(D2.toLocalDate(), D2.toLocalDate(), false).phases()).isEmpty();
    }

    private UUID tabSession(String tabKey, String status, String step, String reason, boolean testMode,
                            LocalDateTime createdAt) {
        return tabSession(tabKey, status, step, reason, testMode, createdAt, createdAt);
    }

    private UUID tabSession(String tabKey, String status, String step, String reason, boolean testMode,
                            LocalDateTime createdAt, LocalDateTime updatedAt) {
        UUID id = UUID.randomUUID();
        UUID dev = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'ux-test', md5(random()::text), md5(random()::text) || md5(random()::text),
                        md5(random()::text) || md5(random()::text), now(), 'test')
                """, dev);
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, step, status, cancel_reason,
                                              pc_tab_key, created_at, updated_at, expires_at, test_mode)
                VALUES (?, ?, 1, 'ux', ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, dev, step, status, reason, tabKey, createdAt, updatedAt, updatedAt, testMode);
        return id;
    }

    private void endedSession(String status, String step, String reason, boolean collected, boolean testMode,
                              LocalDateTime createdAt) {
        UUID dev = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'ux-test', md5(random()::text), md5(random()::text) || md5(random()::text),
                        md5(random()::text) || md5(random()::text), now(), 'test')
                """, dev);
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, step, status, cancel_reason,
                                              collected_at, created_at, updated_at, expires_at, test_mode)
                VALUES (?, ?, 1, 'ux', ?, ?, ?, ?, ?, ?, ?, ?)
                """, UUID.randomUUID(), dev, step, status, reason, collected ? createdAt : null,
                createdAt, createdAt, createdAt, testMode);
    }

    private void insertSession(UUID id, boolean testMode) {
        UUID dev = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)
                VALUES (?, 'ux-test', md5(random()::text), md5(random()::text) || md5(random()::text),
                        md5(random()::text) || md5(random()::text), now(), 'test')
                """, dev);
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, created_at, updated_at, expires_at, test_mode)
                VALUES (?, ?, 1, 'ux', now(), now(), now(), ?)
                """, id, dev, testMode);
    }
}
