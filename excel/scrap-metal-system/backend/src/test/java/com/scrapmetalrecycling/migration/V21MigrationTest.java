package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Slip;
import jakarta.validation.constraints.Size;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V21マイグレーション（伝票保存の冪等キー）の構造ガード。
 *
 * <p>瞬断・後端再起動で「サーバーは保存済み・ブラウザはエラー」になったとき、
 * 操作員の再送で同じ取引の伝票が2枚になっていた（M3）。2枚目は印刷も記帳もされない
 * ため現金は正しいまま、伝票側の統計と税理士の仕入CSVだけが1件多くなる —
 * 欠番監視は「余った番号」を検出できないので、誰も気づかない。</p>
 *
 * <ul>
 *   <li>足すのは slips.client_request_key 列と部分ユニークインデックスだけ</li>
 *   <li>NULL は対象外（VBA・旧クライアントはキーを送らない）— 部分インデックスが前提</li>
 *   <li>破壊的操作を含まない</li>
 * </ul>
 */
@DisplayName("V21マイグレーション: 伝票保存の冪等キー")
class V21MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v21() throws IOException {
        return load("/db/migration/V21__slips_client_request_key.sql");
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String v21Statements() throws IOException {
        return v21().lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty() && !l.startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    @Test
    @DisplayName("列は VARCHAR(64) NULL 可 — NOT NULL にすると VBA 同期が全滅する")
    void addsNullableKeyColumn() throws IOException {
        // 部分インデックスの「IS NOT NULL」を誤検知しないよう、列定義の行だけを見る
        String columnLine = v21().lines()
                .map(String::trim)
                .filter(l -> l.contains("ADD COLUMN"))
                .reduce("", (a, b) -> a + b);
        assertThat(columnLine).contains(
                "ALTER TABLE slips ADD COLUMN IF NOT EXISTS client_request_key VARCHAR(64)");
        assertThat(columnLine.replace("IF NOT EXISTS", ""))
                .as("キーを送らない VBA・旧クライアントの INSERT を殺さないこと")
                .doesNotContain("NOT NULL");
    }

    @Test
    @DisplayName("一意性は部分インデックス（NULL は重複判定の対象外）")
    void uniqueIndexIsPartial() throws IOException {
        String sql = v21Statements();
        assertThat(sql).contains("CREATE UNIQUE INDEX IF NOT EXISTS uk_slips_client_request_key");
        assertThat(sql)
                .as("WHERE 句が無いと NULL 同士…は PostgreSQL では通るが、意図を明示する部分索引であること")
                .contains("WHERE client_request_key IS NOT NULL");
    }

    @Test
    @DisplayName("破壊的操作を含まない")
    void isNonDestructive() throws IOException {
        String sql = v21Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("UPDATE ");
    }

    @Test
    @DisplayName("schema.sql ミラー（新規インストール経路にも同じ列がある）")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V21");
        assertThat(schema).contains(
                "ALTER TABLE slips ADD COLUMN IF NOT EXISTS client_request_key VARCHAR(64)");
        assertThat(schema).contains("uk_slips_client_request_key");
    }

    @Test
    @DisplayName("Slip 実体と CreateSlipRequest に clientRequestKey がある（@Size 64 付き）")
    void entityAndDtoHaveTheField() throws NoSuchFieldException {
        assertThat(Slip.class.getDeclaredField("clientRequestKey").getType())
                .isEqualTo(String.class);
        var dtoField = CreateSlipRequest.class.getDeclaredField("clientRequestKey");
        assertThat(dtoField.getType()).isEqualTo(String.class);
        Size size = dtoField.getAnnotation(Size.class);
        assertThat(size).as("列幅 VARCHAR(64) を超える入力を 500 ではなく 400 で弾くための @Size").isNotNull();
        assertThat(size.max()).isEqualTo(64);
    }
}
