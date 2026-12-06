package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.entity.PriceAlert;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V24マイグレーション（価格アラートに「何の・どこの」を持たせる）の構造ガード。
 *
 * <p>本番のダッシュボードにはこう並んでいた:
 * <pre>
 *   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)
 *   COMPETITOR ¥1,260 → ¥1,750  +490 (+38.9%)
 *   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)   ← 同じ行が二度
 * </pre>
 * price_alerts が持っていたのは metal_type だけで、競合スクレイパはそこへ
 * リテラル 'COMPETITOR' を入れていた。品目名も店名も計算はしていたが
 * （ログと通知には出していた）、行には残していなかった。
 * 結果、何の値段がどこで動いたのか分からず、仕入値を変える判断に使えなかった
 * （オーナー「COMPETITOR が何か分からない」）。</p>
 */
@DisplayName("V24マイグレーション: 価格アラートの対象品目と出どころ")
class V24MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v24() throws IOException {
        return load("/db/migration/V24__price_alert_subject.sql");
    }

    @Test
    @DisplayName("product_name / source_name を NULL 可で足す（旧行は復元できない）")
    void addsNullableSubjectColumns() throws IOException {
        String sql = v24();
        for (String col : new String[]{"product_name", "source_name"}) {
            assertThat(sql)
                    .as(col + " を IF NOT EXISTS で足すこと")
                    .containsPattern("ADD COLUMN IF NOT EXISTS\\s+" + col);
        }
        // 既存行に埋める値が無いので NOT NULL にはできない。
        // 「IF NOT EXISTS」に引っかからないよう、列定義行だけを見る
        String columnLines = Arrays.stream(sql.split("\n"))
                .filter(l -> l.contains("ADD COLUMN"))
                .reduce("", (a, b) -> a + "\n" + b);
        assertThat(columnLines).doesNotContain("NOT NULL");
    }

    @Test
    @DisplayName("同じ日・店・品目・値動きの二重記録を一意制約で止める")
    void preventsDuplicateAlerts() throws IOException {
        String sql = v24();
        assertThat(sql).contains("uk_price_alert_daily");
        assertThat(sql).contains("CREATE UNIQUE INDEX");
        for (String col : new String[]{"alert_date", "metal_type", "source_name",
                "product_name", "old_price", "new_price"}) {
            assertThat(sql).as("一意キーに " + col + " を含むこと").contains(col);
        }
        // 旧行（product_name IS NULL）は互いに重複扱いにできないので部分インデックスにする
        assertThat(sql).contains("WHERE product_name IS NOT NULL");
    }

    @Test
    @DisplayName("エンティティに product_name / source_name が生えている")
    void entityCarriesSubject() {
        assertThat(Arrays.stream(PriceAlert.class.getDeclaredFields()).map(f -> f.getName()))
                .contains("productName", "sourceName");
    }

    @Test
    @DisplayName("schema.sql（新規構築用）にも同じ列がある")
    void schemaMirrorsMigration() throws IOException {
        String schema = load("/schema.sql");
        int table = schema.indexOf("CREATE TABLE IF NOT EXISTS price_alerts");
        assertThat(table).as("price_alerts の定義が見つかること").isGreaterThan(-1);
        String block = schema.substring(table, Math.min(schema.length(), table + 1400));
        assertThat(block).contains("product_name");
        assertThat(block).contains("source_name");
        assertThat(block).contains("uk_price_alert_daily");
    }
}
