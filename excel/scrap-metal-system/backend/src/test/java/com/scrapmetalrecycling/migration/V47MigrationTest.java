package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V47: ナンバーの地名の埋め合わせ。V44MigrationTest と同じ流儀 —— DB に繋がず SQL 原文を固定する。
 *
 * <p><b>チェーンが実際に走ることは {@code FlywayUpgradePathIntegrationTest} が実 DB で見ている</b>
 * （clean-room で V1〜V47 を通し、V41/V43 からの差分適用も確認する）。
 * ここで固定するのは、そちらでは見えない<b>「この SQL が何を約束しているか」</b>の方。</p>
 *
 * <p>約束したのは 4 つ。どれも破ると本番の顧客データに静かな被害が出る:</p>
 * <ol>
 *   <li><b>`region` にしか書かない。</b> `plate_region` は一意索引 `uk_customer_plate_full` の構成列で、
 *       そちらを触ると同名・同車号の行と衝突して保存が 500 になり得る</li>
 *   <li><b>対象は「region が空で plate_region に地名がある」行だけ。</b>
 *       条件を緩めると、既に入っている地名を上書きして消す</li>
 *   <li><b>`updated_at` を触らない。</b> これは利用者の編集ではなく系側の埋め戻しで、
 *       更新日時を汚すと「最近直した客」の見え方が狂う</li>
 *   <li><b>id を直書きしない。</b> ミラーと本番で行が違うので、条件式でなければ的を外す</li>
 * </ol>
 */
@DisplayName("V47マイグレーション: ナンバーの地名を絞り込みから見える列へ写す")
class V47MigrationTest {

    private static final String PATH = "/db/migration/V47__backfill_customer_region_from_plate_region.sql";

    private String migration() {
        try (InputStream in = getClass().getResourceAsStream(PATH)) {
            assertThat(in).as(PATH + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    /** コメントを落としてから見る（注意書きに書いた語で判定が狂わないように） */
    private String sqlOnly() {
        return migration().replaceAll("(?m)^\\s*--.*$", "");
    }

    @Test
    @DisplayName("customers.region だけを更新する — 一意索引の構成列 plate_region は読むだけ")
    void writesOnlyRegion() {
        String sql = sqlOnly();
        assertThat(Pattern.compile("UPDATE\\s+customers", Pattern.CASE_INSENSITIVE).matcher(sql).find())
                .as("customers を更新する").isTrue();
        assertThat(Pattern.compile("SET\\s+region\\s*=\\s*plate_region", Pattern.CASE_INSENSITIVE)
                .matcher(sql).find())
                .as("region ← plate_region の 1 列だけ").isTrue();
        // SET 句に plate_region を書かない。書くと uk_customer_plate_full に当たり得る
        assertThat(Pattern.compile("SET[\\s\\S]*?plate_region\\s*=", Pattern.CASE_INSENSITIVE)
                .matcher(sql).find())
                .as("plate_region を書き換えていない").isFalse();
    }

    @Test
    @DisplayName("対象は「region が空 かつ plate_region に地名あり」— 既存の地名を上書きしない")
    void onlyFillsTheEmptySide() {
        String sql = sqlOnly();
        assertThat(Pattern.compile("COALESCE\\s*\\(\\s*plate_region[\\s\\S]*?<>\\s*''", Pattern.CASE_INSENSITIVE)
                .matcher(sql).find())
                .as("plate_region が空でない行だけ").isTrue();
        assertThat(Pattern.compile("COALESCE\\s*\\(\\s*region[\\s\\S]*?=\\s*''", Pattern.CASE_INSENSITIVE)
                .matcher(sql).find())
                .as("region が空の行だけ").isTrue();
        // この 2 条件が「冪等」の根拠でもある — 走ったあと region は非空になるので 2 回目は 0 行
    }

    @Test
    @DisplayName("updated_at を触らない — 系側の埋め戻しで、利用者の編集ではない")
    void doesNotTouchUpdatedAt() {
        assertThat(sqlOnly().toLowerCase()).doesNotContain("updated_at");
    }

    @Test
    @DisplayName("id を直書きしない — ミラーと本番で行が違うので条件式でなければ的を外す")
    void noHardcodedIds() {
        String sql = sqlOnly();
        assertThat(Pattern.compile("\\bid\\s+IN\\s*\\(", Pattern.CASE_INSENSITIVE).matcher(sql).find())
                .as("id IN (...) を使っていない").isFalse();
        assertThat(Pattern.compile("\\bid\\s*=\\s*\\d+").matcher(sql).find())
                .as("id = 数値 を使っていない").isFalse();
    }

    @Test
    @DisplayName("DDL を含まない — これはデータの埋め戻しであって構造は変えない")
    void containsNoDdl() {
        String sql = sqlOnly().toUpperCase();
        assertThat(sql).doesNotContain("CREATE TABLE");
        assertThat(sql).doesNotContain("ALTER TABLE");
        assertThat(sql).doesNotContain("DROP ");
    }

    @Test
    @DisplayName("なぜこの埋め戻しが要るのかが SQL に書いてある — 番号だけ残って理由が消えないように")
    void carriesItsOwnReason() {
        String raw = migration();
        assertThat(raw).contains("plate_region");
        assertThat(raw).contains("uk_customer_plate_full");   // 触らない理由
        assertThat(raw).contains("冪等");
        assertThat(raw.length()).as("説明が痩せていない").isGreaterThan(600);
    }
}
