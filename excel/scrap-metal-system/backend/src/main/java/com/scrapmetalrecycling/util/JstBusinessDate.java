package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;

/**
 * 「瞬間」から「日本の業務日」への変換を行う<b>唯一の場所</b>。
 *
 * <h2>なぜ 1 箇所に閉じるのか</h2>
 * <p>契約が名指しで警告している事故がこれ:
 * 「日付は日本の業務日として扱い、UTC で先に日付を切って 1 日少なくしてはならない」。
 * 実際、官网側の既存 helper には「JST を UTC に直してから日付を取る」経路があり、
 * 切源阻断項として挙がっている。</p>
 *
 * <p>同じ間違いは「うっかり {@code toLocalDate()} を呼ぶ」だけで起きる。
 * {@code OffsetDateTime.toLocalDate()} は<b>その OffsetDateTime のオフセット上の日付</b>を返すので、
 * UTC で受け取った {@code 2030-01-01T16:00Z}（＝JST 2030-01-02 01:00）は
 * {@code 2030-01-01} になる —— 1 日ずれる。だから変換をここに集め、
 * 呼ぶ側に {@code toLocalDate()} を書かせない。</p>
 *
 * <h2>契約が要求している 3 つの規則</h2>
 * <ul>
 *   <li>正式 publication: 18 項の {@code effectiveDate} が全て
 *       {@code effectiveAt} の JST 業務日と<b>等しい</b>。{@code validUntil} はその日以降</li>
 *   <li>shadow 候補: 18 項の {@code effectiveDate} が全て
 *       {@code generatedAt} の JST 業務日と等しく、その日に<b>まだ期限切れでない</b></li>
 *   <li>公開 snapshot: {@code observedAt} の JST 日付が生效日より前であってはならない。
 *       区間内なら {@code active}、{@code validUntil} を過ぎていれば {@code expired}</li>
 * </ul>
 */
public final class JstBusinessDate {

    public static final ZoneId ZONE = ZoneId.of("Asia/Tokyo");

    /** wire の date-time はオフセット付き（金様は {@code 2030-01-02T08:00:00+09:00}） */
    public static final DateTimeFormatter WIRE_DATE_TIME = DateTimeFormatter.ISO_OFFSET_DATE_TIME;
    public static final DateTimeFormatter WIRE_DATE = DateTimeFormatter.ISO_LOCAL_DATE;

    private JstBusinessDate() {
    }

    /**
     * 業務日としての「今日」。
     *
     * <p><b>{@code LocalDate.now()} を業務判断に使ってはいけない。</b> 引数なしの now は
     * JVM の既定時間帯を読むので、既定が JST でない環境（CI の UTC、UTC の本番サーバ）では
     * 日本時間 00:00〜09:00 のあいだ<b>前日</b>を指す。締め・延滞・当日集計のような
     * 「どの営業日か」を決める判断は、必ずここを通してゾーンを明示する。</p>
     *
     * <p>{@code ScrapMetalApplication.main()} の {@code TimeZone.setDefault} と
     * pom.xml surefire の {@code -Duser.timezone=Asia/Tokyo} は<b>二の矢</b>であって、
     * これの代わりにはならない（{@code BusinessTimeZoneTest} の説明も参照）。</p>
     */
    public static LocalDate today() {
        return LocalDate.now(ZONE);
    }

    /**
     * 業務時間帯での「今」。{@link #today()} と同じ理由で、
     * 業務日の比較に使う現在時刻は引数なしの {@code LocalDateTime.now()} ではなくこちらを使う。
     */
    public static LocalDateTime now() {
        return LocalDateTime.now(ZONE);
    }

    /**
     * 瞬間の日本業務日。
     *
     * <p><b>{@code instant.toLocalDate()} を呼んではいけない。</b> 受け取った瞬間が
     * どのオフセットで表現されていても、必ず Asia/Tokyo に直してから日付を取る。</p>
     */
    public static LocalDate of(OffsetDateTime instant) {
        if (instant == null) throw new IllegalArgumentException("瞬間が null");
        return instant.atZoneSameInstant(ZONE).toLocalDate();
    }

    public static LocalDate of(ZonedDateTime instant) {
        if (instant == null) throw new IllegalArgumentException("瞬間が null");
        return instant.withZoneSameInstant(ZONE).toLocalDate();
    }

    /** wire に載せる形（JST のオフセット表記に揃える）。金様と同じバイトにするために要る */
    public static String toWire(OffsetDateTime instant) {
        return instant.atZoneSameInstant(ZONE).toOffsetDateTime().format(WIRE_DATE_TIME);
    }

    public static String toWire(LocalDate date) {
        return date.format(WIRE_DATE);
    }

    /**
     * 正式 publication の日付規則を満たすか。
     *
     * @param effectiveAt    publication の生効時点
     * @param effectiveDate  その項目の生効日
     * @param validUntil     その項目の有効期限
     */
    public static boolean isValidPublicationItemDate(OffsetDateTime effectiveAt,
                                                     LocalDate effectiveDate,
                                                     LocalDate validUntil) {
        LocalDate businessDay = of(effectiveAt);
        return businessDay.equals(effectiveDate) && !validUntil.isBefore(businessDay);
    }

    /**
     * shadow 候補の日付規則を満たすか。生成した日に既に期限切れの候補は
     * readiness に数えてはいけない（契約 §6）。
     */
    public static boolean isValidShadowItemDate(OffsetDateTime generatedAt,
                                                LocalDate effectiveDate,
                                                LocalDate validUntil) {
        LocalDate businessDay = of(generatedAt);
        return businessDay.equals(effectiveDate) && !businessDay.isAfter(validUntil);
    }

    /** 公開 snapshot の状態。まだ生効していない項目は snapshot ごと不正なので、ここには来ない */
    public static PriceState priceStateAt(OffsetDateTime observedAt,
                                          LocalDate effectiveDate,
                                          LocalDate validUntil) {
        LocalDate observed = of(observedAt);
        if (observed.isBefore(effectiveDate)) {
            throw new IllegalArgumentException(
                    "まだ生効していない項目が公開 snapshot に載っている（観測 " + observed
                            + " < 生効 " + effectiveDate + "）");
        }
        return observed.isAfter(validUntil) ? PriceState.EXPIRED : PriceState.ACTIVE;
    }

    /** 契約は scheduled を持たない（未生効は snapshot ごと不正） */
    public enum PriceState {
        ACTIVE("active"),
        EXPIRED("expired");

        private final String wire;

        PriceState(String wire) {
            this.wire = wire;
        }

        public String wire() {
            return wire;
        }
    }
}
