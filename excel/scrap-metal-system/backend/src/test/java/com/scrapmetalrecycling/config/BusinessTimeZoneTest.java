package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * テスト JVM が<b>本番と同じ業務時間帯</b>で走っていることを毎回確かめる。
 *
 * <p>本番は {@code ScrapMetalApplication.main()} が
 * {@code TimeZone.setDefault(JstBusinessDate.ZONE)} を実行してから Spring を起動する。
 * ところが {@code @SpringBootTest} は main() を通らないので、何もしなければテスト JVM は
 * <b>OS の時間帯のまま</b>になる。本番コードには時間帯を書かない {@code LocalDate.now()} /
 * {@code LocalDateTime.now()} が多数あり、それらは既定時間帯に丸ごと依存している ——
 * つまり既定がズレたテストは<b>本番とは違う挙動を検証している</b>。</p>
 *
 * <p>実際に事故になった。GitHub Actions は UTC で走るので、<b>JST 00:00〜09:00 に
 * 流れた便だけ</b>本番コードの「今日」が 1 日前を指し、
 * {@code CashBusinessOrderHandoverPostgresIntegrationTest} の締め守衛が素通りした
 * （2026-09-15 から CI が赤）。守衛を抜けた伝票が実際に作られて採番を消費し、
 * 後続テストが予約していた伝票番号と衝突する二次被害まで出ている。</p>
 *
 * <p>手当ては pom.xml の surefire {@code <argLine>${test.jvm.args}</argLine>}
 * （既定 {@code -Duser.timezone=Asia/Tokyo}）。この護りはそれが生きているかを見る。
 * なお<b>本命は業務日をゾーン明示で決めること</b>（{@code now(JstBusinessDate.ZONE)}）で、
 * こちらは二の矢 —— どちらも外さないこと。</p>
 *
 * <p>⚠️ <b>{@code TZ=UTC} では反証にならない</b> —— argLine が常に JST を強制するので、
 * OS の時間帯を変えてもこのテストは緑のままになる（2026-09-16 実測）。手元で赤を見たいときは
 * property を上書きする:
 * {@code mvn -Dtest=BusinessTimeZoneTest -Dtest.jvm.args="-Duser.timezone=Etc/GMT+12" test}
 * （実測で failures=1 になることを確認済み）。</p>
 */
@DisplayName("テスト JVM は本番と同じ業務時間帯（JST）で走る")
class BusinessTimeZoneTest {

    @Test
    @DisplayName("既定時間帯が JstBusinessDate.ZONE と同じ振る舞いをする")
    void defaultTimeZoneMatchesTheProductionBusinessZone() {
        assertThat(TimeZone.getDefault().toZoneId().getRules())
                .as("テスト JVM の既定時間帯が本番（%s）と違う。実際は %s —— "
                                + "pom.xml surefire の -Duser.timezone=Asia/Tokyo が外れていないか",
                        JstBusinessDate.ZONE, TimeZone.getDefault().getID())
                .isEqualTo(JstBusinessDate.ZONE.getRules());
    }
}
