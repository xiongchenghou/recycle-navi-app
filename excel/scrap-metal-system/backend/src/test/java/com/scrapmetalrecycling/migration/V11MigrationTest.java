package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.util.ExpenseAccountNormalizer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V11マイグレーション（マスタデータ・ガバナンス F4）の構造ガード
 *
 * - products.auto_created / created_from_slip_no — 自動登録品目の追跡（既定 FALSE）
 * - expense_accounts — 10大分類の受控科目。code 一意・fallback フラグ付き
 * - expense_account_aliases — normalized_alias 一意（完全一致照合の前提）
 * - cash_expenses.account_id / classified_at / classified_by — 分類は内部管理のみ。
 *   description / category_name（原文）には一切触れない = 税理士CSVのバイト不変
 * - 税属性（課税/非課税）の列は作らない（全ドキュメントで未定義のため）
 * - customers.merged_into_customer_id / merged_at + customer_merges +
 *   customer_former_identities — 顧客統合（取消なし・旧名旧車号は検索可能に残す）
 * - シードの normalized_alias が ExpenseAccountNormalizer と一致する
 * - schema.sql（新規インストール用）にも同じDDLがミラーされている
 * - すべて冪等DDL（IF NOT EXISTS / ON CONFLICT DO NOTHING / 破壊的操作なし）
 */
@DisplayName("V11マイグレーション: マスタデータ・ガバナンス（F4）")
class V11MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v11() throws IOException {
        return load("/db/migration/V11__master_data_governance.sql");
    }

    // ================================================================
    // Part1: 品目マスタの追跡
    // ================================================================

    @Test
    @DisplayName("V11: products に auto_created（既定FALSE）と created_from_slip_no を追加 + 索引")
    void productAutoCreatedColumns() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS auto_created BOOLEAN DEFAULT FALSE")
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS created_from_slip_no INT")
                .contains("ON products(auto_created)");
        // NOT NULL は付けない（既存品目は DEFAULT で FALSE に埋まる）
        assertThat(sql).doesNotContain("auto_created BOOLEAN NOT NULL");
    }

    // ================================================================
    // Part2: 経費受控科目
    // ================================================================

    @Test
    @DisplayName("V11: expense_accounts は code 一意 + is_fallback を持つ")
    void expenseAccountStructure() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS expense_accounts")
                .contains("UNIQUE (code)")
                .contains("major_category VARCHAR(50) NOT NULL")
                .contains("is_fallback BOOLEAN DEFAULT FALSE");
    }

    @Test
    @DisplayName("V11: expense_account_aliases は normalized_alias 一意（完全一致照合の前提）")
    void expenseAliasStructure() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS expense_account_aliases")
                .contains("UNIQUE (normalized_alias)")
                .contains("source VARCHAR(20) NOT NULL DEFAULT 'SEED'");
    }

    @Test
    @DisplayName("V11: cash_expenses に分類3列を追加。原文列（description/category_name）は変更しない")
    void cashExpenseClassificationColumns() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS account_id BIGINT")
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_at TIMESTAMP")
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_by VARCHAR(50)");
        // 税理士提出CSVのバイト不変性: 原文列を書き換える DDL/DML が無いこと
        assertThat(sql).doesNotContain("UPDATE cash_expenses");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("ALTER TABLE cash_expenses ALTER COLUMN description");
        assertThat(sql).doesNotContain("ALTER TABLE cash_expenses ALTER COLUMN category_name");
    }

    @Test
    @DisplayName("V11: 税属性（課税/非課税）の列は作らない — 全ドキュメントで未定義のため")
    void noTaxAttributeColumns() throws IOException {
        String sql = v11();
        assertThat(sql).doesNotContain("課税");
        assertThat(sql).doesNotContain("tax_type");
        assertThat(sql).doesNotContain("taxable");
        assertThat(sql).doesNotContain("tax_rate");
    }

    @Test
    @DisplayName("V11: 10大分類がすべてシードされ、その他配下に3つの fallback 科目がある")
    void expenseAccountSeedCoversTenMajorCategories() throws IOException {
        String sql = v11();
        List<String> majors = List.of(
                "車両・交通", "重機・機械・工具", "工場用品・作業用品", "事務所・事務用品",
                "廃棄物・産業廃棄物", "飲料・福利・接待", "手数料・銀行・郵送",
                "税金・保険・行政", "現金補充・調整", "その他");
        assertThat(majors).allSatisfy(m ->
                assertThat(sql).as("大分類がシードされていること: " + m).contains("'" + m + "'"));

        // 判断保留の受け皿（is_fallback = TRUE）
        assertThat(sql)
                .contains("'臨時項目'")
                .contains("'不明項目'")
                .contains("'税理士確認待ち'");
        assertThat(seededAccounts(sql))
                .filteredOn(SeedAccount::fallback)
                .extracting(SeedAccount::name)
                .containsExactlyInAnyOrder("臨時項目", "不明項目", "税理士確認待ち");
    }

    @Test
    @DisplayName("V11: 実物CSV（202606 経費一覧）の6表記がすべて別名としてシードされている")
    void realWorldSpellingsSeeded() throws IOException {
        List<SeedAlias> aliases = seededAliases(v11());
        List<String> real = List.of("工場用品", "手数料", "産業ゴミ", "ガソリン代", "事務所用品", "飲料代");
        assertThat(aliases).extracting(SeedAlias::alias).containsAll(real);
    }

    @Test
    @DisplayName("V11: シードの normalized_alias が ExpenseAccountNormalizer の出力と一致する")
    void seedNormalizedAliasMatchesNormalizer() throws IOException {
        List<SeedAlias> aliases = seededAliases(v11());
        assertThat(aliases).isNotEmpty();
        assertThat(aliases).allSatisfy(a ->
                assertThat(a.normalized())
                        .as("正規化キーが実装と一致すること: " + a.alias())
                        .isEqualTo(ExpenseAccountNormalizer.normalize(a.alias())));
    }

    @Test
    @DisplayName("V11: シードの normalized_alias は重複しない（UNIQUE制約に載る）")
    void seedNormalizedAliasIsUnique() throws IOException {
        assertThat(seededAliases(v11())).extracting(SeedAlias::normalized).doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("V11: 別名の参照先コードはすべて実在する科目コード")
    void seedAliasReferencesExistingAccounts() throws IOException {
        String sql = v11();
        List<String> codes = seededAccounts(sql).stream().map(SeedAccount::code).toList();
        assertThat(seededAliases(sql)).allSatisfy(a ->
                assertThat(codes).as("科目コードが実在すること: " + a.code()).contains(a.code()));
    }

    // ================================================================
    // Part3: 顧客統合
    // ================================================================

    @Test
    @DisplayName("V11: customers に merged_into_customer_id / merged_at を追加 + 索引")
    void customerMergeColumns() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_into_customer_id BIGINT")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP")
                .contains("ON customers(merged_into_customer_id)");
    }

    @Test
    @DisplayName("V11: customer_merges は理由必須でスナップショット/移動件数を保全する")
    void customerMergeLogStructure() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS customer_merges")
                .contains("source_customer_id BIGINT NOT NULL")
                .contains("target_customer_id BIGINT NOT NULL")
                .contains("source_snapshot_json TEXT")
                .contains("moved_counts_json TEXT")
                .contains("reason VARCHAR(200) NOT NULL");
    }

    @Test
    @DisplayName("V11: customer_former_identities は旧名・旧車号で引ける索引を持つ")
    void formerIdentityStructure() throws IOException {
        String sql = v11();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS customer_former_identities")
                .contains("former_name VARCHAR(100)")
                .contains("former_plate_no VARCHAR(20)")
                .contains("former_region VARCHAR(50)")
                .contains("ON customer_former_identities(former_name)")
                .contains("ON customer_former_identities(former_plate_no)");
    }

    // ================================================================
    // 冪等性 + schema.sql ミラー
    // ================================================================

    @Test
    @DisplayName("V11は冪等DDL（IF NOT EXISTS / ON CONFLICT DO NOTHING / 破壊的操作なし）")
    void idempotentDdl() throws IOException {
        String sql = v11();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
        assertThat(sql).contains("ON CONFLICT (code) DO NOTHING");
        assertThat(sql).contains("ON CONFLICT (normalized_alias) DO NOTHING");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV11の全テーブル・全列がミラーされている")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS auto_created BOOLEAN DEFAULT FALSE")
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS created_from_slip_no INT")
                .contains("CREATE TABLE IF NOT EXISTS expense_accounts")
                .contains("UNIQUE (code)")
                .contains("CREATE TABLE IF NOT EXISTS expense_account_aliases")
                .contains("UNIQUE (normalized_alias)")
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS account_id BIGINT")
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_at TIMESTAMP")
                .contains("ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_by VARCHAR(50)")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_into_customer_id BIGINT")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP")
                .contains("CREATE TABLE IF NOT EXISTS customer_merges")
                .contains("CREATE TABLE IF NOT EXISTS customer_former_identities");
    }

    // ================================================================
    // シードSQLのパース
    // ================================================================

    private record SeedAccount(String code, String majorCategory, String name, boolean fallback) {
    }

    private record SeedAlias(String alias, String normalized, String code) {
    }

    /** expense_accounts の VALUES 行: ('V01', '車両・交通', 'ガソリン代', 110, TRUE, FALSE) */
    private static final Pattern ACCOUNT_ROW = Pattern.compile(
            "\\('([^']+)',\\s*'([^']+)',\\s*'([^']+)',\\s*(\\d+),\\s*(TRUE|FALSE),\\s*(TRUE|FALSE)\\)");

    /** expense_account_aliases の VALUES 行: ('ガソリン代', 'ガソリン', 'V01') */
    private static final Pattern ALIAS_ROW = Pattern.compile(
            "\\('([^']+)',\\s*'([^']+)',\\s*'([^']+)'\\)");

    private List<SeedAccount> seededAccounts(String sql) {
        List<SeedAccount> out = new ArrayList<>();
        Matcher m = ACCOUNT_ROW.matcher(sql);
        while (m.find()) {
            out.add(new SeedAccount(m.group(1), m.group(2), m.group(3), "TRUE".equals(m.group(6))));
        }
        assertThat(out).as("科目シード行が解析できること").isNotEmpty();
        return out;
    }

    private List<SeedAlias> seededAliases(String sql) {
        // 別名の VALUES ブロックだけを切り出す（科目シードの行と混ざらないように）
        int start = sql.indexOf("INSERT INTO expense_account_aliases");
        assertThat(start).as("別名シードが存在すること").isGreaterThanOrEqualTo(0);
        int end = sql.indexOf(") AS v(alias, norm, code)", start);
        assertThat(end).as("別名シードの VALUES ブロック終端が見つかること").isGreaterThan(start);

        List<SeedAlias> out = new ArrayList<>();
        Matcher m = ALIAS_ROW.matcher(sql.substring(start, end));
        while (m.find()) {
            out.add(new SeedAlias(m.group(1), m.group(2), m.group(3)));
        }
        assertThat(out).as("別名シード行が解析できること").isNotEmpty();
        return out;
    }
}
