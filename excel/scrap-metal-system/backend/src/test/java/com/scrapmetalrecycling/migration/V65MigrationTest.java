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
 * V65 は Task 9 「灌入大王的判定」— 2026-08-29 worksheet の回答を
 * competitor_product_mappings.confirmation_status へ反映する。
 * ここでは実 DB を起動せず、SQL ファイルのテキストを固定資産として検証する
 * (V53MigrationTest と同じ方式)。
 */
@DisplayName("V65: 競合対照のオーナー確認結果を CONFIRMED / NOT_APPLICABLE へ反映")
class V65MigrationTest {

    private static final String PATH = "/db/migration/V65__confirm_competitor_mappings.sql";

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("SUNBEAM は V64 の移送対象外なので UPDATE ではなく INSERT ... ON CONFLICT DO UPDATE を使う")
    void usesUpsertNotPlainUpdate() {
        String sql = load(PATH);
        assertThat(sql).contains("INSERT INTO competitor_product_mappings");
        assertThat(sql).contains("ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET");
        // ブロック数と ON CONFLICT 節の数が一致していること(全ブロックが upsert 形であることの機械的チェック)
        int inserts = countOccurrences(sql, "INSERT INTO competitor_product_mappings");
        int onConflicts = countOccurrences(sql, "ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET");
        assertThat(inserts).isEqualTo(onConflicts).isGreaterThan(0);
    }

    @Test
    @DisplayName("CONFIRMED は 45 対照行・NOT_APPLICABLE は 42 対照行 (最終査読で z9 電動工具を移した後)")
    void confirmedAndNotApplicableRowCountsMatchReconciliation() {
        String sql = load(PATH);
        int confirmedRows = countOccurrences(sql, "'CONFIRMED', 'owner', NOW()");
        int notApplicableRows = countOccurrences(sql, "'NOT_APPLICABLE', 'owner', NOW()");
        assertThat(confirmedRows).isEqualTo(45);
        assertThat(notApplicableRows).isEqualTo(42);
        // 合計 87 行は変えていない —— 動いたのは z9 の 1 行の区分だけ。
        // 「減った」なら何かを取りこぼしている
        assertThat(confirmedRows + notApplicableRows).isEqualTo(87);
    }

    /**
     * z9（電動工具）は note 自身が「価格差は参考情報として扱う」と言っているのに
     * CONFIRMED だった。CONFIRMED は<b>アラートの根拠にしてよい</b>という意味なので、
     * note と矛盾する。しかもこの 1 行は全表で最大の乖離（約 -69%）を作り、
     * <b>毎日必ず鳴る</b>ため、日報がこの 1 行だけの通知になって信号が死ぬ。
     * 兄弟の 工業雑品 / 工業雑品(トランス) / 工業雑品(ホイスト) は同じ理由で
     * 既に NOT_APPLICABLE になっていた。
     */
    @Test
    @DisplayName("z9(電動工具)は NOT_APPLICABLE — 兄弟の工業雑品と同じ扱いに揃える")
    void electricToolIsNotApplicableLikeItsSiblings() {
        String sql = load(PATH);
        assertThat(sql)
                .as("電動工具の対照行が NOT_APPLICABLE で書かれていること")
                .contains("'SUNBEAM', '工業雑品(電動工具）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '電動工具'), 'NOT_APPLICABLE'");
        // note の説明文はそのまま残す（判断の根拠なので消さない）
        assertThat(sql).contains("価格差(約3倍)は別途参考情報として扱う");
    }

    /**
     * 自社品目の引き当ては、このリポジトリが V32/V33/V36/V38 と
     * {@code JapaneseNameNormalizer.SQL_NORMALIZED_NAME} で使っている
     * {@code translate(name,'():','（）：')} に揃える。
     *
     * <p>完全一致（{@code name = '...'}）だと、記号が半角のままの環境で
     * サブクエリが NULL を返し、{@code our_product_id} が NULL のまま
     * {@code confirmation_status} だけ CONFIRMED になる。
     * ローカル実測（2026-08-29）: 主档の「真鍮A（付物無）」を半角に変えると
     * 完全一致は NULL、translate 版は id=34 を返した。</p>
     */
    @Test
    @DisplayName("自社品目の引き当ては translate(name,'():','（）：') で行う（完全一致は残っていない）")
    void resolvesProductNamesThroughFullWidthNormalization() {
        String sql = load(PATH);
        assertThat(sql).contains("(SELECT id FROM products WHERE translate(name, '():', '（）：') = '");
        assertThat(sql)
                .as("記号差を吸収しない完全一致の引き当てが残っていないこと")
                .doesNotContain("(SELECT id FROM products WHERE name = '");
    }

    /**
     * 引き当てに失敗した行を「CONFIRMED なのに指す先が無い」まま残さない。
     *
     * <p>その行は後端から見ると永久に何もしない（画面は「対応品目なし」、日報には出ない）のに、
     * 対照表を人が見ると {@code confirmed_by='owner'} が付いていて「確認済み」に見える ——
     * 黙って壊れているのに直す必要が無いように見える、一番たちの悪い形。</p>
     *
     * <p>移行ごと落とす（{@code RAISE EXCEPTION}）ことはしない —— 品名が 1 つ違うだけで
     * 後端が起動しなくなると事故対応の幅が消えるため。UNCONFIRMED へ差し戻して
     * WARNING を出す（安全側で、かつ痕跡が残る）。</p>
     */
    @Test
    @DisplayName("引き当てに失敗した CONFIRMED 行は UNCONFIRMED へ差し戻して WARNING を出す")
    void demotesConfirmedRowsThatCouldNotResolveAProduct() {
        String sql = load(PATH);
        assertThat(sql).contains("WHERE confirmation_status = 'CONFIRMED'");
        assertThat(sql).contains("AND our_product_id IS NULL");
        assertThat(sql).contains("SET confirmation_status = 'UNCONFIRMED'");
        assertThat(sql).contains("RAISE WARNING");
        // 移行ごと落とす形にはしない
        assertThat(sql).doesNotContain("RAISE EXCEPTION");
    }

    @Test
    @DisplayName("q2(基板類): 大畑の実在7品目(S/A/B/C基板+防水基板+家電基板A/B)を要約文字列で代用せず個別に書く")
    void q2CoversAllSevenRealOhataBoardRows() {
        String sql = load(PATH);
        for (String boardName : new String[] {
                "'OHATA', 'S基板'", "'OHATA', 'A基板'", "'OHATA', 'B基板'", "'OHATA', 'C基板'",
                "'OHATA', '防水基板(樹脂基板)'", "'OHATA', '家電基板A(緑・青)'", "'OHATA', '家電基板B(茶・白)'",
        }) {
            assertThat(sql).as(boardName + " が q2 の対照として書かれていること").contains(boardName);
        }
        // recommended-verdicts.json の要約表記("S/A/B/C基板 他")をそのまま SQL リテラルにしていないこと
        assertThat(sql).doesNotContain("S/A/B/C基板 他");
    }

    @Test
    @DisplayName("our_product_id は products.name への名前解決(サブクエリ)で持つ — id を直書きしない")
    void resolvesOurProductByNameNotHardcodedId() {
        String sql = load(PATH);
        assertThat(sql).contains("(SELECT id FROM products WHERE translate(name, '():', '（）：') = '");
        // VALUES 行の our_product_id 位置に裸の数値リテラルが来ていないことを、
        // 「, 'CODE', '...', <数値>, 'CONFIRMED'」のような形が無いことで確認する
        Pattern bareIntBeforeStatus = Pattern.compile(",\\s*\\d+,\\s*'(CONFIRMED|NOT_APPLICABLE)'");
        assertThat(bareIntBeforeStatus.matcher(sql).find())
                .as("our_product_id を裸の整数で直書きした行が無いこと")
                .isFalse();
    }

    @Test
    @DisplayName("SUNBEAM/込中 は b2(真鍮B)と b6(メッキ砲金)が競合し大王未確認のため一切触らない")
    void doesNotTouchUnresolvedSunbeamKomichuu() {
        String sql = load(PATH);
        // 「込中」という文字列自体は skip の説明コメントに登場してよいが、
        // 実際に VALUES 行として書き込む形('SUNBEAM', '込中', ...) は存在しないこと
        assertThat(sql).doesNotContain("('SUNBEAM', '込中',");
    }

    @Test
    @DisplayName("キャプタイヤ(赤/白) は銅Aへ、雑線Aは大王確認の note 付きで CONFIRMED")
    void ownerConfirmedItemsArePresent() {
        String sql = load(PATH);
        assertThat(sql).contains("'SUNBEAM', '雑線A'");
        assertThat(sql).contains("大王が写真で確認");
        assertThat(sql).contains("キャプタイヤ(赤");
        assertThat(sql).contains("キャプタイヤ(白");
        assertThat(sql).contains("剥いた細い銅芯");
    }

    @Test
    @DisplayName("すべての VALUES 行が非空の note を持つ(根拠の無い CONFIRMED/NOT_APPLICABLE を許さない)")
    void everyRowHasANonTrivialNote() {
        String sql = load(PATH);
        // 各行は ('CODE', '...名前...', <id式>, 'STATUS', 'owner', NOW(), '<note>') の形。
        // note が空文字列 '' になっている行が無いことを確認する。
        assertThat(sql).doesNotContain("NOW(), '')")
                .doesNotContain("NOW(), '',");
    }

    @Test
    @DisplayName("z6/z7(ブレーカー)は同一競合行を奪い合うため our_product_id を NULL のまま残す")
    void breakerRowStaysUnlinkedDueToOneToManyConflict() {
        String sql = load(PATH);
        assertThat(sql).contains("雑品(ブレーカー");
        assertThat(sql).contains("NULL, 'NOT_APPLICABLE'");
    }

    private int countOccurrences(String haystack, String needle) {
        int count = 0;
        Matcher m = Pattern.compile(Pattern.quote(needle)).matcher(haystack);
        while (m.find()) count++;
        return count;
    }
}
