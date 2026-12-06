package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 来場ナンバー読み取りの「今日」と書き込む時刻は、JVM の既定時間帯ではなく JST で決める（監査 11-13 04-db-time ①）。
 *
 * <p>本番は {@code main()} の {@code TimeZone.setDefault(Asia/Tokyo)} で JST になっているが、
 * それは覆い隠しているだけ。既定が JST でない JVM（UTC の CI など）では、素の {@code LocalDate.now()} が
 * 日本時間 00:00〜09:00 に<b>前日</b>を指し、費用の歯止め（1 日の上限）を 2 日分で数える。
 * 素の {@code LocalDateTime.now()} で書いた {@code read_at} は、JST で書く他の列と 9 時間ずれる。</p>
 *
 * <p>UTC だけだと日付のずれは JST 00:00〜09:00 にしか出ない。そこで <b>GMT-18:00</b> でも走らせる。
 * JST から 27 時間ずれるので、いつ走らせても日付が必ず違い、素の now を確実に赤くする。</p>
 */
@DisplayName("来場ナンバー読み取りの今日と時刻は JST で決める")
class YardVehicleReadServiceTimeZoneTest {

    /** SQL と引数だけ覚える偽物。DB には触らない。 */
    static final class RecordingJdbc extends JdbcTemplate {
        final List<String> updateSql = new ArrayList<>();
        final List<Object[]> updateArgs = new ArrayList<>();
        Object[] countArgs;

        @Override
        public int update(String sql, Object... args) {
            updateSql.add(sql);
            updateArgs.add(args);
            return 0;
        }

        @Override
        public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
            countArgs = args;
            return requiredType.cast(0);
        }

        @Override
        public <T> List<T> queryForList(String sql, Class<T> elementType, Object... args) {
            return List.of();
        }

        @Override
        public <T> T query(String sql, ResultSetExtractor<T> rse, Object... args) {
            throw new IllegalStateException("DB に届かない");
        }
    }

    private static YardVehicleReadService service(RecordingJdbc jdbc) {
        return new YardVehicleReadService(jdbc, mock(YardPlateReader.class), Runnable::run,
                mock(YardArrivalHub.class), true, 1500, "");
    }

    /** 引数の中の LocalDateTime が、いまの JST から数秒以内であること。 */
    private static void assertJstNow(Object value, String what) {
        assertThat(value).as(what + " が LocalDateTime で渡っていること").isInstanceOf(LocalDateTime.class);
        Duration gap = Duration.between(JstBusinessDate.now(), (LocalDateTime) value).abs();
        assertThat(gap)
                .as(what + " が JST の今から %s ずれている —— 素の LocalDateTime.now() は既定時間帯を読む", gap)
                .isLessThan(Duration.ofSeconds(30));
    }

    @ParameterizedTest(name = "既定時間帯 = {0}")
    @ValueSource(strings = {"UTC", "GMT-18:00"})
    @DisplayName("既定時間帯が JST でなくても、今日の上限・閉じた時刻・掃除の基準時刻は JST")
    void readsTodayAndWrittenTimesUseJst(String defaultZone) {
        TimeZone original = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone(defaultZone));
            Instant instant = Instant.now();
            // 陽性対照: 既定の差し替えが本当に効いている（効いていなければ下の断言は空振り）
            assertThat(ZoneId.systemDefault().getRules().getOffset(instant))
                    .as("既定時間帯が JST のまま —— TimeZone.setDefault が効いていない")
                    .isNotEqualTo(JstBusinessDate.ZONE.getRules().getOffset(instant));

            RecordingJdbc jdbc = new RecordingJdbc();
            YardVehicleReadService svc = service(jdbc);

            // ① 費用の歯止め: 「今日」の始まりは JST の 0 時（日付の境目で走っても前後どちらかに一致）
            LocalDateTime before = JstBusinessDate.today().atStartOfDay();
            svc.readsToday();
            LocalDateTime after = JstBusinessDate.today().atStartOfDay();
            assertThat(jdbc.countArgs).as("件数の問い合わせが走ったこと").isNotNull().hasSize(1);
            assertThat(jdbc.countArgs[0])
                    .as("上限を数える「今日」が JST の今日でない —— 既定時間帯 %s で前日／翌日を数えている", defaultZone)
                    .isIn(before, after);

            // ② 読み取りが落ちて閉じる時の read_at
            svc.run(42L);
            int closeAt = jdbc.updateSql.size() - 1;
            assertThat(jdbc.updateSql.get(closeAt)).as("FAILED で閉じる更新が走ったこと").contains("read_at = ?");
            assertJstNow(jdbc.updateArgs.get(closeAt)[2], "閉じた時刻 read_at");

            // ③ 掃除: 取りこぼしを閉じる時刻と、古さの基準
            svc.recoverStalled();
            int sweep = jdbc.updateSql.size() - 1;
            assertThat(jdbc.updateSql.get(sweep)).as("掃除の更新が走ったこと").contains("SKIPPED");
            assertJstNow(jdbc.updateArgs.get(sweep)[0], "掃除で閉じた時刻 read_at");

            // ④ 画像の期限: 基準の今は JST（7 日前・15 分前を JST の今から引く）
            svc.purge();
            Object[] purgeOld = jdbc.updateArgs.get(jdbc.updateArgs.size() - 2);
            Object[] purgeUnread = jdbc.updateArgs.get(jdbc.updateArgs.size() - 1);
            assertJstNow(((LocalDateTime) purgeOld[0]).plusDays(YardVehicleReadService.KEEP_PLATE_DAYS),
                    "小図の期限の基準時刻");
            assertJstNow(((LocalDateTime) purgeUnread[0]).plusMinutes(YardVehicleReadService.KEEP_UNREAD_MINUTES),
                    "原図の期限の基準時刻");
        } finally {
            TimeZone.setDefault(original);
        }
    }

    /**
     * 書く側と比べる側は同じ時計で（Codex P2 #1640）。受け取り（YardVehicleEventService.ingest）が素の now で
     * received_at・画像の created_at を書き、掃除と期限だけ JST にすると、非 JST の JVM では受け取った直後の
     * イベントが 9 時間前に見え、読む前に SKIPPED へ閉じられ・画像が早く消える。だから 2 つのファイルを一緒に守る。
     */
    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"YardVehicleReadService", "YardVehicleEventService"})
    @DisplayName("来場イベントを書く側・比べる側のどちらにも素の now() が無い（読み取り成功の read_at など、上で通らない経路も含めて）")
    void noBareNowInTheFile(String className) throws Exception {
        String code = Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/service/" + className + ".java"),
                StandardCharsets.UTF_8).replaceAll("/\\*(?s).*?\\*/", "").replaceAll("//[^\n]*", "");
        assertThat(code).as("陽性対照: 本体を読めていること").contains("class " + className).contains("yard_vehicle_event");
        assertThat(code)
                .as("%s: 素の LocalDate.now() / LocalDateTime.now() は既定時間帯を読む —— JstBusinessDate を使うこと", className)
                .doesNotContain("LocalDate.now()")
                .doesNotContain("LocalDateTime.now()");
    }
}
