package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Payment;
import com.scrapmetalrecycling.entity.Shipment;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V26マイグレーション（売鉄管理 F8 の地基）の構造ガード。
 *
 * <p>三つの独立した空白を一度に埋める:
 * <ul>
 *   <li>customers.sales_closing_day / sales_payment_day — 売掛の回収条件。
 *       V7 の closing_day/payment_day は仕入(買掛)語義で、既買既売の相手
 *       （大西工業など）は両側の条件が異なるため別列にする。</li>
 *   <li>shipments.tax_rate — V25 が自留した課題。「手動出荷は税率を記録できず
 *       事後検算ができない」。派生行は slips.tax_rate から回填し、
 *       NULL の意味（旧内税10%確定・再計算しない）を V25 と同構に保つ。</li>
 *   <li>payments.status/voided_at/voided_by — 入金取消（F8-C）用。
 *       purchase_payments の ACTIVE/VOIDED を鏡映。</li>
 * </ul>
 */
@DisplayName("V26マイグレーション: 売掛回収条件・出荷税率・入金取消列")
class V26MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v26() throws IOException {
        return load("/db/migration/V26__sales_receivable_foundation.sql");
    }

    @Test
    @DisplayName("customers に売掛回収条件2列を NULL 可 + CHECK(1-31) で足す")
    void addsSalesTermColumns() throws IOException {
        String sql = v26();
        for (String col : new String[]{"sales_closing_day", "sales_payment_day"}) {
            assertThat(sql)
                    .as(col + " を IF NOT EXISTS で足すこと")
                    .containsPattern("ADD COLUMN IF NOT EXISTS\\s+" + col);
            assertThat(sql)
                    .as(col + " に 1-31 の CHECK を張ること（31=月末扱いの規約は V7 と同じ）")
                    .containsPattern(col + "\\s+BETWEEN 1 AND 31");
        }
        // 既存行に埋める値は無いので NOT NULL にはしない
        String columnLines = Arrays.stream(sql.split("\n"))
                .filter(l -> l.contains("ADD COLUMN") && l.contains("sales_"))
                .reduce("", (a, b) -> a + "\n" + b);
        assertThat(columnLines).doesNotContain("NOT NULL");
    }

    @Test
    @DisplayName("shipments.tax_rate は派生元 slips.tax_rate から回填し、NULL 行は NULL のまま")
    void backfillsTaxRateFromDerivedSlipOnly() throws IOException {
        String sql = v26();
        assertThat(sql).containsPattern("ALTER TABLE shipments[\\s\\S]{0,80}ADD COLUMN IF NOT EXISTS\\s+tax_rate");
        // 回填は「派生行 × 元伝票に税率がある」場合だけ。
        // slips.tax_rate IS NULL（V25 以前の内税）と MANUAL 行を巻き込むと
        // 「NULL=旧内税・再計算しない」という V25 の意味論が壊れる。
        assertThat(sql).contains("s.source = 'SLIP'");
        assertThat(sql).contains("sl.tax_rate IS NOT NULL");
        assertThat(sql).contains("s.tax_rate IS NULL");
        // 税率の妥当域は V25 と同じ 0-100 の CHECK
        assertThat(sql).contains("ck_shipments_tax_rate_range");
    }

    @Test
    @DisplayName("payments に取消列（status/voided_at/voided_by）を足し status に索引を張る")
    void addsPaymentVoidColumns() throws IOException {
        String sql = v26();
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS\\s+status\\s+VARCHAR\\(20\\)\\s+NOT NULL DEFAULT 'ACTIVE'");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS\\s+voided_at");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS\\s+voided_by");
        assertThat(sql).contains("idx_payment_status");
    }

    @Test
    @DisplayName("冪等 — 全 DDL が IF NOT EXISTS / DROP CONSTRAINT IF EXISTS 形")
    void isIdempotent() throws IOException {
        String sql = v26();
        // ADD COLUMN は全て IF NOT EXISTS
        Arrays.stream(sql.split("\n"))
                .filter(l -> l.contains("ADD COLUMN"))
                .forEach(l -> assertThat(l).as("ADD COLUMN は冪等に: " + l).contains("IF NOT EXISTS"));
        // CHECK 約束は DROP IF EXISTS → ADD の順（再実行で重複エラーにしない）
        Arrays.stream(sql.split("\n"))
                .filter(l -> l.contains("ADD CONSTRAINT"))
                .forEach(l -> {
                    String name = l.replaceAll(".*ADD CONSTRAINT\\s+(\\S+).*", "$1");
                    assertThat(sql).as("制約 " + name + " は先に DROP IF EXISTS すること")
                            .contains("DROP CONSTRAINT IF EXISTS " + name);
                });
    }

    @Test
    @DisplayName("エンティティに新列のフィールドが生えている")
    void entitiesCarryNewColumns() {
        assertThat(Arrays.stream(Customer.class.getDeclaredFields()).map(f -> f.getName()))
                .contains("salesClosingDay", "salesPaymentDay");
        assertThat(Arrays.stream(Shipment.class.getDeclaredFields()).map(f -> f.getName()))
                .contains("taxRate");
        assertThat(Arrays.stream(Payment.class.getDeclaredFields()).map(f -> f.getName()))
                .contains("status", "voidedAt", "voidedBy");
    }

    @Test
    @DisplayName("schema.sql（新規構築用）にも同じ列がある")
    void schemaMirrorsMigration() throws IOException {
        String schema = load("/schema.sql");
        for (String needle : new String[]{
                "sales_closing_day", "sales_payment_day",
                "ck_customers_sales_closing_day", "ck_customers_sales_payment_day",
                "ck_shipments_tax_rate_range",
                "idx_payment_status"}) {
            assertThat(schema).as("schema.sql に " + needle + " があること").contains(needle);
        }
        assertThat(schema).containsPattern("ALTER TABLE shipments ADD COLUMN IF NOT EXISTS tax_rate");
        assertThat(schema).containsPattern("ALTER TABLE payments ADD COLUMN IF NOT EXISTS status");
    }
}
