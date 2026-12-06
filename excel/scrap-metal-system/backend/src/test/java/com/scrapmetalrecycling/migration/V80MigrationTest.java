package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V80: 来場車両からの顧客識別。
 *
 * <p>ここで固定するのは「後から書き換えられると<b>静かに壊れる</b>」決め事だけ。
 * DDL が実際に流れることと、CHECK が本当に弾くことは 2026-09-04 に
 * PostgreSQL 15 のコンテナで V1→V80 を通して実測済み（この種の文字列テストは
 * SQL を 1 文も実行しないので、それだけでは証拠にならない）。</p>
 */
@DisplayName("V80: 来場車両の識別（消える 6 表・残す 4 表）")
class V80MigrationTest {

    private static final String PATH = "/db/migration/V80__yard_vehicle_entry.sql";

    /** 消えてよい側（リセットでも保持期間でも消える。今日カメラが何を見たか） */
    private static final List<String> EPHEMERAL_TABLES = List.of(
            "yard_agent_heartbeat", "yard_vehicle_events", "yard_vehicle_event_frames",
            "yard_waiting_snapshots", "yard_vehicle_sightings", "yard_vehicle_tracks");

    /** 残す側（人とカメラが積み上げた成果。消すと作り直せない） */
    private static final List<String> KEEP_TABLES = List.of(
            "vehicles", "vehicle_customer_links", "vehicle_exemplars", "customer_portraits");

    private String migration() {
        try (InputStream in = getClass().getResourceAsStream(PATH)) {
            assertThat(in).as(PATH + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    /**
     * コメントを外した本文。<b>この repo はコメントに禁止形そのものを書く</b>ので、
     * 「無いこと」を数える前に必ず通す（素の grep で 1 日に 3 回誤読した実績がある）。
     */
    private String codeOnly() {
        return migration().replaceAll("(?m)--.*$", "");
    }

    // ────────────────────────────────────────────────────────────
    // 陽性対照 — この道具が本当に読めていることを先に示す
    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("【陽性対照】10 表すべてを作っている（数え方が壊れていないことの証明）")
    void createsExactlyTheTenTables() {
        String code = codeOnly();
        for (String table : EPHEMERAL_TABLES) {
            assertThat(code).as("消える側: " + table).contains("CREATE TABLE " + table + " (");
        }
        for (String table : KEEP_TABLES) {
            assertThat(code).as("残す側: " + table).contains("CREATE TABLE " + table + " (");
        }
        assertThat(countOccurrences(code, "CREATE TABLE "))
                .as("表を足したら分類（KEEP か ephemeral か）も足すこと。"
                        + "ResetKeepListGuardTest が既定で『消える』側へ倒すので、"
                        + "黙って足した表はリセットで消える")
                .isEqualTo(EPHEMERAL_TABLES.size() + KEEP_TABLES.size());
        assertThat(code)
                .as("【陰性対照】存在しない表名は当然入っていない — これが落ちたら数え方が壊れている")
                .doesNotContain("yard_does_not_exist_v99");
    }

    // ────────────────────────────────────────────────────────────
    // 消えるものと残るものの向き
    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("🔴 残す表は消える表を参照しない（reset-for-golive.sh の向き検査で止まる）")
    void keepTablesNeverReferenceEphemeralOnes() {
        for (String keep : KEEP_TABLES) {
            String body = tableBody(keep);
            for (String ephemeral : EPHEMERAL_TABLES) {
                assertThat(body)
                        .as(keep + " が " + ephemeral + " を参照している。"
                                + "残す表が消える表を指すと、リセットで外部キーが宙に浮いて"
                                + "TRUNCATE が止まる（V74 の scan_job_id と同じ作法で FK を張らない）")
                        .doesNotContain("REFERENCES " + ephemeral);
            }
        }
    }

    @Test
    @DisplayName("🔴 source_event_key は「どのイベントから採ったか」を持つが FK は張らない")
    void exemplarKeepsTheEventKeyWithoutAForeignKey() {
        String body = tableBody("vehicle_exemplars");
        assertThat(body).as("見本をいつ採ったか辿れること").contains("source_event_key");
        assertThat(body)
                .as("辿るための文字列は持ってよいが、外部キーにすると上の向き検査に当たる")
                .doesNotContain("source_event_key       VARCHAR(36) REFERENCES");
    }

    // ────────────────────────────────────────────────────────────
    // 実測で見つかった落とし穴（2026-09-04、PostgreSQL 15 で確認）
    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("🔴 突き合わせに使う鍵は CHAR ではなく VARCHAR（CHAR は空白で埋めて返す）")
    void matchingKeysAreVarcharSoTheyDoNotComeBackPadded() {
        String code = codeOnly();
        for (String column : List.of("event_key", "track_key", "snapshot_key", "source_event_key")) {
            assertThat(code)
                    .as(column + " が CHAR(36) だと、36 文字ちょうどの UUID 以外は空白で埋められて返る。"
                            + "SQL の比較は末尾空白を無視するので **DB の中では正しく見え、"
                            + "Java へ出た瞬間に一致しなくなる**（track_key は Map の鍵にもなる）")
                    .doesNotContainPattern(Pattern.compile(column + "\\s+CHAR\\(36\\)"));
            assertThat(code).as(column + " は VARCHAR(36) であること")
                    .containsPattern(Pattern.compile(column + "\\s+VARCHAR\\(36\\)"));
        }
        assertThat(code)
                .as("【陽性対照】sha256 は CHAR(64) のまま（16 進で常に厳密に 64 文字・V73/V74 と同じ）。"
                        + "これが落ちたら上の『CHAR が無い』も測れていない")
                .containsPattern(Pattern.compile("sha256\\s+CHAR\\(64\\)"));
    }

    @Test
    @DisplayName("🔴 時刻列に DB DEFAULT を置かない（RDS は UTC・JVM は JST で 9 時間ずれる）")
    void timestampColumnsHaveNoDatabaseDefault() {
        assertThat(codeOnly())
                .as("DB の now() は RDS のタイムゾーン（UTC）で入るので、"
                        + "アプリが書いた JST の行と 9 時間ずれた値が同じ表に同居する。"
                        + "V68/V73/V74 と同じくアプリ側で明示的に入れる")
                .doesNotContainPattern(Pattern.compile(
                        "(created_at|updated_at|received_at|last_seen_at)[^,\\n]*DEFAULT"));
    }

    // ────────────────────────────────────────────────────────────
    // 外部キーの代わりに整合を持つ CHECK
    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("未決のイベントに顧客が付いていない・決まったイベントに顧客が居る（FK の代役）")
    void resolutionAndCustomerStayConsistent() {
        String body = tableBody("yard_vehicle_events");
        assertThat(body).as("OPEN なのに顧客が付いている行を DB が拒む")
                .contains("ck_yard_vehicle_events_open_has_no_customer");
        assertThat(body).as("確定なのに顧客が居ない行を DB が拒む")
                .contains("ck_yard_vehicle_events_decided_has_customer");
        assertThat(body).as("同じイベントを 2 回受け取っても 2 枚にしない（冪等キー）")
                .contains("UNIQUE (event_key)");
    }

    @Test
    @DisplayName("窓口（COUNTER）の区画を先に許してある — D-2 で CHECK を作り直さなくてよい")
    void counterZoneIsAllowedUpFront() {
        assertThat(tableBody("yard_agent_heartbeat"))
                .as("後から CHECK を差し替えると、V76 のときのように"
                        + "既存の値を 1 つでも書き写し忘れた瞬間に本番が静かに壊れる")
                .contains("'COUNTER'");
    }

    // ────────────────────────────────────────────────────────────
    // helpers
    // ────────────────────────────────────────────────────────────

    /** {@code CREATE TABLE <name> (} から対応する {@code );} までを切り出す（コメント除去済み） */
    private String tableBody(String table) {
        String code = codeOnly();
        int start = code.indexOf("CREATE TABLE " + table + " (");
        assertThat(start).as("CREATE TABLE " + table + " が見つかること").isNotNegative();
        int end = code.indexOf("\n);", start);
        assertThat(end).as(table + " の閉じ括弧が見つかること").isGreaterThan(start);
        return code.substring(start, end);
    }

    private int countOccurrences(String haystack, String needle) {
        Matcher m = Pattern.compile(Pattern.quote(needle)).matcher(haystack);
        int n = 0;
        while (m.find()) {
            n++;
        }
        return n;
    }
}
