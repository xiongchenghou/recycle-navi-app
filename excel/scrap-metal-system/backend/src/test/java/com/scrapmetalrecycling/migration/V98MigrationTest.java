package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V98（会社しらべ: 端末認証 + 端末をまたぐ「ひかえ」）の構造ガード。
 *
 * <ul>
 *   <li>激活码・端末・ひかえ の 3 表が在ること</li>
 *   <li>激活码と端末令牌は<b>ハッシュしか置かない</b>（原文の列を作らない）</li>
 *   <li>時刻列に DB DEFAULT を持たせない（RDS は UTC・アプリは JST。V68/V73/V74 と同じ規律）</li>
 *   <li>法人番号は CHAR(13) ではなく VARCHAR —— CHAR は回読で空白が付いて Java 側で照合が外れる</li>
 *   <li>schema.sql（新規インストール用）にも同じ表がある</li>
 *   <li>冪等 DDL のみ・破壊的操作なし</li>
 * </ul>
 */
@DisplayName("V98マイグレーション: 会社しらべの端末認証とひかえ")
class V98MigrationTest {

    private static final String MIGRATION = "/db/migration/V98__lookup_devices.sql";

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("V98: 激活码表は code_hash だけを持ち、原文の列を作らない")
    void activationCodesStoreOnlyHash() throws IOException {
        String sql = load(MIGRATION);
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS lookup_activation_codes")
                .contains("code_hash")
                .contains("device_label")
                .contains("expires_at")
                .contains("used_at");
        assertThat(tableBody(sql, "lookup_activation_codes"))
                .as("激活码の原文を置く列があってはいけない")
                .doesNotContainPattern("(?m)^\\s*code\\s+")
                .doesNotContain("plain");
    }

    @Test
    @DisplayName("V98: 端末表は token_hash 一意 + 吊销列 + 最終使用。令牌の原文は置かない")
    void devicesStoreTokenHashAndRevocation() throws IOException {
        String sql = load(MIGRATION);
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS lookup_devices")
                .contains("token_hash")
                .contains("revoked_at")
                .contains("last_seen_at")
                .contains("request_count");
        String body = tableBody(sql, "lookup_devices");
        assertThat(body).containsPattern("token_hash\\s+VARCHAR\\(64\\)\\s+NOT NULL\\s+UNIQUE");
        assertThat(body).doesNotContainPattern("(?m)^\\s*token\\s+");
    }

    @Test
    @DisplayName("V98: ひかえ表は端末をまたいで共有（端末 id は作成者の記録だけ）、法人番号は VARCHAR")
    void keepItemsAreSharedAcrossDevices() throws IOException {
        String sql = load(MIGRATION);
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS lookup_keep_items")
                .contains("input_name")
                .contains("verdict")
                .contains("registration_number")
                .contains("memo")
                .contains("done_at");
        String body = tableBody(sql, "lookup_keep_items");
        // CHAR(13) は回読で末尾に空白が付き、Java 側の equals が外れる（memory: char-columns-return-padded-strings）
        assertThat(body).doesNotContainPattern("(?i)(?<![A-Z])CHAR\\(13\\)");
        assertThat(body).containsPattern("corporate_number\\s+VARCHAR\\(13\\)");
        // 端末ごとの表ではない: 端末 id に NOT NULL を付けない（端末を止めても ひかえ は残る）
        assertThat(body).containsPattern("created_by_device\\s+BIGINT(?!\\s+NOT NULL)");
    }

    @Test
    @DisplayName("V98: 時刻列に DB DEFAULT を持たせない（UTC 混入防止）")
    void noDatabaseTimestampDefaults() throws IOException {
        // ⚠️ 注釈は外してから見る —— 移行の頭書きは「DEFAULT CURRENT_TIMESTAMP を使わない」と書いてあり、
        //    生の文字列で grep すると自分の注意書きに引っかかる（このリポジトリで何度も踏んだ形）
        String sql = withoutComments(load(MIGRATION));
        assertThat(sql.toUpperCase()).doesNotContain("DEFAULT CURRENT_TIMESTAMP");
        assertThat(sql.toUpperCase()).doesNotContain("DEFAULT NOW()");
    }

    @Test
    @DisplayName("V98: 冪等 DDL のみ（IF NOT EXISTS / 破壊的操作なし）")
    void idempotentDdl() throws IOException {
        String sql = load(MIGRATION);
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
        // 3 表とも IF NOT EXISTS
        for (String table : new String[]{"lookup_activation_codes", "lookup_devices", "lookup_keep_items"}) {
            assertThat(sql).contains("CREATE TABLE IF NOT EXISTS " + table);
        }
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）に V98 の 3 表がミラーされている")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        for (String table : new String[]{"lookup_activation_codes", "lookup_devices", "lookup_keep_items"}) {
            assertThat(schema).as("schema.sql に " + table).contains("CREATE TABLE IF NOT EXISTS " + table);
        }
        assertThat(schema).containsPattern("token_hash\\s+VARCHAR\\(64\\)\\s+NOT NULL\\s+UNIQUE");
    }

    /** {@code -- …} の行末までを落とす。存在判定は必ずこれを通してから行う */
    private static String withoutComments(String sql) {
        return sql.replaceAll("(?m)--.*$", "");
    }

    /** CREATE TABLE … ( … ); の括弧の中身だけを切り出す（他の表の列と混ざらないように） */
    private static String tableBody(String sql, String table) {
        Matcher m = Pattern.compile("CREATE TABLE IF NOT EXISTS " + table + "\\s*\\((.*?)\\);", Pattern.DOTALL)
                .matcher(sql);
        assertThat(m.find()).as("CREATE TABLE " + table + " の本体が見つかること").isTrue();
        return m.group(1);
    }
}
