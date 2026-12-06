package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.config.DataInitializer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V31マイグレーション（タイヤを「アルミ」から外す）と、それが打ち消されないことのガード。
 *
 * <p>V30 は タイヤの {@code market_metal_type} を NULL にしたが、<b>本番では戻っていた</b>。
 * Flyway は正常に適用されており、原因は起動処理の側だった:</p>
 *
 * <pre>
 * Flyway V30      → タイヤを NULL にする
 * DataInitializer → NULL を見つけて ALUMINUM / 85 を埋め戻す   ← 同じ起動の数秒後
 *
 * backfillMetalType: uw.eq("category", cat).isNull("market_metal_type").set(...)
 * </pre>
 *
 * <p><b>isNull ガードがあるため「NULL にする」変更だけが打ち消される</b>。
 * 同じ V30 でも真鍮・砲金を COPPER にした側は非 NULL なので生き残った。
 * トランザクション内で流して ROLLBACK する検証では後端の起動を挟まないので、
 * この打ち消しは構造的に見えない — 実際に見つけたのは本番で API を叩いた別窓だった。</p>
 */
@DisplayName("V31マイグレーション: タイヤはアルミではない")
class V31MigrationTest {

    private String v31() throws IOException {
        String path = "/db/migration/V31__tire_category_not_aluminum.sql";
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("タイヤを埋め戻し対象のカテゴリから外す（未分類へ）")
    void movesTiresOutOfAluminumCategory() throws IOException {
        String sql = v31().replaceAll("\\s+", " ");
        assertThat(sql).contains("SET category = '未分類'");
        assertThat(sql).contains("market_metal_type = NULL");
        assertThat(sql).contains("タイヤ大(16インチ以上)");
    }

    /**
     * ここが本体。<b>「未分類」が埋め戻しの対象カテゴリに入った瞬間、V31 は無効になる</b>。
     * カテゴリ名を足すのは 1 行なので、うっかり追加されうる。
     */
    @Test
    @DisplayName("「未分類」は埋め戻しの対象カテゴリに入っていない（入れたら V31 が無効になる）")
    void untypedCategoryIsNotBackfilled() throws IOException {
        String src = Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/config/DataInitializer.java"),
                StandardCharsets.UTF_8);

        assertThat(src)
                .as("未分類 を backfillMetalType の対象にすると、タイヤが ALUMINUM に戻る")
                .doesNotContain("backfillMetalType(\"未分類\"");
        assertThat(src)
                .as("未分類 を backfillRecoveryRate の対象にすると、タイヤに回収率が戻る")
                .doesNotContain("backfillRecoveryRate(\"未分類\"");
    }

    /**
     * V30 で真鍮・砲金を銅へ直したのに、埋め戻しが亜鉛のままだと
     * <b>誰かが紐付けを一度 NULL にした瞬間に亜鉛へ引き戻される</b>時限爆弾になる。
     * 今は非 NULL なので発火しないが、コード上の矛盾は残っていた。
     */
    @Test
    @DisplayName("埋め戻しの真鍮・砲金は銅（V30 と矛盾しない）")
    void backfillAgreesWithV30OnBrassAndBronze() throws IOException {
        String src = Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/config/DataInitializer.java"),
                StandardCharsets.UTF_8);

        assertThat(src).contains("backfillMetalType(\"真鍮類\", \"COPPER\")");
        assertThat(src).contains("backfillMetalType(\"砲金類\", \"COPPER\")");
        assertThat(src)
                .as("亜鉛への紐付けが残っていると V30 を打ち消す")
                .doesNotContain("backfillMetalType(\"真鍮類\", \"ZINC\")")
                .doesNotContain("backfillMetalType(\"砲金類\", \"ZINC\")");
    }

    @Test
    @DisplayName("なぜ backfill 側を撤去しないのかが移行に書いてある")
    void explainsWhyBackfillIsKept() throws IOException {
        assertThat(v31()).contains("役目を終えていて");
        assertThat(v31()).contains("新規商品の初期値");
    }

    @Test
    @DisplayName("DataInitializer に backfill メソッドが実在する（名前が変わったら気づく）")
    void backfillMethodsStillExist() {
        assertThat(DataInitializer.class.getDeclaredMethods())
                .extracting(Method::getName)
                .contains("backfillMetalType", "backfillRecoveryRate");
    }
}
