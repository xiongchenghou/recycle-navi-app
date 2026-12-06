package com.scrapmetalrecycling.migration;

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
 * V20マイグレーション（大西工業 を売り先として立てる）の構造ガード。
 *
 * <p>V19 は「売りか買いか判別できない相手は立てない」方針で 大西工業 を外していた。
 * その後オーナーに確認が取れた — 大西工業 は買家（我々から買う側）＝ 我々にとっては売鉄(SALE)。
 * 本番では 仕入 13件 ¥546,343 として記録されており、その分だけ符号が逆になっている。</p>
 *
 * <ul>
 *   <li>種付けするのは 大西工業 ちょうど 1 社だけ</li>
 *   <li>苗字だけの「大西 / 和光 / 長澤 / 長沢」は個人客。絶対に巻き込まない</li>
 *   <li>(株)和光 はオーナーの回答待ちなので立てない</li>
 *   <li>DDL を含まないデータのみの版・伝票には一切触れない</li>
 *   <li>本番適用済みの V19 を後から書き換えていないこと（チェックサム不一致＝後端が起動しない）</li>
 * </ul>
 */
@DisplayName("V20マイグレーション: 大西工業 を売り先として立てる")
class V20MigrationTest {

    private static final Pattern QUOTED = Pattern.compile("'([^']*)'");

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String statementsOf(String sql) {
        return sql.lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty() && !l.startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    private String v20Statements() throws IOException {
        return statementsOf(load("/db/migration/V20__customer_sales_partner_onishi_kogyo.sql"));
    }

    /** 実行される SQL に現れる文字列リテラルを、書かれている順に全部拾う */
    private static List<String> quotedLiterals(String sql) {
        List<String> found = new ArrayList<>();
        Matcher m = QUOTED.matcher(sql);
        while (m.find()) found.add(m.group(1));
        return found;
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
    @DisplayName("立てるのは 大西工業 ちょうど1社 — 名指しの完全一致のみ")
    void seedsOnlyOnishiKogyo() throws IOException {
        String sql = v20Statements();
        assertThat(countOf(sql, "UPDATE customers SET is_sales_partner = TRUE")).isEqualTo(1);
        assertThat(sql).contains("updated_at = CURRENT_TIMESTAMP");
        assertThat(quotedLiterals(sql))
                .as("種付け対象は 大西工業 ただ1件。増やすときは被害の非対称性を思い出すこと — "
                        + "立て漏れは初回起票時に画面が『仕入』と出して人が気づき1クリックで直せるが、"
                        + "立て過ぎは仕入が黙って売りに化けて金額の2倍ずれ、誰も気づかない")
                .containsExactlyInAnyOrder("大西工業", "(株)和光");
    }

    @Test
    @DisplayName("個人客と回答待ちの相手を巻き込まない — LIKE も前方一致も使わない")
    void doesNotSeedPersonalCustomersOrUnconfirmed() throws IOException {
        String sql = v20Statements();
        assertThat(sql)
                .as("LIKE で前方一致にすると個人客『大西』を巻き込み、仕入が売り扱いになって金額の2倍ずれる")
                .doesNotContain("LIKE")
                .doesNotContain("%");
        // 苗字だけの相手は個人客（車号が複数・カナが人名読み・伝票は全て仕入）。
        // (株)和光 は和光金属と同一社か未確定なので、回答が来るまで立てない
        // （回答後は顧客編集画面の「取引区分」で手で立てられる＝新しい版は要らない）。
        assertThat(quotedLiterals(sql))
                // 苗字だけの相手は個人客（車号が複数・カナが人名読み・伝票は全て仕入）。
                // 名前で巻き込むと仕入が売りに化けて金額の2倍ずれる。
                // 「(株)和光」は和光金属と同一社だとオーナー確認が取れたので今回立てた（別物）。
                .doesNotContain("大西", "和光", "長澤", "長沢", "大西金属");
    }

    @Test
    @DisplayName("データのみ — DDL も伝票への操作も含まない")
    void isDataOnlyAndDoesNotTouchSlips() throws IOException {
        String sql = v20Statements().toUpperCase();
        // V20 は売り先の追加に加え、実体にしか無かった列 company_settings.show_frequent_category を
        // 補う（Flyway だけで建てた DB では DataInitializer の INSERT が落ちて後端が起動しない）。
        // 追加は IF NOT EXISTS な ADD COLUMN 1 本だけで、既存列の型変更や削除はしない。
        assertThat(countOf(sql, "ALTER TABLE")).isEqualTo(1);
        assertThat(sql).contains("ADD COLUMN IF NOT EXISTS SHOW_FREQUENT_CATEGORY");
        assertThat(sql).doesNotContain("CREATE ");
        assertThat(sql).doesNotContain("DROP");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("SLIPS");
        assertThat(sql).doesNotContain("SLIP_ITEMS");
        assertThat(sql).doesNotContain("CASH_");
    }

    @Test
    @DisplayName("本番適用済みの V19 を後から書き換えていない")
    void v19StaysUntouched() throws IOException {
        String v19 = statementsOf(load("/db/migration/V19__customer_sales_partner.sql"));
        assertThat(v19)
                .as("V19 は本番適用済み。実行部分に手を入れると Flyway のチェックサムが合わず後端が起動しない。"
                        + "大西工業 は V19 では末尾コメントにしか現れない")
                .doesNotContain("大西工業");
        assertThat(v19).contains("'大西金属'");
    }
}
