package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V72: 金庫の実査 — 締めずに帳簿を実際へ合わせる")
class V72MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V72__safe_spot_count.sql");
    }

    @Test
    @DisplayName("1 回の点検セッションから実査は 1 回だけ — 二重計上は現金がその場で狂う")
    void oneSettlementPerCountSession() {
        assertThat(migration())
                .contains("CREATE TABLE cash_spot_counts")
                .contains("session_id               UUID NOT NULL UNIQUE REFERENCES cash_count_sessions(id)");
    }

    @Test
    @DisplayName("差額は導出であり、差額があるときだけ帳簿を動かすイベントが在る")
    void varianceIsDerivedAndAdjustmentPresenceIsExact() {
        assertThat(migration())
                .contains("CONSTRAINT ck_spot_variance_is_derived "
                        + "CHECK (variance = counted_total - expected_total)")
                .contains("CONSTRAINT ck_spot_adjustment_presence "
                        + "CHECK ((variance <> 0) = (adjustment_event_id IS NOT NULL))");
    }

    @Test
    @DisplayName("created_at に DB DEFAULT を置かない（RDS の now() は UTC で 9 時間ずれる）")
    void createdAtHasNoUtcDefaultLie() {
        assertThat(migration())
                .contains("created_at               TIMESTAMPTZ NOT NULL,")
                .doesNotContain("created_at               TIMESTAMPTZ NOT NULL DEFAULT");
    }

    /**
     * ここが V72 で実際に踏んだ罠。{@code ck_cash_event_type} を緩めただけでは
     * 「Cash event N has an invalid account, direction, or expected-balance flag」で
     * posting が 1 件も通らない —— V71 の {@code cash_assert_event_contract} が
     * 「種別 × 口座 × 符号 × 期待残高フラグ」をホワイトリストで持っているため。
     */
    @Test
    @DisplayName("新種別は種別 CHECK と契約関数の両方に載る（片方だけでは 1 件も記帳できない）")
    void newEventTypesReachBothTheCheckAndTheContractFunction() {
        String sql = migration();
        assertThat(sql)
                .contains("ALTER TABLE cash_events ADD CONSTRAINT ck_cash_event_type")
                .contains("'SAFE_SPOT_ADJUST_IN', 'SAFE_SPOT_ADJUST_OUT'");
        assertThat(sql)
                .as("V71 の契約関数を差し替えていること")
                .contains("CREATE OR REPLACE FUNCTION cash_assert_event_contract(p_event_id BIGINT)")
                .contains("(e.event_type='SAFE_SPOT_ADJUST_IN' AND p.account_code='SAFE_RESERVE'")
                .contains("(e.event_type='SAFE_SPOT_ADJUST_OUT' AND p.account_code='SAFE_RESERVE'");
    }

    @Test
    @DisplayName("実査の調整は期待残高に効き、差異案件・封印袋には紐づかない（あれは締めにぶら下がる系列）")
    void spotAdjustmentsAffectTheExpectedBalanceAndCarryNoVarianceCase() {
        assertThat(migration())
                .contains("AND p.signed_amount=e.amount AND p.affects_operating_expected\n"
                        + "                AND e.variance_case_id IS NULL AND e.envelope_id IS NULL")
                .contains("AND p.signed_amount=-e.amount AND p.affects_operating_expected\n"
                        + "                AND e.variance_case_id IS NULL AND e.envelope_id IS NULL");
    }

    @Test
    @DisplayName("実査は締めない — 締めの表には一切触れない")
    void theMigrationNeverTouchesTheClosingTables() {
        assertThat(migration())
                .doesNotContain("cash_close_versions")
                .doesNotContain("cash_variance_cases")
                .doesNotContain("cash_control_periods (");
    }

    /**
     * schema.sql は V60/V71 の現金締め移行で<b>終わっている</b>ことが
     * {@code V60CashClosingSqlContractTest.schemaTailExactlyMirrorsV60} で固定されている。
     * `cash_spot_counts` に Entity は無い（Repository が直に SQL を書く）ので、
     * ここへ足すと契約が壊れるだけで得るものが無い。
     */
    @Test
    @DisplayName("schema.sql は触らない（V60 契約の尾は 1 バイトも動かせない）")
    void schemaMirrorIsDeliberatelyLeftAlone() {
        assertThat(load("/schema.sql")).doesNotContain("cash_spot_counts");
    }
}
