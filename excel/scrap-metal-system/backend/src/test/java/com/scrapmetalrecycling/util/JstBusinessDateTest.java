package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 日本の業務日への変換（契約が名指しする「UTC で日付を切って 1 日少なくなる」事故の防止）。
 *
 * <p>この事故は難しいコードでは起きない。{@code toLocalDate()} を素直に呼ぶだけで起きる。
 * だから境界の刻をひとつずつ固定する。</p>
 */
@DisplayName("JST 業務日: UTC/JST の日跨ぎで 1 日ずれない")
class JstBusinessDateTest {

    @Test
    @DisplayName("UTC 表記で受け取っても日本の暦日で数える（1/1 16:00Z は JST の 1/2）")
    void utcInstantIsCountedOnTheJapaneseCalendar() {
        OffsetDateTime utc = OffsetDateTime.of(2030, 1, 1, 16, 0, 0, 0, ZoneOffset.UTC);

        assertThat(utc.toLocalDate())
                .as("素直に toLocalDate() を呼ぶと 1/1 —— これが契約の言う「1 日少ない」")
                .isEqualTo(LocalDate.of(2030, 1, 1));
        assertThat(JstBusinessDate.of(utc))
                .as("業務日は 1/2")
                .isEqualTo(LocalDate.of(2030, 1, 2));
    }

    @Test
    @DisplayName("JST 00:00 ちょうど / 23:59:59 はどちらもその日（両端を含む）")
    void jstDayBoundariesAreInclusive() {
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-02T00:00:00+09:00")))
                .isEqualTo(LocalDate.of(2030, 1, 2));
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-02T23:59:59+09:00")))
                .isEqualTo(LocalDate.of(2030, 1, 2));
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-03T00:00:00+09:00")))
                .isEqualTo(LocalDate.of(2030, 1, 3));
    }

    @Test
    @DisplayName("JST の直前・直後（14:59:59Z / 15:00:00Z）で日が変わる")
    void theSwitchHappensAt1500Utc() {
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-01T14:59:59Z")))
                .isEqualTo(LocalDate.of(2030, 1, 1));
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-01T15:00:00Z")))
                .isEqualTo(LocalDate.of(2030, 1, 2));
    }

    @Test
    @DisplayName("年跨ぎでも同じ（12/31 15:00Z は翌年 1/1）")
    void yearBoundary() {
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2029-12-31T15:00:00Z")))
                .isEqualTo(LocalDate.of(2030, 1, 1));
    }

    @Test
    @DisplayName("別のオフセット（+05:30 等）で来ても日本の暦日で数える")
    void otherOffsetsAreNormalised() {
        assertThat(JstBusinessDate.of(OffsetDateTime.parse("2030-01-01T21:00:00+05:30")))
                .as("+05:30 の 1/1 21:00 = UTC 15:30 = JST 1/2 00:30")
                .isEqualTo(LocalDate.of(2030, 1, 2));
    }

    @Test
    @DisplayName("wire に載せる形は JST のオフセット表記に揃う（金様と同じバイトにするため）")
    void wireFormatIsJstOffset() {
        assertThat(JstBusinessDate.toWire(OffsetDateTime.parse("2030-01-01T23:00:00Z")))
                .isEqualTo("2030-01-02T08:00:00+09:00");
        assertThat(JstBusinessDate.toWire(LocalDate.of(2030, 1, 2))).isEqualTo("2030-01-02");
    }

    @Test
    @DisplayName("正式 publication: 18 項の生効日は effectiveAt の業務日と<b>全等</b>、期限はその日以降")
    void publicationItemDateRule() {
        OffsetDateTime effectiveAt = OffsetDateTime.parse("2030-01-01T23:00:00Z");   // JST 1/2 08:00
        LocalDate jstDay = LocalDate.of(2030, 1, 2);

        assertThat(JstBusinessDate.isValidPublicationItemDate(effectiveAt, jstDay, jstDay)).isTrue();
        assertThat(JstBusinessDate.isValidPublicationItemDate(effectiveAt, jstDay, jstDay.plusDays(29))).isTrue();

        assertThat(JstBusinessDate.isValidPublicationItemDate(effectiveAt, jstDay.minusDays(1), jstDay))
                .as("UTC 側の日付を入れてしまった場合（1 日少ない）").isFalse();
        assertThat(JstBusinessDate.isValidPublicationItemDate(effectiveAt, jstDay.plusDays(1), jstDay.plusDays(1)))
                .as("未来日").isFalse();
        assertThat(JstBusinessDate.isValidPublicationItemDate(effectiveAt, jstDay, jstDay.minusDays(1)))
                .as("期限が生効日より前").isFalse();
    }

    @Test
    @DisplayName("shadow: 生成日と全等、かつ<b>生成した日にまだ期限切れでない</b>")
    void shadowItemDateRule() {
        OffsetDateTime generatedAt = OffsetDateTime.parse("2030-01-02T08:00:00+09:00");
        LocalDate jstDay = LocalDate.of(2030, 1, 2);

        assertThat(JstBusinessDate.isValidShadowItemDate(generatedAt, jstDay, jstDay)).isTrue();
        assertThat(JstBusinessDate.isValidShadowItemDate(generatedAt, jstDay, jstDay.minusDays(1)))
                .as("生成した日に既に期限切れ —— readiness に数えてはいけない").isFalse();
        assertThat(JstBusinessDate.isValidShadowItemDate(generatedAt, jstDay.plusDays(1), jstDay.plusDays(5)))
                .as("未来生効の候補").isFalse();
    }

    @Test
    @DisplayName("公開 snapshot: 区間内は active、期限超過は expired、未生効は snapshot ごと不正")
    void publicSnapshotState() {
        LocalDate eff = LocalDate.of(2030, 1, 2);
        LocalDate until = LocalDate.of(2030, 1, 31);

        assertThat(JstBusinessDate.priceStateAt(OffsetDateTime.parse("2030-01-02T00:00:00+09:00"), eff, until))
                .isEqualTo(JstBusinessDate.PriceState.ACTIVE);
        assertThat(JstBusinessDate.priceStateAt(OffsetDateTime.parse("2030-01-31T23:59:59+09:00"), eff, until))
                .as("期限日の当日はまだ active").isEqualTo(JstBusinessDate.PriceState.ACTIVE);
        assertThat(JstBusinessDate.priceStateAt(OffsetDateTime.parse("2030-02-01T00:00:00+09:00"), eff, until))
                .isEqualTo(JstBusinessDate.PriceState.EXPIRED);

        assertThatThrownBy(() -> JstBusinessDate.priceStateAt(
                OffsetDateTime.parse("2030-01-01T23:00:00+09:00"), eff, until))
                .as("まだ生効していない項目は scheduled ではなく<b>不正</b>")
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("公開 snapshot の観測が UTC 表記でも、日本の暦日で判定する")
    void publicSnapshotUsesJapaneseCalendarToo() {
        LocalDate eff = LocalDate.of(2030, 1, 2);
        LocalDate until = LocalDate.of(2030, 1, 31);
        // UTC 1/1 15:00 = JST 1/2 00:00 —— 素直に UTC 日付を見ると「未生効」で落ちてしまう
        assertThat(JstBusinessDate.priceStateAt(OffsetDateTime.parse("2030-01-01T15:00:00Z"), eff, until))
                .isEqualTo(JstBusinessDate.PriceState.ACTIVE);
    }

    /**
     * {@code today()} / {@code now()} が<b>既定時間帯を読まない</b>ことを見る。
     *
     * <p>既定を JST から 21 時間ずらして（Etc/GMT+12 は UTC-12）、素の {@code LocalDate.now()} と
     * 答えが割れる瞬間があることと、割れたときに JST 側が正しいことを確かめる。
     * 既定を書き換えるので必ず finally で戻す（surefire は逐次実行）。</p>
     */
    @Test
    @DisplayName("today()/now() は既定時間帯がズレていても日本の業務日を返す")
    void todayIgnoresTheDefaultTimeZone() {
        TimeZone original = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Etc/GMT+12"));

            Instant instant = Instant.now();
            assertThat(JstBusinessDate.today())
                    .as("today() が既定時間帯（%s）を読んでしまっている", TimeZone.getDefault().getID())
                    .isEqualTo(instant.atZone(ZoneId.of("Asia/Tokyo")).toLocalDate());
            assertThat(JstBusinessDate.now().toLocalDate())
                    .as("now() が既定時間帯を読んでしまっている")
                    .isEqualTo(JstBusinessDate.today());

            // 時刻まで見る。日付だけだと JST 21:00〜24:00 の 3 時間は UTC-12 と同じ日になり、
            // 素の now に戻しても赤くならない窓ができてしまう（オフセット差 21 時間）。
            assertThat(JstBusinessDate.now().getHour())
                    .as("now() の時刻が日本時間になっていない")
                    .isEqualTo(instant.atZone(ZoneId.of("Asia/Tokyo")).getHour());

            // 陽性対照: 既定の差し替えが本当に効いていること（効いていなければ上の断言は空振り）
            assertThat(ZoneId.systemDefault().getRules().getOffset(instant))
                    .as("既定時間帯が JST のまま —— TimeZone.setDefault が効いていない")
                    .isNotEqualTo(JstBusinessDate.ZONE.getRules().getOffset(instant));
        } finally {
            TimeZone.setDefault(original);
        }
    }
}
