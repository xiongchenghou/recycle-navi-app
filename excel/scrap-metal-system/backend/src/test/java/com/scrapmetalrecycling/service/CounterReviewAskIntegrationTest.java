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

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** 裁定 280〔仮番〕: 口コミのお願いを実 PG で（数えるのは iPad が出したと言った時だけ・一度だけ）。合成データだけ。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("280: 口コミのお願い（実 PG）")
class CounterReviewAskIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 14, 10, 0);
    LocalDateTime clock;
    UUID shift;
    CounterReviewAskService asks;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_session_slips,counter_devices,counter_shifts,customers,company_settings CASCADE");
        clock = T0;
        shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, T0);
        jdbc.update("INSERT INTO company_settings(company_name, google_review_url) VALUES ('架空商事','https://search.google.com/local/writereview?placeid=TEST')");
        asks = new CounterReviewAskService(jdbc, () -> clock);
    }

    private long customer() {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES ('合成 評子') RETURNING id", Long.class);
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',?,'合成担当',?,?)",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), T0, T0, shift);
        return id;
    }

    private UUID session(UUID device, Long customerId, String displayJson, boolean testMode) {
        return session(device, customerId, displayJson, testMode, "8888", null);
    }

    private UUID session(UUID device, Long customerId, String displayJson, boolean testMode, String plate, Long intakeId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, customer_id, "
                        + "step, status, display_json, consent_version, created_at, updated_at, expires_at, shift_id, test_mode, reception_mode, intake_id) "
                        + "VALUES (?, ?, 1, '合成担当', ?, ?, ?, 'PROFILE', 'IN_PROGRESS', ?, 'v1', ?, ?, ?, ?, ?, 'STANDARD', ?)",
                id, device, "tab-" + id, plate, customerId, displayJson, T0, T0, T0.plusMinutes(10), shift, testMode, intakeId);
        return id;
    }

    /** 預かり証件（表面）。番号と種類だけ意味を持つ */
    private long intake(String docType, String docNo) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (side, doc_type, mime, byte_size, sha256, image_bytes, source, doc_no, created_at) "
                + "VALUES ('FRONT', ?, 'image/jpeg', 1, ?, ?, 'SCANNER', ?, ?) RETURNING id", Long.class,
                docType, "a".repeat(64), new byte[]{1}, docNo, T0);
    }

    /** 大きい画面を出して受付を閉じる（次の来店を同じ時計で作るため） */
    private void shown(UUID device, UUID session) {
        assertThat(asks.markFullShown(session, device)).as("刻めた（客なしは回数が増えないので false でも刻みは残る）").isIn(true, false);
        assertThat(jdbc.queryForObject("SELECT review_full_shown_at IS NOT NULL FROM counter_sessions WHERE id=?", Boolean.class, session)).isTrue();
        finish(session);
    }

    private void finish(UUID session) {
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED', submitted_at=?, submitted_json='{}' WHERE id=?", clock, session);
    }

    private int count(long c) {
        return jdbc.queryForObject("SELECT google_review_full_count FROM customers WHERE id=?", Integer.class, c);
    }

    @Test @DisplayName("リンク未設定は NONE・受付が無いと null")
    void noLink() {
        jdbc.update("UPDATE company_settings SET google_review_url=NULL");
        UUID d = device();
        assertThat(asks.askFor(session(d, null, "{}", false))).isEqualTo(CounterReviewAskService.NONE);
        jdbc.update("UPDATE company_settings SET google_review_url='  '");
        assertThat(asks.reviewUrl()).isNull();
        jdbc.update("UPDATE company_settings SET google_review_url='https://search.google.com/local/writereview?placeid=TEST'");
        assertThat(asks.askFor(UUID.randomUUID())).isNull();
        assertThat(asks.askFor(null)).isNull();
    }

    @Test @DisplayName("🔴 客も車番も証件番号も無い受付は SMALL（大王 11-14 卡答・誰か分からない人に大きい画面で何度も頼まない）")
    void noCustomerIsSmall() {
        assertThat(asks.askFor(session(device(), null, "{}", false, null, null))).isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "  ", null))).as("空の車番").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "0", null))).as("車番 0 は鍵にしない").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "0000", null))).as("車番 0000 も").isEqualTo(CounterReviewAskService.SMALL);
    }

    @Test @DisplayName("🔴 客なしでも車番で分かる新しい人は FULL・出した後は同じ車番に 30 日は SMALL（別の客の档案でも）")
    void samePlateIsSamePerson() {
        UUID d = device();
        UUID first = session(d, null, "{}", false, "1234", null);
        assertThat(asks.askFor(first)).as("車番で分かる新しい人").isEqualTo(CounterReviewAskService.FULL);
        shown(d, first);
        assertThat(asks.askFor(session(device(), null, "{}", false, "1234", null))).as("同じ車番・客なし").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), customer(), "{}", false, "1234", null)))
                .as("同じ車番・別の档案（撞号は宁可少请）").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "１２３４", null))).as("全角でも同じ").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "4321", null))).as("違う車番は別の人").isEqualTo(CounterReviewAskService.FULL);
        clock = clock.plusDays(30);
        assertThat(asks.askFor(session(device(), null, "{}", false, "1234", null))).as("30 日たてば FULL").isEqualTo(CounterReviewAskService.FULL);
    }

    @Test @DisplayName("🔴 同じ車番で 3 回出したら 4 回目は 30 日たっても SMALL（档案が無くても数える）")
    void plateCountsToThree() {
        for (int i = 0; i < 3; i++) {
            UUID d = device();
            UUID s = session(d, null, "{}", false, "5555", null);
            assertThat(asks.askFor(s)).as("visit " + (i + 1)).isEqualTo(CounterReviewAskService.FULL);
            shown(d, s);
            clock = clock.plusDays(31);
        }
        assertThat(asks.askFor(session(device(), null, "{}", false, "5555", null))).isEqualTo(CounterReviewAskService.SMALL);
    }

    @Test @DisplayName("🔴 証件番号が同じなら同じ人（免許証は前 11 桁）・マイナンバーは比べない・テスト受付は数えない")
    void sameDocumentIsSamePerson() {
        UUID d = device();
        UUID first = session(d, null, "{}", false, null, intake("運転免許証", "123456789010"));
        assertThat(asks.askFor(first)).as("証件で分かる新しい人").isEqualTo(CounterReviewAskService.FULL);
        shown(d, first);
        assertThat(asks.askFor(session(device(), null, "{}", false, null, intake("運転免許証", "1234 5678 9011"))))
                .as("再交付で 12 桁目だけ違っても同じ人").isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, null, intake("運転免許証", "999999999990"))))
                .as("違う番号").isEqualTo(CounterReviewAskService.FULL);

        UUID d2 = device();
        UUID my = session(d2, null, "{}", false, null, intake("マイナンバーカード", "123456789012"));
        assertThat(asks.askFor(my)).as("マイナンバーだけでは誰か分からない").isEqualTo(CounterReviewAskService.SMALL);

        UUID d3 = device();
        UUID test = session(d3, null, "{}", true, "7777", null);
        shown(d3, test);
        assertThat(asks.askFor(session(device(), null, "{}", false, "7777", null))).as("テスト受付は数えない").isEqualTo(CounterReviewAskService.FULL);
    }

    @Test @DisplayName("🔴 出した後で客が付いた受付も、その客の履歴として数える（客の回数は増えていなくても）")
    void customerLinkedAfterShown() {
        UUID d = device();
        UUID first = session(d, null, "{}", false, "2468", null);
        assertThat(asks.askFor(first)).isEqualTo(CounterReviewAskService.FULL);
        shown(d, first);
        long c = customer();
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", c, first);
        assertThat(jdbc.queryForObject("SELECT google_review_full_count FROM customers WHERE id=?", Integer.class, c))
                .as("出した時は客なしなので回数は 0 のまま").isZero();
        assertThat(asks.askFor(session(device(), c, "{}", false, "1357", null)))
                .as("違う車番・証件なしでも、客 ID で前の受付が見つかる").isEqualTo(CounterReviewAskService.SMALL);
    }

    @Test @DisplayName("🔴 履歴の車番が先頭 0 つき（0123）でも、今回の 123 と同じ車番として数える")
    void storedPlateLeadingZero() {
        UUID d = device();
        UUID first = session(d, null, "{}", false, "0123", null);
        shown(d, first);
        assertThat(asks.askFor(session(device(), null, "{}", false, "123", null))).isEqualTo(CounterReviewAskService.SMALL);
        assertThat(asks.askFor(session(device(), null, "{}", false, "1230", null))).as("末尾の 0 は落とさない").isEqualTo(CounterReviewAskService.FULL);
    }

    @Test @DisplayName("販売の受付は NONE")
    void sale() {
        assertThat(asks.askFor(session(device(), customer(), "{\"mode\":\"SALE\"}", false))).isEqualTo(CounterReviewAskService.NONE);
    }

    @Test @DisplayName("🔴 3 回・30 日おき: 出したと言われた時だけ数え、再送・別端末では数えない")
    void countsOnlyOnShown() {
        long c = customer();
        for (int visit = 1; visit <= 3; visit++) {
            UUID d = device();
            UUID s = session(d, c, "{}", false);
            assertThat(asks.askFor(s)).as("visit " + visit).isEqualTo(CounterReviewAskService.FULL);
            assertThat(asks.markFullShown(s, device())).as("別端末").isFalse();
            assertThat(asks.markFullShown(s, d)).isTrue();
            assertThat(asks.markFullShown(s, d)).as("再送").isFalse();
            assertThat(count(c)).isEqualTo(visit);
            assertThat(asks.askFor(s)).as("同じ受付は最後まで FULL").isEqualTo(CounterReviewAskService.FULL);
            finish(s);
            UUID soon = session(device(), c, "{}", false);
            assertThat(asks.askFor(soon)).as("30 日以内").isEqualTo(CounterReviewAskService.SMALL);
            finish(soon);
            clock = clock.plusDays(30);
        }
        assertThat(asks.askFor(session(device(), c, "{}", false))).as("4 回目").isEqualTo(CounterReviewAskService.SMALL);
    }

    @Test @DisplayName("FULL を渡しただけでは数えない（飲み物の帯で出さなかった客は次回も FULL）")
    void notShownNotCounted() {
        long c = customer();
        UUID s = session(device(), c, "{}", false);
        assertThat(asks.askFor(s)).isEqualTo(CounterReviewAskService.FULL);
        finish(s);
        assertThat(asks.askFor(session(device(), c, "{}", false))).isEqualTo(CounterReviewAskService.FULL);
        assertThat(count(c)).isZero();
    }

    @Test @DisplayName("テスト受付は受付に刻むが客の回数は数えない・客なしも false")
    void testModeAndNoCustomer() {
        long c = customer();
        UUID d = device();
        UUID s = session(d, c, "{}", true);
        assertThat(asks.markFullShown(s, d)).isFalse();
        assertThat(count(c)).isZero();
        assertThat(jdbc.queryForObject("SELECT review_full_shown_at IS NOT NULL FROM counter_sessions WHERE id=?", Boolean.class, s)).isTrue();
        UUID d2 = device();
        assertThat(asks.markFullShown(session(d2, null, "{}", false), d2)).isFalse();
    }
}
