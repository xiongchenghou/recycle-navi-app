package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.entity.Customer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V19マイグレーション（顧客の売り先フラグ）の構造ガード。
 *
 * <p>伝票が仕入か売鉄かを顧客名の完全一致で決めていたため、表記ゆれ
 * （富士繫/富士繁、日高金属/日高金属(株)、大西金属/大西金属株式会社 …）が
 * すべて仕入に落ち、正しく判定できていた額の 2 倍以上・5.5 億円超を取りこぼしていた。
 * 判定材料を名前から顧客マスタのフラグへ移す。
 *
 * <ul>
 *   <li>足すのは customers.is_sales_partner 列ひとつだけ</li>
 *   <li>種付けは名指しの IN リストのみ（LIKE は別法人を巻き込んで逆向きに壊す）</li>
 *   <li>破壊的操作を含まない・伝票側には一切触れない（伝票の救済はしない）</li>
 *   <li>Lombok の getter 名が getIsSalesPartner であること（JSON キーと列名解決の前提）</li>
 * </ul>
 */
@DisplayName("V19マイグレーション: 顧客の売り先フラグ")
class V19MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v19() throws IOException {
        return load("/db/migration/V19__customer_sales_partner.sql");
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String v19Statements() throws IOException {
        return v19().lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty() && !l.startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    private static int countOf(String haystack, String needle) {
        int count = 0, from = 0, i;
        while ((i = haystack.indexOf(needle, from)) >= 0) {
            count++;
            from = i + needle.length();
        }
        return count;
    }

    @Test
    @DisplayName("ちょうど1本の ALTER TABLE で is_sales_partner 列だけを足す")
    void addsOnlyTheFlagColumn() throws IOException {
        String sql = v19Statements();
        assertThat(sql).contains(
                "ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_sales_partner BOOLEAN NOT NULL DEFAULT FALSE");
        assertThat(countOf(sql, "ALTER TABLE")).isEqualTo(1);
        assertThat(countOf(sql, "ADD COLUMN")).isEqualTo(1);
    }

    @Test
    @DisplayName("種付けは名指しの IN リストのみ — LIKE で別法人を巻き込まない")
    void seedsByExactNamesOnly() throws IOException {
        String sql = v19Statements();
        assertThat(countOf(sql, "UPDATE customers SET is_sales_partner = TRUE")).isEqualTo(1);
        assertThat(sql)
                .as("LIKE は『大西金属』と『大西工業』のような別法人を巻き込み、仕入を売り扱いにする")
                .doesNotContain("LIKE");
        // 2026-08-02 に本番データで照合し、売り先と確定できた相手だけを立てている。
        // 立て漏れは初回起票時に画面が「仕入」と出すので人が気づき1クリックで直せるが、
        // 立て過ぎは仕入が黙って売りに化けて金額の2倍ずれ、誰も気づかない。
        // 非対称なので保守側に倒す — 迷ったら立てない。
        for (String name : new String[]{
                "富士繫", "富士繁", "和光金属", "大西金属", "大西金属株式会社",
                "長澤メタル", "長澤メタル(株)", "富樫工業", "富樫工業(株)",
                "日高金属", "日高金属(株)",
                "(株)ジャパンエクスポートインポート", "（有）ジャパンエクスポートインポート",
                "神鋼商事（株）"}) {
            assertThat(sql).as("種付け対象に含まれること: " + name).contains("'" + name + "'");
        }
        // 苗字だけの相手は個人客（車号が複数・カナが人名読み・伝票は全て仕入）。
        // 名前で巻き込むと仕入が売りに化けるので、単独では絶対に立てない。
        for (String personal : new String[]{"'大西'", "'和光'", "'長澤'", "'長沢'"}) {
            assertThat(sql)
                    .as("個人客の苗字を単独で種付けしていないこと: " + personal)
                    .doesNotContain(personal + ",")
                    .doesNotContain(personal + "\n");
        }
    }

    @Test
    @DisplayName("伝票には一切触れない（誤判定済み伝票の救済はしない — 全消去されるため）")
    void doesNotTouchSlips() throws IOException {
        String sql = v19Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("SLIPS");
        assertThat(sql).doesNotContain("SLIP_ITEMS");
        assertThat(sql).doesNotContain("CASH_");
    }

    @Test
    @DisplayName("schema.sql ミラー（新規インストール経路にも同じ列がある）")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V19");
        assertThat(schema).contains(
                "ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_sales_partner BOOLEAN NOT NULL DEFAULT FALSE");
    }

    @Test
    @DisplayName("Customer.isSalesPartner は Boolean（primitive にすると JSON キーが化ける）")
    void entityFieldIsBoxedBoolean() throws NoSuchFieldException, NoSuchMethodException {
        assertThat(Customer.class.getDeclaredField("isSalesPartner").getType())
                .as("primitive boolean だと Lombok が isSalesPartner() を生成し、"
                        + "JSON プロパティが salesPartner に化けて前端が読めなくなる")
                .isEqualTo(Boolean.class);
        assertThat(Customer.class.getMethod("getIsSalesPartner").getReturnType())
                .isEqualTo(Boolean.class);
    }
}
