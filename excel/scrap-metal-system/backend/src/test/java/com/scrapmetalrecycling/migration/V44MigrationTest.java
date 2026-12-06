package com.scrapmetalrecycling.migration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V44: 官网公開価格の主源化。V41MigrationTest と同じ流儀 —— DB に繋がず、
 * SQL 原文と schema.sql の二面を固定する。
 *
 * <p>ここで固定するのは<b>「壊れたら静かに大事故になる」性質</b>だけ。列の羅列は
 * {@code EntityColumnMappingTest} が別途見るので繰り返さない。</p>
 */
@DisplayName("V42マイグレーション: 公開価格の主源化（身元・18項・予約・Outbox・権限）")
class V44MigrationTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V44__public_price_source.sql");
    }

    private String schema() {
        return load("/schema.sql");
    }

    private void containsPattern(String sql, String regex) {
        assertThat(Pattern.compile(regex, Pattern.DOTALL).matcher(sql).find())
                .as("SQL がパターンを含むこと: " + regex)
                .isTrue();
    }

    // ========== 1. 商品の不変な身元 ==========

    @Test
    @DisplayName("商品に integration_id / canonical_code / row_version が付き、回填後に NOT NULL + UNIQUE になる")
    void productsGetImmutableIdentity() {
        String sql = migration();
        containsPattern(sql, "ALTER TABLE products ADD COLUMN IF NOT EXISTS integration_id UUID");
        containsPattern(sql, "ALTER TABLE products ADD COLUMN IF NOT EXISTS canonical_code VARCHAR\\(64\\)");
        containsPattern(sql, "ALTER TABLE products ADD COLUMN IF NOT EXISTS row_version BIGINT NOT NULL DEFAULT 0");

        // 既存行を埋めてから NOT NULL にする（順序が逆だと本番の 68 行で落ちる）
        int backfillId = sql.indexOf("UPDATE products SET integration_id = gen_random_uuid()");
        int notNullId = sql.indexOf("ALTER TABLE products ALTER COLUMN integration_id SET NOT NULL");
        assertThat(backfillId).as("integration_id の回填が書かれている").isGreaterThan(0);
        assertThat(notNullId).as("回填の<b>後</b>に NOT NULL を付ける").isGreaterThan(backfillId);

        containsPattern(sql, "CREATE UNIQUE INDEX IF NOT EXISTS uk_products_integration_id");
        containsPattern(sql, "CREATE UNIQUE INDEX IF NOT EXISTS uk_products_canonical_code");
    }

    @Test
    @DisplayName("canonical_code は<b>名前から作らない</b>（名前が変われば身元が変わってしまう）")
    void canonicalCodeIsNotDerivedFromName() {
        String sql = migration();
        containsPattern(sql, "canonical_code = 'prod-' \\|\\| lpad\\(id::text");
        // 「name を使って code を組む」形が入り込んでいないこと
        assertThat(sql)
                .as("canonical_code の生成に name を混ぜてはいけない")
                .doesNotContainPattern("canonical_code\\s*=\\s*[^;]*\\bname\\b");
    }

    // ========== 2. 固定 18 項は契約の写しであること ==========

    @Test
    @DisplayName("public_price_items の 18 行が vendor した catalog-items.json と 1 項ずつ一致する")
    void fixedEighteenMatchesTheContract() throws IOException {
        String sql = migration();
        CatalogContractBundle bundle = CatalogContractBundle.load();
        JsonNode items = MAPPER.readTree(bundle.file("catalog-items.json")).path("items");

        assertThat(items.size()).isEqualTo(18);
        for (JsonNode it : items) {
            String row = String.format("('%s', '%s', '%s', '%s', '%s'",
                    it.path("publicItemId").asText(),
                    it.path("slug").asText(),
                    it.path("nameJa").asText(),
                    it.path("displayMode").asText(),
                    it.path("unit").asText());
            assertThat(sql)
                    .as("契約の 18 項がそのまま seed されていること: " + it.path("slug").asText())
                    .contains(row);
        }
        // 18 行ぴったり（多くても少なくてもいけない）
        assertThat(Pattern.compile("'[0-9a-f-]{36}', '[a-z-]+', '").matcher(sql).results().count())
                .as("seed 行は 18 行ちょうど")
                .isEqualTo(18);
    }

    @Test
    @DisplayName("受控 60 の名簿と 60→18 の対応は<b>空で作る</b>（業務確認前に名前で決めない）")
    void mappingTablesAreCreatedEmpty() {
        String sql = migration();
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS controlled_products");
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS public_price_mappings");
        assertThat(sql)
                .as("controlled_products に seed を入れてはいけない（MAPPING_REVIEW）")
                .doesNotContainPattern("INSERT INTO controlled_products");
        assertThat(sql)
                .as("public_price_mappings に seed を入れてはいけない（名前推測の入口になる）")
                .doesNotContainPattern("INSERT INTO public_price_mappings");
        assertThat(sql)
                .as("mapping 版本も自動では作らない")
                .doesNotContainPattern("INSERT INTO public_price_mapping_versions");
    }

    @Test
    @DisplayName("公開項目に紐づく商品は物理削除できない（FK は ON DELETE RESTRICT）")
    void mappedProductsCannotBeHardDeleted() {
        String sql = migration();
        containsPattern(sql, "product_id\\s+BIGINT PRIMARY KEY REFERENCES products\\(id\\) ON DELETE RESTRICT");
        containsPattern(sql, "product_id\\s+BIGINT REFERENCES products\\(id\\) ON DELETE RESTRICT");
        assertThat(sql)
                .as("CASCADE で商品ごと巻き込む形にしてはいけない")
                .doesNotContainPattern("REFERENCES products\\(id\\) ON DELETE CASCADE");
    }

    @Test
    @DisplayName("「内部に対応商品が無い」は<b>明示的に宣言</b>させる（沈黙を決定の代わりにしない）")
    void noInternalSourceMustBeDeclaredExplicitly() {
        String sql = migration();
        containsPattern(sql, "selection_rule IN \\('SINGLE','GROUP_MAX','NO_INTERNAL_SOURCE'\\)");
        // NO_INTERNAL_SOURCE なら商品を指さない / それ以外は必ず指す —— 両方向を DB が縛る
        containsPattern(sql, "selection_rule = 'NO_INTERNAL_SOURCE' AND product_id IS NULL");
        containsPattern(sql, "selection_rule <> 'NO_INTERNAL_SOURCE' AND product_id IS NOT NULL");
        // 宣言行は 1 公開項目につき 1 本だけ（NULL は UNIQUE で重複扱いにならないため部分索引で縛る）
        containsPattern(sql, "uk_public_price_mapping_no_source[\\s\\S]*WHERE product_id IS NULL");
    }

    // ========== 3. revision と single-flight ==========

    @Test
    @DisplayName("revision は base より真に大きい（跳号は許すが後退は DB が拒む）")
    void revisionMustBeGreaterThanBase() {
        containsPattern(migration(), "CHECK \\(revision > base_revision\\)");
    }

    @Test
    @DisplayName("予約は revision と commandId が唯一 — 同じ command の再送で 2 本目の番号を出さない")
    void reservationIsUniquePerRevisionAndCommand() {
        String sql = migration();
        containsPattern(sql, "revision\\s+BIGINT NOT NULL UNIQUE");
        containsPattern(sql, "command_id\\s+VARCHAR\\(120\\) NOT NULL UNIQUE");
        containsPattern(sql, "CHECK \\(status IN \\('RESERVED','CONSUMED','ABANDONED'\\)\\)");
        // 欠番には理由が要る
        containsPattern(sql, "abandon_reason\\s+TEXT");
    }

    @Test
    @DisplayName("single-flight ヘッドと revision カウンタは単行テーブル（CHECK id = 1 で 2 行目を作れない）")
    void singleRowTablesAreEnforcedByCheck() {
        String sql = migration();
        for (String t : new String[]{
                "controlled_price_state", "publication_revision_counter", "publication_head",
                "price_shadow_state", "excel_emergency_mode", "auth_token_epoch", "price_dispatcher_state"}) {
            containsPattern(sql, "ck_" + t + "_single_row CHECK \\(id = 1\\)");
        }
    }

    @Test
    @DisplayName("rollback は目標 revision が新 revision より小さいことを DB でも縛る（自指・未来を作れない）")
    void rollbackTargetMustBeStrictlyEarlier() {
        containsPattern(migration(),
                "origin = 'rollback' AND rollback_of_revision IS NOT NULL AND rollback_of_revision < revision");
    }

    // ========== 4. 価格の意味論 ==========

    @Test
    @DisplayName("quote は両価 null、それ以外は両価とも正の整数で low <= high（DB でも縛る）")
    void priceSemanticsAreEnforcedInTheDatabase() {
        String sql = migration();
        long checks = Pattern.compile("display_mode = 'quote'\\s+AND price_low IS NULL AND price_high IS NULL")
                .matcher(sql).results().count();
        assertThat(checks).as("候補と publication の両方に価格規則の CHECK がある").isEqualTo(2);
        containsPattern(sql, "price_low > 0 AND price_high > 0\\s+AND price_low <= price_high");
        // 税込固定
        assertThat(Pattern.compile("CHECK \\(tax_included = TRUE\\)").matcher(sql).results().count())
                .as("taxIncluded は常に true")
                .isEqualTo(2);
    }

    @Test
    @DisplayName("effectiveDate/validUntil の前後関係も DB で縛る")
    void validUntilNotBeforeEffectiveDate() {
        assertThat(Pattern.compile("CHECK \\(valid_until >= effective_date\\)").matcher(migration()).results().count())
                .isEqualTo(2);
    }

    // ========== 5. Outbox ==========

    @Test
    @DisplayName("Outbox の正本は BYTEA の生バイト（TEXT にすると「バイトが変わらない」証明が要る）")
    void outboxStoresRawBytes() {
        String sql = migration();
        containsPattern(sql, "raw_body\\s+BYTEA NOT NULL");
        containsPattern(sql, "raw_body_sha256\\s+CHAR\\(64\\) NOT NULL");
        // effectiveAt 到達前に取らせない門
        containsPattern(sql, "available_at\\s+TIMESTAMPTZ NOT NULL");
        assertThat(sql)
                .as("JSONB を再直列化の材料にしない（重試は同じバイトで送る）")
                .doesNotContainPattern("raw_body\\s+JSONB");
    }

    @Test
    @DisplayName("送信前の試行記録が独立した表にある（応答が失われても「送った事実」が残る）")
    void deliveryAttemptsArePersistedSeparately() {
        String sql = migration();
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS price_publish_delivery_attempts");
        containsPattern(sql, "uk_delivery_attempt UNIQUE \\(outbox_id, attempt_no\\)");
        // 回執は必ず試行に紐づく（対応する試行の無い replay 回執を受け取れない形にする）
        containsPattern(sql, "attempt_id\\s+UUID NOT NULL REFERENCES price_publish_delivery_attempts\\(id\\)");
    }

    // ========== 6. 権限と監査 ==========

    @Test
    @DisplayName("capability は login_code を鍵にする — リセットで operators の id が振り直されるため")
    void capabilitiesAreKeyedByLoginCodeNotOperatorId() {
        String sql = migration();
        containsPattern(sql, "uk_operator_capability UNIQUE \\(login_code, capability\\)");
        assertThat(sql)
                .as("operators への FK を張ってはいけない（TRUNCATE RESTART IDENTITY される表）")
                .doesNotContainPattern("REFERENCES operators");
    }

    @Test
    @DisplayName("監査の actor は operators へ FK しない（リセットを止めず、監査も嘘にならない）")
    void actorSnapshotsHaveNoForeignKey() {
        String sql = migration();
        containsPattern(sql, "actor_operator_id\\s+BIGINT");
        assertThat(sql).doesNotContainPattern("actor_operator_id\\s+BIGINT[^,]*REFERENCES");
    }

    @Test
    @DisplayName("JWT の世代表がある（リセットで増やせば発行済みトークンが一斉に失効する）")
    void tokenEpochTableExists() {
        String sql = migration();
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS auth_token_epoch");
        containsPattern(sql, "epoch\\s+BIGINT NOT NULL DEFAULT 1");
        containsPattern(sql, "INSERT INTO auth_token_epoch \\(id, epoch\\) VALUES \\(1, 1\\)");
    }

    @Test
    @DisplayName("Excel の grant は未使用（ephemeral）と消費済み（durable）で表が分かれている")
    void grantsAreSplitByDurability() {
        String sql = migration();
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS excel_price_grants ");
        containsPattern(sql, "CREATE TABLE IF NOT EXISTS excel_price_grants_consumed");
        // 平文 code は保存しない
        containsPattern(sql, "code_hash\\s+CHAR\\(64\\) NOT NULL UNIQUE");
        assertThat(sql).doesNotContainPattern("code_plain|plain_code|\\bcode\\s+VARCHAR");
        // 再送の束縛は 3 つ揃って初めて同じ結果を返す
        containsPattern(sql, "uk_excel_grant_consumed_binding UNIQUE \\(code_hash, request_id, payload_hash\\)");
    }

    @Test
    @DisplayName("官网が持つ epoch はこちらでは<b>観測値</b>として持つだけ（自造しない形になっている）")
    void websiteOwnedEpochsAreObservationsOnly() {
        String sql = migration();
        containsPattern(sql, "observed_shadow_epoch\\s+UUID");
        containsPattern(sql, "observed_last_accepted_version\\s+BIGINT");
        // publisher_epoch を増やす SQL がこちらに存在しないこと
        assertThat(sql)
                .as("publisher_epoch は官网のもの。订单側で増やす DDL/DML を置かない")
                .doesNotContainPattern("publisher_epoch\\s*=\\s*publisher_epoch\\s*\\+");
    }

    // ========== 7. 冪等性とミラー ==========

    @Test
    @DisplayName("冪等性: CREATE TABLE / ADD COLUMN / CREATE INDEX はすべて IF NOT EXISTS")
    void isIdempotent() {
        String sql = migration();
        assertThat(Pattern.compile("CREATE TABLE (?!IF NOT EXISTS)").matcher(sql).results().count())
                .as("IF NOT EXISTS の無い CREATE TABLE").isZero();
        assertThat(Pattern.compile("ADD COLUMN (?!IF NOT EXISTS)").matcher(sql).results().count())
                .as("IF NOT EXISTS の無い ADD COLUMN").isZero();
        assertThat(Pattern.compile("CREATE (?:UNIQUE )?INDEX (?!IF NOT EXISTS)").matcher(sql).results().count())
                .as("IF NOT EXISTS の無い CREATE INDEX").isZero();
    }

    @Test
    @DisplayName("schema.sql が V44 を鏡映している（新規インストールで同じ形になる）")
    void schemaMirrorsMigration() {
        String schema = schema();
        for (String t : new String[]{
                "public_price_items", "public_price_mappings", "public_price_candidates",
                "public_price_previews", "publication_revision_reservations", "publication_head",
                "public_price_publications", "public_price_publication_items", "price_publish_outbox",
                "price_publish_delivery_attempts", "price_publish_receipts", "price_shadow_receipts",
                "excel_emergency_mode", "excel_price_grants", "excel_price_grants_consumed",
                "excel_import_batches", "operator_capabilities", "auth_token_epoch",
                "price_dispatcher_state", "controlled_products", "controlled_price_state"}) {
            assertThat(schema).as("schema.sql に " + t + " が鏡映されていること")
                    .contains("CREATE TABLE IF NOT EXISTS " + t);
        }
        assertThat(schema).contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS integration_id UUID");
    }

    @Test
    @DisplayName("移行に内部の商品 id や品名を直書きしていない（環境で名前が違うため空振りする）")
    void noInternalProductIdsOrNamesAreHardcoded() {
        String sql = migration();
        assertThat(sql)
                .as("内部品名を直書きすると、開発ミラーと本番で名前が違う環境で空振りする")
                .doesNotContain("鉄くず")
                .doesNotContain("ピカ銅")
                .doesNotContain("一本線（銅率")
                .doesNotContain("真鍮A");
        assertThat(sql)
                .as("products への id 直書きも禁止")
                .doesNotContainPattern("products\\s+WHERE\\s+id\\s*=\\s*\\d+");
    }
}
