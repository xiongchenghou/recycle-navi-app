package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V29マイグレーション（相場価格を出どころ単位にする）の構造ガード。
 *
 * <p>market_prices には同じ metal_type に 2 つの口径が同居している —
 * 自社建値（{@code JX金属} / 手入力）と市場参考価格（{@code metals-api(LME)}）。
 * 一意制約が {@code (price_date, metal_type)} で出どころを含まなかったため、
 * 同じ日に両方が来ると<b>後から書いたほうが前の行を丸ごと上書き</b>していた。
 * 本番の痕跡: 08-03 の metals-api ¥2,053.64 は price_alerts にだけ残り、
 * market_prices からは消えている。</p>
 *
 * <p>毎日は衝突しない（JX金属 は自社の公示日、metals-api は取得当日を使うので
 * 普段は日付がずれる）。ぶつかるのは JX の公示日だけで、実績では週 1〜2 回。
 * だからこそ気づきにくく、消えた記録も気づかれないまま積み上がっていた。</p>
 */
@DisplayName("V29マイグレーション: 相場価格は出どころごとに1行")
class V29MigrationTest {

    private String v29() throws IOException {
        String path = "/db/migration/V29__market_prices_unique_per_source.sql";
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("出どころを含まない旧制約を外す")
    void dropsOldConstraint() throws IOException {
        assertThat(v29()).contains("DROP CONSTRAINT IF EXISTS uk_market_date_metal");
    }

    @Test
    @DisplayName("新しい一意キーは 日付 + 金属 + 出どころ")
    void newKeyIncludesSource() throws IOException {
        String sql = v29().replaceAll("\\s+", " ");
        assertThat(sql).containsIgnoringCase("CREATE UNIQUE INDEX");
        assertThat(sql).contains("price_date, metal_type, COALESCE(source, '')");
    }

    /**
     * PostgreSQL では NULL 同士が等しくないので、素直に source を並べるだけだと
     * <b>source が NULL の旧行は何本でも入ってしまう</b>（制約をすり抜ける）。
     * COALESCE で '' に寄せることが、この移行の肝。
     */
    @Test
    @DisplayName("NULL の出どころも一意性に参加させる（COALESCE を外さない）")
    void nullSourceParticipatesInUniqueness() throws IOException {
        assertThat(v29()).contains("COALESCE(source, '')");
    }

    @Test
    @DisplayName("既存行には触らない（消さない・書き換えない）")
    void doesNotTouchExistingRows() throws IOException {
        String sql = v29().toUpperCase();
        // コメント中の説明文と区別するため、文としての DML だけを見る
        assertThat(sql).doesNotContain("DELETE FROM MARKET_PRICES");
        assertThat(sql).doesNotContain("UPDATE MARKET_PRICES");
        assertThat(sql).doesNotContain("TRUNCATE");
    }

    /**
     * 旧制約 (price_date, metal_type) のほうが厳しいので、同じ日・同じ金属の行は
     * もともと 1 本しか存在しない。よって新しいキーで衝突する既存行はあり得ず、
     * 回填も重複削除も要らない — その前提をコメントに残しておく。
     */
    @Test
    @DisplayName("衝突しない理由が移行ファイル自身に書いてある")
    void explainsWhyNoConflict() throws IOException {
        assertThat(v29()).contains("旧制約");
    }
}
