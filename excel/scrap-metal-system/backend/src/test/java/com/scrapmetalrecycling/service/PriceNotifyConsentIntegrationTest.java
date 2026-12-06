package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 裁定 306〔仮番〕第③便: 価格のお知らせの同意を実 PG で（誰に聞くか・5 秒で 1 回だけ数える・客の ON/OFF・PC の止める/もう一度）。合成データだけ。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("306③: 価格のお知らせの同意（実 PG）")
class PriceNotifyConsentIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static SimpleDriverDataSource ds;
    static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 23, 10, 0);
    static final String MOBILE = "{\"declared\":{\"phone\":\"090-1234-0123\"}}";
    LocalDateTime clock;
    UUID shift;
    int slipNo = 950000;
    PriceNotifyConsentService svc;

    @BeforeAll static void migrate() {
        ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE price_notify_consent_events,price_notify_consents,counter_sessions,counter_session_slips,counter_devices,counter_shifts,slip_items,slips,customers CASCADE");
        clock = T0;
        shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, T0);
        svc = new PriceNotifyConsentService(jdbc, () -> clock);
    }

    private long customer(String kind) {
        return jdbc.queryForObject("INSERT INTO customers(name, customer_kind) VALUES ('合成 銅子', ?) RETURNING id", Long.class, kind);
    }

    /** 買取の伝票を 1 日 1 枚（category はスナップショット列） */
    private void visits(long customer, int days, String category) {
        visits(customer, days, category, "SAVED", 0);
    }

    private void visits(long customer, int days, String category, String status, int fromDay) {
        for (int i = fromDay; i < fromDay + days; i++) {
            long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,status,slip_type,is_test) "
                    + "VALUES (?,?,?,'合成 銅子','1234',?,'PURCHASE',false) RETURNING id", Long.class,
                    slipNo++, LocalDateTime.of(2026, 9, 10, 10, 0).plusDays(i), customer, status);
            jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                    + "VALUES (?, 1, '合成銅', ?, 10, 1000, 10000)", slip, category);
        }
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), T0, T0, shift);
        return id;
    }

    private UUID session(UUID device, Long customerId, String displayJson, String submittedJson, boolean testMode) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, customer_id, "
                        + "step, status, display_json, submitted_json, consent_version, created_at, updated_at, expires_at, shift_id, test_mode, reception_mode) "
                        + "VALUES (?, ?, 1, '合成担当', ?, '1234', ?, 'PROFILE', 'IN_PROGRESS', ?, ?, 'v1', ?, ?, ?, ?, ?, 'STANDARD')",
                id, device, "tab-" + id, customerId, displayJson, submittedJson, T0, T0, T0.plusMinutes(10), shift, testMode);
        return id;
    }

    private String status(long c) {
        return jdbc.queryForObject("SELECT status FROM price_notify_consents WHERE customer_id=?", String.class, c);
    }

    private int events(long c, String kind) {
        return jdbc.queryForObject("SELECT count(*) FROM price_notify_consent_events WHERE customer_id=? AND kind=?", Integer.class, c, kind);
    }

    @Test @DisplayName("常連（銅・真鍮を 3 日）＋携帯 → カード（送り先は伏せ字）。2 日・鉄だけ・固定電話・法人・拆単・販売・テストは出さない")
    void whoIsAsked() {
        long c = customer("INDIVIDUAL");
        visits(c, 3, "銅類");
        var v = svc.viewFor(session(device(), c, "{}", MOBILE, false));
        assertThat(v.mode()).isEqualTo(PriceNotifyConsentService.ASK);
        assertThat(v.state()).isEqualTo(PriceNotifyConsentService.NONE);
        assertThat(v.phoneMasked()).isEqualTo("090-****-0123");

        long sole = customer("SOLE_PROPRIETOR");
        visits(sole, 3, "真鍮・砲金");
        assertThat(svc.viewFor(session(device(), sole, "{}", MOBILE, false)).mode()).as("個人事業主・真鍮").isEqualTo("ASK");

        long two = customer(null);
        visits(two, 2, "銅類");
        assertThat(svc.viewFor(session(device(), two, "{}", MOBILE, false))).as("2 日").isNull();
        long iron = customer(null);
        visits(iron, 5, "鉄類");
        assertThat(svc.viewFor(session(device(), iron, "{}", MOBILE, false))).as("鉄だけ").isNull();
        assertThat(svc.viewFor(session(device(), c, "{}", "{\"declared\":{\"phone\":\"03-1234-5678\"}}", false))).as("固定電話").isNull();
        assertThat(svc.viewFor(session(device(), c, "{}", null, false))).as("電話を確かめていない").isNull();
        assertThat(svc.viewFor(session(device(), c, "{\"partyKind\":\"CORPORATE\"}", MOBILE, false))).as("法人の便").isNull();
        assertThat(svc.viewFor(session(device(), c, "{\"splitTurn\":2}", MOBILE, false))).as("拆単").isNull();
        assertThat(svc.viewFor(session(device(), c, "{\"mode\":\"SALE\"}", MOBILE, false))).as("販売").isNull();
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, true))).as("テスト受付").isNull();
        long corp = customer("CORPORATE");
        visits(corp, 5, "銅類");
        assertThat(svc.viewFor(session(device(), corp, "{}", MOBILE, false))).as("法人の档案").isNull();
        assertThat(svc.viewFor(UUID.randomUUID())).isNull();
    }

    @Test @DisplayName("🔴 5 秒出しきったら受付ごとに 1 回だけ数え、その受付ではカードのまま・30 日は他の受付で聞かない")
    void askedOnce() {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        UUID s = session(d, c, "{}", MOBILE, false);
        assertThat(svc.markAsked(s, device())).as("別の端末は数えない").isFalse();
        assertThat(svc.markAsked(s, d)).isTrue();
        assertThat(svc.markAsked(s, d)).as("再送は数えない").isFalse();
        assertThat(events(c, "ASKED")).isEqualTo(1);
        assertThat(svc.viewFor(s).mode()).as("同じ受付は最後までカード（裁定 111）").isEqualTo("ASK");
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false))).as("29 日は聞かない").isNull();
        clock = clock.plusDays(30);
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false)).mode()).as("30 日たてば聞く").isEqualTo("ASK");
    }

    @Test @DisplayName("🔴 客が ON → その受付で確かめた番号で同意を残す（端末・受付・文言の版）・再送は何もしない・次の受付は札だけ")
    void customerTurnsOn() {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        UUID s = session(d, c, "{}", MOBILE, false);
        var v = svc.setFromIpad(s, d, true, PriceNotifyConsentService.TEXT_VERSION);
        assertThat(v.state()).isEqualTo("ON");
        assertThat(v.phoneMasked()).isEqualTo("090-****-0123");
        var row = jdbc.queryForMap("SELECT phone, text_version, consent_session_id, consent_device_id, consented_at FROM price_notify_consents WHERE customer_id=?", c);
        assertThat(row.get("phone")).isEqualTo("090-1234-0123");
        assertThat(row.get("text_version")).isEqualTo("price-notify-v1");
        assertThat(row.get("consent_session_id")).isEqualTo(s);
        assertThat(row.get("consent_device_id")).isEqualTo(d);
        assertThat(((java.sql.Timestamp) row.get("consented_at")).toLocalDateTime()).as("JST をアプリが書く").isEqualTo(T0);
        svc.setFromIpad(s, d, true, PriceNotifyConsentService.TEXT_VERSION);
        assertThat(events(c, "ON")).as("同じ状態への再送は記録しない（冪等）").isEqualTo(1);
        assertThat(events(c, "ASKED")).as("5 秒より前に ON にした客も「聞いた」に 1 回数える（+7 日の出た回数）").isEqualTo(1);
        svc.markAsked(s, d);
        assertThat(events(c, "ASKED")).as("その後 5 秒が来ても 2 回目は数えない").isEqualTo(1);
        var next = svc.viewFor(session(device(), c, "{}", null, false));
        assertThat(next.mode()).as("受け取っている客は札だけ（携帯を確かめていない受付でも）").isEqualTo("CHIP");
        assertThat(next.phoneMasked()).isEqualTo("090-****-0123");
    }

    @Test @DisplayName("ON は携帯を確かめた個人だけ・知らない文言の版は受けない・他の端末の受付は 404")
    void onGuards() {
        long c = customer(null);
        UUID d = device();
        assertThatThrownBy(() -> svc.setFromIpad(session(d, c, "{}", null, false), d, true, "price-notify-v1"))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("NOT_ELIGIBLE");
        UUID d2 = device();
        UUID s = session(d2, c, "{}", MOBILE, false);
        assertThatThrownBy(() -> svc.setFromIpad(s, d2, true, "v0"))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("TEXT_VERSION_UNKNOWN");
        assertThatThrownBy(() -> svc.setFromIpad(s, device(), true, "price-notify-v1"))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("SESSION_NOT_FOUND");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_notify_consents", Integer.class)).as("何も書かない").isZero();
    }

    @Test @DisplayName("🔴 客が iPad で OFF にした・店員が止めた客には二度と自動で聞かない。「もう一度聞く」で次の 1 回だけ聞き、聞いたら止めたままへ戻る")
    void refusedAndReask() {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        UUID s = session(d, c, "{}", MOBILE, false);
        svc.setFromIpad(s, d, true, "price-notify-v1");
        svc.setFromIpad(s, d, false, null);
        assertThat(status(c)).isEqualTo("OFF");
        clock = clock.plusDays(400);
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false))).as("何日たっても聞かない").isNull();

        svc.reask(c, "合成担当");
        assertThat(status(c)).isEqualTo("REASK");
        UUID d2 = device();
        UUID s2 = session(d2, c, "{}", MOBILE, false);
        assertThat(svc.viewFor(s2).mode()).as("次の受付で 1 回聞く").isEqualTo("ASK");
        assertThat(svc.markAsked(s2, d2)).isTrue();
        assertThat(status(c)).as("聞いて ON にしなければ止めたまま").isEqualTo("OFF");
        assertThat(svc.viewFor(s2).mode()).as("その受付ではカードのまま").isEqualTo("ASK");
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false))).as("また聞かない").isNull();
    }

    @Test @DisplayName("PC: 止めるは受け取っている客だけ（理由は 3 択か空）・もう一度聞くは止まっている客だけ・取り消しで止めたままへ・履歴に誰が")
    void pcActions() {
        long c = customer(null);
        assertThatThrownBy(() -> svc.stop(c, "合成担当", null)).hasMessageContaining("NOT_RECEIVING");
        assertThatThrownBy(() -> svc.reask(c, "合成担当")).hasMessageContaining("NOT_STOPPED");
        UUID d = device();
        svc.setFromIpad(session(d, c, "{}", MOBILE, false), d, true, "price-notify-v1");
        assertThatThrownBy(() -> svc.stop(c, "合成担当", "勝手な理由")).hasMessageContaining("REASON_UNKNOWN");
        var stopped = svc.stop(c, "合成担当", "番号が本人のものではない");
        assertThat(stopped.status()).isEqualTo("OFF");
        assertThat(stopped.stoppedSource()).isEqualTo("PC");
        assertThat(stopped.stoppedBy()).isEqualTo("合成担当");
        assertThat(stopped.stopReason()).isEqualTo("番号が本人のものではない");
        assertThat(svc.reask(c, "合成担当").status()).isEqualTo("REASK");
        var cancelled = svc.cancelReask(c, "合成担当");
        assertThat(cancelled.status()).isEqualTo("OFF");
        assertThat(cancelled.events()).extracting(PriceNotifyConsentService.Event::kind)
                .containsExactly("REASK_CANCEL", "REASK", "OFF", "ON");
        assertThat(cancelled.events().get(2).actor()).isEqualTo("合成担当");
        assertThatThrownBy(() -> svc.stop(999_999L, "合成担当", null)).hasMessageContaining("CUSTOMER_NOT_FOUND");
    }

    @Test @DisplayName("🔴 5 秒の「聞いた」と客のスイッチが同時に来ても互いに待ち合わない（どちらも行錠を先に取る・PG が片方を巻き戻さない）")
    void askedAndSwitchDoNotDeadlock() throws Exception {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        UUID s = session(d, c, "{}", MOBILE, false);
        var tx = new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(ds));
        try (var x = ds.getConnection()) {
            // スイッチ側（setFromIpad と同じ順）: 先に客の行錠を取ったまま止めておく
            x.setAutoCommit(false);
            try (var st = x.createStatement()) { st.execute("SET LOCAL statement_timeout = '10s'"); }
            try (var ps = x.prepareStatement("INSERT INTO price_notify_consents (customer_id, status, updated_at) VALUES (?, 'NONE', now()) ON CONFLICT (customer_id) DO NOTHING")) {
                ps.setLong(1, c); ps.executeUpdate();
            }
            try (var ps = x.prepareStatement("SELECT status FROM price_notify_consents WHERE customer_id = ? FOR UPDATE")) {
                ps.setLong(1, c); ps.executeQuery().close();
            }
            // 5 秒側: 本物の markAsked を別の取引で走らせる（行錠で待たされる）
            var asked = java.util.concurrent.CompletableFuture.supplyAsync(() -> tx.execute(t -> svc.markAsked(s, d)));
            long until = System.currentTimeMillis() + 5000;
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()", Integer.class) == 0) {
                assertThat(System.currentTimeMillis()).as("markAsked が錠で待つところまで来ない").isLessThan(until);
                Thread.sleep(20);
            }
            // スイッチ側が続けて同じ受付の ASKED を入れる（5 秒より前に ON を押した客）→ 確定
            try (var ps = x.prepareStatement("INSERT INTO price_notify_consent_events (customer_id, kind, source, session_id, device_id, text_version, created_at) "
                    + "VALUES (?, 'ASKED', 'IPAD', ?, ?, 'price-notify-v1', now()) ON CONFLICT (session_id) WHERE kind = 'ASKED' DO NOTHING")) {
                ps.setLong(1, c); ps.setObject(2, s); ps.setObject(3, d);
                ps.executeUpdate();
            }
            x.commit();
            assertThat(asked.get(15, java.util.concurrent.TimeUnit.SECONDS)).as("先に数えた方が勝ち、5 秒側は数えない（落ちない）").isFalse();
        }
        assertThat(events(c, "ASKED")).isEqualTo(1);
    }

    @Test @DisplayName("作廃（VOID）の伝票は来場の日に数えない（2 日＋作廃 1 日＝聞かない・もう 1 日来れば聞く）")
    void voidSlipsAreNotVisits() {
        long c = customer(null);
        visits(c, 2, "銅類");
        visits(c, 1, "銅類", "VOID", 2);
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false))).as("作廃を数えると 3 日になってしまう").isNull();
        visits(c, 1, "銅類", "SAVED", 3);
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false)).mode()).as("陽性対照: 生きた伝票で 3 日").isEqualTo("ASK");
    }

    @Test @DisplayName("受け取っている客の札（CHIP）の受付では「聞いた」を数えない（30 日の起点も動かさない）")
    void chipIsNotAsked() {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        svc.setFromIpad(session(d, c, "{}", MOBILE, false), d, true, PriceNotifyConsentService.TEXT_VERSION);
        assertThat(events(c, "ASKED")).isEqualTo(1);
        var lastAsked = jdbc.queryForObject("SELECT last_asked_at FROM price_notify_consents WHERE customer_id=?", java.sql.Timestamp.class, c);
        clock = clock.plusDays(40);
        UUID d2 = device();
        UUID s2 = session(d2, c, "{}", MOBILE, false);
        assertThat(svc.viewFor(s2).mode()).isEqualTo("CHIP");
        assertThat(svc.markAsked(s2, d2)).as("札の受付は数えない").isFalse();
        assertThat(events(c, "ASKED")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT last_asked_at FROM price_notify_consents WHERE customer_id=?", java.sql.Timestamp.class, c))
                .as("30 日の起点は動かさない").isEqualTo(lastAsked);
    }

    @Test @DisplayName("受け取っていない客の iPad の OFF は何も変えない（断ったことにしない＝30 日後にまた聞ける・OFF の記録も残さない）")
    void offWhenNotOnDoesNothing() {
        long c = customer(null);
        visits(c, 3, "銅類");
        UUID d = device();
        UUID s = session(d, c, "{}", MOBILE, false);
        assertThat(svc.markAsked(s, d)).isTrue();
        assertThat(svc.setFromIpad(s, d, false, null).state()).isEqualTo("NONE");
        assertThat(status(c)).isEqualTo("NONE");
        assertThat(events(c, "OFF")).isZero();
        clock = clock.plusDays(30);
        assertThat(svc.viewFor(session(device(), c, "{}", MOBILE, false)).mode()).as("断っていないので 30 日たてばまた聞く").isEqualTo("ASK");
    }
}
