package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V32マイグレーション（品名の記号を全角へ／重複統合／タイヤの単位）のガード。
 *
 * <p>オーナー指示（2026-08-05）: 「タイヤは本で数える」
 * 「日本語が出てくるところは全角。記号も全角」。</p>
 *
 * <p>効くのは見た目だけではない。半角と全角が混ざった結果、
 * <b>見た目が同じで別レコードの品目</b>が 4 組できていた
 * （砲金(付物アリ）280件 と 砲金(付物アリ) 0件 など）。
 * 品名は集計キー（{@code getCustomerProductStats} が product_name で GROUP BY する）なので、
 * 割れたままだと同じ品目の実績が 2 つに分かれて数えられる。</p>
 */
@DisplayName("V32マイグレーション: 品名の全角統一とタイヤの単位")
class V32MigrationTest {

    private static final Pattern PRODUCT_LITERAL = Pattern.compile("product\\(\"([^\"]+)\"");
    private static final Pattern JAPANESE = Pattern.compile("[ぁ-んァ-ヶ一-龥]");

    private String v32() throws IOException {
        String path = "/db/migration/V32__product_name_fullwidth_and_tire_unit.sql";
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String dataInitializerSource() throws IOException {
        return Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/config/DataInitializer.java"),
                StandardCharsets.UTF_8);
    }

    @Test
    @DisplayName("記号を全角へ置換する（( ) : → （ ） ：）")
    void normalizesSymbolsToFullWidth() throws IOException {
        assertThat(v32().replaceAll("\\s+", " "))
                .contains("translate(name, '():', '（）：')");
    }

    /**
     * ここが本体。<b>DataInitializer が半角のまま品名を作ると、
     * 商品テーブルが空の環境（新規構築・リセット後）で半角が復活する</b>。
     * 移行だけ直しても、コードが元に戻す — V30 のタイヤで実際に踏んだ形と同じ。
     */
    @Test
    @DisplayName("DataInitializer の日本語品名に半角記号が無い（新環境で半角が復活しない）")
    void dataInitializerUsesFullWidthSymbols() throws IOException {
        Matcher m = PRODUCT_LITERAL.matcher(dataInitializerSource());
        List<String> halfWidth = new java.util.ArrayList<>();
        while (m.find()) {
            String name = m.group(1);
            if (!JAPANESE.matcher(name).find()) continue;   // 日本語を含まない名前は対象外
            if (name.matches(".*[():].*")) halfWidth.add(name);
        }
        assertThat(halfWidth)
                .as("日本語品名に半角記号が残っている（商品テーブルが空の環境で半角が復活する）")
                .isEmpty();
    }

    /**
     * <b>id も品名も直書きしない。</b>
     *
     * <p>初版は「id=48 の 砲金(付物アリ) を消す」と直書きしていたが、
     * <b>開発ミラーと本番で品名が一致していない</b>ことが分かった
     * （ミラーは閉じ括弧が全角、本番は半角）。直書きだと名前の合わない環境で
     * DELETE が 0 件になり、そのあとの正規化で products_name_key に衝突して
     * <b>移行ごと落ちる ＝ 後端が起動しなくなる</b>。
     * 「正規化したら同名になる組」をその場で見つけて解決する形でなければならない。</p>
     */
    @Test
    @DisplayName("重複の解決は id や品名に依存しない（環境で中身が違うため）")
    void mergesDuplicatesWithoutHardcodedIdsOrNames() throws IOException {
        String sql = v32();
        String flat = sql.replaceAll("\\s+", " ");

        // 衝突組をその場で見つける
        assertThat(flat).contains("translate(p.name, '():', '（）：') AS normalized");
        assertThat(flat).contains("HAVING count(*) > 1");
        // 残す基準は「伝票の多いほう」
        assertThat(flat).contains("array_agg(id ORDER BY slip_rows DESC, id ASC)");
        // 参照を付け替えてから消す（伝票・価格履歴の両方）
        assertThat(flat).contains("UPDATE slip_items si SET product_id = d.keep_id");
        assertThat(flat).contains("UPDATE price_history ph SET product_id = d.keep_id");
        assertThat(flat).contains("DELETE FROM products p USING v32_dup d");

        // 直書きが復活していないこと
        assertThat(sql)
                .as("id の直書きは、名前の合わない環境で空振りして移行を落とす")
                .doesNotContain("WHERE id = 48")
                .doesNotContain("WHERE id = 1021")
                .doesNotContain("WHERE product_id = 1021");
    }

    /**
     * V31 は本番適用済み。Flyway は checksum を検証するので、
     * 適用済みファイルを直すと本番の後端が次の起動で立ち上がらない。
     * V31 のコメントの誤りは、この移行の中で訂正してある。
     */
    @Test
    @DisplayName("適用済み移行を書き換えない規約が書いてある")
    void statesThatAppliedMigrationsAreNeverEdited() throws IOException {
        assertThat(v32()).contains("適用済みの移行ファイルは書き換えない");
    }

    @Test
    @DisplayName("タイヤの単位は「本」")
    void tiresAreCountedInHon() throws IOException {
        assertThat(v32().replaceAll("\\s+", " "))
                .contains("UPDATE products SET unit = '本' WHERE name LIKE '%タイヤ%'");
        // 新環境でも同じになるよう、初期化側にも単位が渡っている
        assertThat(dataInitializerSource()).contains("++sort, \"本\")");
    }

    /**
     * 「16インチ」「銅率：50%」の数字は半角のまま。日本語の文中で数字は半角が通例で、
     * 指示の「記号も全角」に対応するのは括弧とコロン — この判断を移行に残しておかないと、
     * 次に見た人が数字も全角にしてしまう。
     */
    @Test
    @DisplayName("数字を全角にしない判断が書いてある")
    void documentsThatDigitsStayHalfWidth() throws IOException {
        assertThat(v32()).contains("数字は半角のまま");
    }

    /**
     * unit は今のところ画面に出ていない（商品作成モーダルの選択肢のみ）。
     * 「単位を本にしたのに入力欄が重量のまま」を後から不具合と誤解されないよう明記する。
     */
    @Test
    @DisplayName("単位が画面に出ないことを明記している（入力導線は別件）")
    void notesThatUnitIsNotShownOnScreen() throws IOException {
        assertThat(v32()).contains("画面に出ていない");
    }
}
