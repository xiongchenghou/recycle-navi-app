package com.scrapmetalrecycling.service;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 競合サイトからの抽出。
 *
 * <p>本番 283 行の品名は <b>39 種すべてが欠片</b>だった。原因は抽出が
 * DOM の品目境界を見ず、本文全体に「品名 + 数字 + 円」の正規表現をかけていたこと。
 * 区切りの無い本文で正規表現が前へ貪るので、</p>
 * <ul>
 *   <li>前の品目の単位表記が次の品目名に食い込む → {@code kg(税込) 家電線}</li>
 *   <li>品名が閉じ括弧で終わるとそこだけ残る → {@code )}、{@code 号銅)}</li>
 *   <li>フッタの住所の後ろに数字があれば品名扱い → {@code 〒583-0847 大阪府…}（94 行）</li>
 * </ul>
 * <p>ここで守るのは <b>品目の境界を跨がないこと</b> と、
 * <b>取れないときは 0 件で鳴らす（拾い直して汚さない）</b>こと。</p>
 *
 * <p>HTML は 2026-08-04 に実際に取得したページの構造をそのまま縮めたもの。</p>
 */
@DisplayName("競合価格: ページからの抽出")
class CompetitorScrapeExtractionTest {

    private final CompetitorPriceScraperService service =
            new CompetitorPriceScraperService(null, null, null, null, null, null);

    // 実ページどおり: 1 品目 = 1 テーブル、品名行は td 1 つ（colspan=2）
    private static final String SHINEI_HTML = """
        <html><body>
        <figure><table><tbody>
          <tr class="cssHINMOKU"><td colspan="2"><strong>鉄くず</strong></td></tr>
          <tr class="cssKAKAKU"><td class="cssKAKAKU_yen">48～</td>
                                <td class="cssKAKAKU_label">円/kg(税込)</td></tr>
        </tbody></table></figure>
        <figure><table><tbody>
          <tr class="cssHINMOKU"><td colspan="2"><strong>1号銅</strong></td></tr>
          <tr class="cssKAKAKU"><td class="cssKAKAKU_yen">2050～</td>
                                <td class="cssKAKAKU_label">円/kg(税込)</td></tr>
        </tbody></table></figure>
        <figure><table><tbody>
          <tr class="cssHINMOKU"><td colspan="2"><strong>アルミガラ（鍋・脚立等）</strong></td></tr>
          <tr class="cssKAKAKU"><td class="cssKAKAKU_yen">280～</td>
                                <td class="cssKAKAKU_label">円/kg(税込)</td></tr>
        </tbody></table></figure>
        <p>お問い合わせ 0120-000-000 まで</p>
        </body></html>
        """;

    // 実ページどおり: li が品目の境界。価格は <small> で単位が分かれている
    private static final String OHATA_HTML = """
        <html><body>
        <div id="item">
          <div id="carousel"><div class="wrapper"><ul>
            <li><a href="/scrap_pika.html">
              <div class="item_name">ピカ線(特一号銅線・ピカ銅・1号銅)</div>
              <div class="up"><img src="up.gif" alt="価格UP！"></div>
              <div class="up_price">2,200<small>円/kg(税込)</small></div>
            </a></li>
            <li><a href="/scrap_katei.html">
              <div class="item_name">家電線</div>
              <div class="up_price">650<small>円/kg(税込)</small></div>
            </a></li>
            <li><a href="/scrap_zatsu.html">
              <div class="item_name">雑電線(銅率65%)</div>
              <div class="up_price">1,260<small>円/kg(税込)</small></div>
            </a></li>
          </ul></div></div>
        </div>
        <footer>〒583-0847 大阪府羽曳野市大黒93-1 〒573-0171 大阪府枚方市北山1-4-2 TEL 0120-1
        </footer>
        </body></html>
        """;

    // サンビーム: 品目は dl.cat-children の table 内。th（内に a）が品名、td が価格。
    // 分類見出しの .cat-price（「31.0円〜41.0円」）は<b>分類の範囲であって品目価格ではない</b>。
    private static final String SUNBEAM_HTML = """
        <html><body>
        <ul class="kakaku-category-list">
          <li>
            <div class="cat-img"><a href="/kakaku/iron/"><span class="cat-name">鉄類</span></a></div>
            <div class="cat-price">31.0円〜41.0円<small>（税抜）</small></div>
            <dl class="cat-children"><dt>鉄類</dt><dd><table>
              <tr><th><a href="/kakaku/iron/iron2/">ガス切り材</a></th><td>&yen;33.0/kg</td></tr>
              <tr><th><a href="/kakaku/iron/iron5/">プレス材・サイディング材【要相談】</a></th><td>【要相談】</td></tr>
            </table></dd></dl>
          </li>
          <li>
            <div class="cat-img"><a href="/kakaku/wire/"><span class="cat-name">電線類</span></a></div>
            <div class="cat-price">1.0円〜1,725.0円<small>（税抜）</small></div>
            <dl class="cat-children"><dt>電線類</dt><dd><table>
              <tr><th><a href="/kakaku/wire/w1/">雑線A</a></th><td>&yen;645.0/kg</td></tr>
              <tr><th><a href="/kakaku/wire/w2/">８割線</a></th><td>&yen;1,360.0/kg</td></tr>
              <tr><th><a href="/kakaku/wire/w3/">半田</a></th><td>【預かり検収】</td></tr>
              <tr><th><a href="/kakaku/wire/w4/">家電雑品（下雑品）</a></th><td>&yen;5.0〜/kg</td></tr>
            </table></dd></dl>
          </li>
        </ul>
        <p>2026年08月22日 更新</p>
        <p>※価格は全て税抜の価格となります。</p>
        </body></html>
        """;

    private Document parse(String html) {
        return Jsoup.parse(html);
    }

    @Test
    @DisplayName("新栄: 品名行と価格行が別でも正しく組にする（旧実装は全表 0 件だった）")
    void extractsShineiPairs() {
        List<CompetitorPriceScraperService.RawRow> rows = service.extractShinei(parse(SHINEI_HTML));

        assertThat(rows).hasSize(3);
        assertThat(rows.get(0).name()).isEqualTo("鉄くず");
        assertThat(rows.get(0).price()).isEqualByComparingTo("48");
        assertThat(rows.get(1).name()).isEqualTo("1号銅");
        assertThat(rows.get(1).price()).isEqualByComparingTo("2050");
        // 括弧つきの品名も 1 文字も削らない
        assertThat(rows.get(2).name()).isEqualTo("アルミガラ（鍋・脚立等）");
    }

    @Test
    @DisplayName("大畑: li の境界を跨がない —「kg(税込) 家電線」が二度と生まれない")
    void extractsOhataPairsWithoutBleeding() {
        List<CompetitorPriceScraperService.RawRow> rows = service.extractOhata(parse(OHATA_HTML));

        assertThat(rows).hasSize(3);
        assertThat(rows).extracting(r -> r.name())
                .containsExactly("ピカ線(特一号銅線・ピカ銅・1号銅)", "家電線", "雑電線(銅率65%)");
        // 前の品目の単位が次の品名に食い込んでいないこと
        assertThat(rows).noneMatch(r -> r.name().contains("税込"));
        assertThat(rows).noneMatch(r -> r.name().startsWith("kg"));
        // 閉じ括弧だけの欠片も出ない
        assertThat(rows).noneMatch(r -> r.name().equals(")"));
    }

    @Test
    @DisplayName("価格は <small> の単位を含んでいても数値だけ読む")
    void readsPriceIgnoringUnitMarkup() {
        List<CompetitorPriceScraperService.RawRow> rows = service.extractOhata(parse(OHATA_HTML));
        assertThat(rows.get(0).price()).isEqualByComparingTo("2200");
        assertThat(rows.get(2).price()).isEqualByComparingTo("1260");
    }

    @Test
    @DisplayName("フッタの住所は品名にならない（本番で 94 行を占めていた）")
    void ignoresFooterAddress() {
        List<CompetitorPriceScraperService.RawRow> rows = service.extractOhata(parse(OHATA_HTML));
        assertThat(rows).noneMatch(r -> r.name().contains("〒"));
        assertThat(rows).noneMatch(r -> r.name().contains("大阪府"));
    }

    @Test
    @DisplayName("サイト改装でセレクタが外れたら 0 件 — 本文から拾い直して汚さない")
    void returnsEmptyWhenSelectorsMiss() {
        // 価格も品名も本文には存在するが、期待する構造ではない
        Document renewed = parse("""
            <html><body><div class="new-layout">
              <span>ピカ線</span><span>2,200円/kg</span>
              <span>家電線</span><span>650円/kg</span>
            </div></body></html>
            """);

        assertThat(service.extractOhata(renewed)).isEmpty();
        assertThat(service.extractShinei(renewed)).isEmpty();
    }

    @Test
    @DisplayName("価格が読めない品目は捨てる（品名だけ保存して 0 円扱いにしない）")
    void skipsRowsWithoutReadablePrice() {
        Document doc = parse("""
            <html><body><div id="item"><ul>
              <li><div class="item_name">お問い合わせ品</div>
                  <div class="up_price"><small>応相談</small></div></li>
              <li><div class="item_name">家電線</div>
                  <div class="up_price">650<small>円/kg(税込)</small></div></li>
            </ul></div></body></html>
            """);

        List<CompetitorPriceScraperService.RawRow> rows = service.extractOhata(doc);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).name()).isEqualTo("家電線");
    }

    /**
     * ズレ検知の中の曖昧一致（{@code resolveToKnownKey}）は最長の見出しを採る。
     *
     * <p>2026-08-29 の最終査読までは同じ規則が {@code findMappedName} にもあり、そちらが
     * <b>「その行の自社品目は何か」を決めていた</b>。いまその判断は対照表
     * （{@code competitor_product_mappings}）の完全一致だけが持つ
     * （{@code CompetitorPriceScraperServiceLatestTest} が固定）ので、
     * 最長一致の規則が残っているのは<b>ズレ検知の中だけ</b>。</p>
     */
    @Test
    @DisplayName("ズレ検知の寄せは最長の見出しを採る —「ステンレスガラ」を「ステンレス」に吸わせない")
    void mapsToLongestMatchingKey() throws Exception {
        java.lang.reflect.Method m = CompetitorPriceScraperService.class.getDeclaredMethod(
                "resolveToKnownKey", String.class, java.util.Set.class);
        m.setAccessible(true);

        // 先に並んでいるのは短いほう
        java.util.Set<String> keys = new java.util.LinkedHashSet<>(
                java.util.List.of("ステンレス", "ステンレスガラ"));

        assertThat(m.invoke(service, "ステンレスガラ（鍋）", keys)).isEqualTo("ステンレスガラ");
        assertThat(m.invoke(service, "ステンレス", keys)).isEqualTo("ステンレス");
    }

    // ========================================================================
    // 対照表の表記（2026-08-08 オーナー指摘「相手にも同じ商品が在るのに空欄が多い」）
    //
    // ⚠️ PRODUCT_MAPPING は 2026-08-29 に<b>実行時から退役</b>した（対照の権威は
    //    competitor_product_mappings）。以下の 2 例はその<b>歴史的記録としての整合</b>を
    //    見ているだけで、本番の挙動は守っていない。挙動の守衛は
    //    CompetitorPriceScraperServiceLatestTest 側。
    // ========================================================================

    @SuppressWarnings("unchecked")
    private java.util.Map<String, java.util.Map<String, String>> productMapping() throws Exception {
        java.lang.reflect.Field f = CompetitorPriceScraperService.class.getDeclaredField("PRODUCT_MAPPING");
        f.setAccessible(true);
        return (java.util.Map<String, java.util.Map<String, String>>) f.get(null);
    }

    /**
     * 対照表が指す自社品目名は<b>記号が全角</b>であること。
     *
     * <p>2026-08-05 に主档を全角化した V32 の直後から、括弧を含む 6 品目
     * （真鍮A / 一本線 / F線 / アルミガラ / ステンレスA / ステンレスB）が
     * <b>バッジは出るのに自社価格が空欄</b>という状態で 3 日間表示されていた。
     * 対照表だけが半角のまま取り残され、突き合わせが完全一致だったため。</p>
     *
     * <p>照合側は {@code findOurPrice} が記号差を吸収するので実害は消えているが、
     * 表記が混ざったままだと「主档はこう書いてある」という誤読が残る。
     * <b>主档の品目名や単価には依存しない</b>ので、オーナーが品目を増減・改名しても
     * このテストが誤って落ちることはない。</p>
     */
    @Test
    @DisplayName("対照表の自社品目名は記号が全角（V32 の全角化に取り残されない）")
    void mappedNamesUseFullWidthSymbols() throws Exception {
        productMapping().forEach((competitor, table) ->
                table.forEach((theirName, ourName) -> {
                    if (ourName == null) return;   // 自社に該当品目が無いことの明示は正当
                    assertThat(ourName)
                            .as("%s の「%s」→「%s」に半角の記号が残っている", competitor, theirName, ourName)
                            .isEqualTo(com.scrapmetalrecycling.util.JapaneseNameNormalizer.normalize(ourName));
                }));
    }

    /**
     * 「込砲金」が付物無しの砲金に吸われないこと（ズレ検知の寄せ規則）。
     *
     * <p>曖昧一致は「含む・最長キー」なので、明示しないと
     * 「込砲金（バルブ砲金）」は「砲金」に当たってしまう。込＝付物ありで別品目。</p>
     */
    @Test
    @DisplayName("込砲金は「込砲金」へ寄る — 見出し「砲金」に吸われない")
    void komiHoukinDoesNotFallIntoPlainHoukin() throws Exception {
        java.lang.reflect.Method m = CompetitorPriceScraperService.class.getDeclaredMethod(
                "resolveToKnownKey", String.class, java.util.Set.class);
        m.setAccessible(true);
        java.util.Set<String> ohataKeys = productMapping().get("OHATA").keySet();

        assertThat(m.invoke(service, "込砲金(バルブ砲金)", ohataKeys)).isEqualTo("込砲金");
        assertThat(m.invoke(service, "砲金(青銅)_付物なし", ohataKeys)).isEqualTo("砲金");
    }

    // ========================================================================
    // サンビーム（相模原）— Task 3
    // ========================================================================

    @Test
    @DisplayName("サンビーム: 品目行だけを取り、分類の範囲表示は取らない")
    void sunbeam_takes_item_rows_only() {
        List<CompetitorPriceScraperService.RawRow> rows =
                service.extractSunbeam(Jsoup.parse(SUNBEAM_HTML));

        assertThat(rows).extracting(CompetitorPriceScraperService.RawRow::name)
                .containsExactly("ガス切り材", "雑線A", "８割線", "家電雑品（下雑品）");

        // 分類見出しの「31.0円〜41.0円」を品目として拾っていないこと
        assertThat(rows).extracting(CompetitorPriceScraperService.RawRow::name)
                .doesNotContain("鉄類", "電線類");
    }

    @Test
    @DisplayName("サンビーム: 【要相談】【預かり検収】は価格ではないので落とす")
    void sunbeam_drops_non_numeric_prices() {
        List<CompetitorPriceScraperService.RawRow> rows =
                service.extractSunbeam(Jsoup.parse(SUNBEAM_HTML));

        // 「プレス材・サイディング材【要相談】」「半田」は行ごと落ちる。
        // 0 円として保存すると、自社より安いという嘘の価格差になる。
        assertThat(rows).extracting(CompetitorPriceScraperService.RawRow::name)
                .doesNotContain("プレス材・サイディング材【要相談】", "半田");
    }

    @Test
    @DisplayName("サンビーム: 「¥5.0〜」の行は下限表示として印を付ける")
    void sunbeam_marks_lower_bound_rows() {
        List<CompetitorPriceScraperService.RawRow> rows =
                service.extractSunbeam(Jsoup.parse(SUNBEAM_HTML));

        // サイト全体は確定値だが、この 1 行だけ「〜」が付く。
        // 站点レベルの属性だけで EXACT と決めつけると、下限を確定価格として比較してしまう。
        assertThat(rows).filteredOn(r -> r.name().equals("家電雑品（下雑品）"))
                .singleElement()
                .satisfies(r -> assertThat(r.lowerBound()).isTrue());

        assertThat(rows).filteredOn(r -> r.name().equals("雑線A"))
                .singleElement()
                .satisfies(r -> assertThat(r.lowerBound()).isFalse());
    }

    @Test
    @DisplayName("サンビーム: 相手が自称する更新日を読む（取得日ではない）")
    void sunbeam_reads_self_declared_update_date() {
        assertThat(service.extractSunbeamUpdatedAt(Jsoup.parse(SUNBEAM_HTML)))
                .isEqualTo(java.time.LocalDate.of(2026, 8, 22));
    }

    // ========================================================================
    // 新栄・大畑の自称更新日 — Task 6
    // ========================================================================

    @Test
    @DisplayName("新栄: 「最終更新日：2026/8/29」を読む")
    void shinei_reads_self_declared_update_date() {
        Document doc = Jsoup.parse("<html><body><p>最終更新日：2026/8/29</p></body></html>");
        assertThat(service.extractShineiUpdatedAt(doc))
                .isEqualTo(java.time.LocalDate.of(2026, 8, 29));
    }

    @Test
    @DisplayName("大畑: 「2026年08月29日 午前8時」から日付だけ読む")
    void ohata_reads_self_declared_update_date() {
        Document doc = Jsoup.parse("<html><body><p>2026年08月29日 午前8時</p></body></html>");
        assertThat(service.extractOhataUpdatedAt(doc))
                .isEqualTo(java.time.LocalDate.of(2026, 8, 29));
    }

    /**
     * 実ページ（2026-08-29 取得）どおりの並び。日付は 15 箇所あり、価格表の更新日は
     * そのうち 1 つ。以前は錨の無い正規表現を本文全体に掛けており、
     * <b>「文書順で最初に来た日付らしい文字列」</b>を相手の自称更新日として記帳していた。
     */
    @Test
    @DisplayName("大畑: お知らせ・沿革・建値の日付を更新日と読み違えない（#item の見出しに錨を張る）")
    void ohata_update_date_is_anchored_to_the_price_section() {
        Document doc = Jsoup.parse("""
            <html><body>
              <section class="news">
                <p>2025/12/26更新 2024年12月01日より、中古車の売買を始めました。</p>
                <p>2019年3月22日 新たにユンボを導入いたしました</p>
              </section>
              <div id="item">
                <h2>新着買取 <span>(税込み価格)</span> (2026年08月29日 午前8時) 大畑商事全店舗で同価格</h2>
                <ul><li><div class="item_name">家電線</div>
                        <div class="up_price">650<small>円/kg(税込)</small></div></li></ul>
              </div>
              <div class="tatene">相場 建値 情報 2026年8月25日(火) 09:24 現在</div>
              <footer>&copy; 2018年2月5日 大畑商事</footer>
            </body></html>
            """);

        // 文書順の最初は「2024年12月01日」。錨が無ければそれを拾っていた
        assertThat(service.extractOhataUpdatedAt(doc))
                .isEqualTo(java.time.LocalDate.of(2026, 8, 29));
    }

    @Test
    @DisplayName("大畑: 価格を読む節に更新日が無ければ null — 節の外の日付を拾いに行かない")
    void ohata_does_not_wander_outside_the_price_section() {
        Document doc = Jsoup.parse("""
            <html><body>
              <p>2019年3月22日 午前9時 新たにユンボを導入いたしました</p>
              <div id="item">
                <h2>新着買取 (税込み価格) 大畑商事全店舗で同価格</h2>
                <ul><li><div class="item_name">家電線</div>
                        <div class="up_price">650<small>円/kg(税込)</small></div></li></ul>
              </div>
            </body></html>
            """);

        assertThat(service.extractOhataUpdatedAt(doc)).isNull();
    }

    @Test
    @DisplayName("更新日が書いていなければ null（取得日で代用しない）")
    void missing_update_date_yields_null() {
        Document doc = Jsoup.parse("<html><body><p>価格表</p></body></html>");
        assertThat(service.extractShineiUpdatedAt(doc)).isNull();
        assertThat(service.extractOhataUpdatedAt(doc)).isNull();
    }

    // ========================================================================
    // 下限表示は<b>行ごとに実測する</b>（2026-08-29 最終査読 I3）
    // ========================================================================

    /**
     * 新栄の「45～」は今日たまたま全品そうなだけで、コードが固定してよい事実ではない。
     *
     * <p>以前は {@code extractShinei} が {@code new RawRow(name, price, true)} と
     * 直書きしており、<b>相手が確定価格へ変えても永久に PRICE_FORM ゲートで落ち続ける</b>
     * 形になっていた。判定規則はサンビーム（「〜」の有無）と同じにする。</p>
     */
    @Test
    @DisplayName("新栄: 下限表示は行ごとに「〜」を見て決める（true の直書きではない）")
    void shinei_detects_lower_bound_per_row() {
        Document doc = parse("""
            <html><body>
            <figure><table><tbody>
              <tr class="cssHINMOKU"><td colspan="2"><strong>鉄くず</strong></td></tr>
              <tr class="cssKAKAKU"><td class="cssKAKAKU_yen">45～</td>
                                    <td class="cssKAKAKU_label">円/kg(税込)</td></tr>
            </tbody></table></figure>
            <figure><table><tbody>
              <tr class="cssHINMOKU"><td colspan="2"><strong>1号銅</strong></td></tr>
              <tr class="cssKAKAKU"><td class="cssKAKAKU_yen">2050</td>
                                    <td class="cssKAKAKU_label">円/kg(税込)</td></tr>
            </tbody></table></figure>
            </body></html>
            """);

        List<CompetitorPriceScraperService.RawRow> rows = service.extractShinei(doc);

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).lowerBound()).isTrue();    // 「45～」＝下限
        assertThat(rows.get(1).lowerBound()).isFalse();   // 印が無い＝確定値
    }

    @Test
    @DisplayName("実ページの新栄は全 3 行が下限表示（今日の事実。直書きを外しても結論は変わらない）")
    void shinei_real_page_rows_are_all_lower_bound_today() {
        List<CompetitorPriceScraperService.RawRow> rows = service.extractShinei(parse(SHINEI_HTML));
        assertThat(rows).allMatch(CompetitorPriceScraperService.RawRow::lowerBound);
    }

    // ========================================================================
    // 価格は小数まで読む（2026-08-29 最終査読 I7）
    // ========================================================================

    @Test
    @DisplayName("サンビームの「¥33.0/kg」は 33.0 として読む（整数部で切らない）")
    void sunbeam_reads_decimal_prices() {
        List<CompetitorPriceScraperService.RawRow> rows =
                service.extractSunbeam(Jsoup.parse(SUNBEAM_HTML));

        assertThat(rows).filteredOn(r -> r.name().equals("ガス切り材"))
                .singleElement()
                .satisfies(r -> assertThat(r.price()).isEqualByComparingTo("33.0"));
        assertThat(rows).filteredOn(r -> r.name().equals("８割線"))
                .singleElement()
                .satisfies(r -> assertThat(r.price()).isEqualByComparingTo("1360.0"));
    }

    @Test
    @DisplayName("小数の端数を落とさない（¥12.5 を 12 にしない）")
    void keeps_the_fraction() {
        Document doc = parse("""
            <html><body><div id="item"><ul>
              <li><div class="item_name">端数のある品目</div>
                  <div class="up_price">&yen;12.5<small>/kg</small></div></li>
            </ul></div></body></html>
            """);

        assertThat(service.extractOhata(doc)).singleElement()
                .satisfies(r -> assertThat(r.price()).isEqualByComparingTo("12.5"));
    }

    /**
     * ¥1 未満は<b>捨てる</b>（範囲は 1〜99,999 円/kg のまま）。
     *
     * <p>旧実装はここで一番危ない外し方をしていた ——「0.5」の「0」を掴んで範囲外で捨て、
     * <b>次の一致「5」を価格として採用</b>する。0.5 円の品目が 5 円として記帳され、
     * 10 倍の嘘が静かに入る。捨てれば行が消えるだけで、嘘の価格差は出ない。</p>
     */
    @Test
    @DisplayName("¥1 未満は行ごと捨てる — 小数点以下を別の価格として読み直さない")
    void sub_one_yen_is_dropped_not_misread() {
        Document doc = parse("""
            <html><body><div id="item"><ul>
              <li><div class="item_name">極安品</div>
                  <div class="up_price">&yen;0.5<small>/kg</small></div></li>
            </ul></div></body></html>
            """);

        assertThat(service.extractOhata(doc)).isEmpty();
    }

    @Test
    @DisplayName("桁区切りと小数が同居しても読む（1,850.5）")
    void reads_grouped_decimal() {
        Document doc = parse("""
            <html><body><div id="item"><ul>
              <li><div class="item_name">高値品</div>
                  <div class="up_price">1,850.5<small>円/kg(税込)</small></div></li>
            </ul></div></body></html>
            """);

        assertThat(service.extractOhata(doc)).singleElement()
                .satisfies(r -> assertThat(r.price()).isEqualByComparingTo("1850.5"));
    }

    // ========================================================================
    // 対照表のズレ検知 — Task 6 レビュー修正
    //
    // 値が null（自社に該当品目が無いと明示済み）のキーが今日も相手のサイトに
    // 出ていても、それは「対応が無いと分かっているだけ」であって drift ではない。
    // これを非 null キーだけに絞って解決すると、そのキー自身が毎回「対照表に無い」
    // 名前として誤検知され続ける（レビューで発見された bug）。
    // ========================================================================

    @Test
    @DisplayName("対応なし明示（値が null）のキーは相手が出し続けても鳴らない。本当のズレだけ拾う")
    void detectMappingDrift_ignoresDeliberatelyUnmappedNamesButStillCatchesRealDrift() {
        java.util.Map<String, String> mapping = new java.util.LinkedHashMap<>();
        mapping.put("鉄くず", "鉄くず");                              // 通常の対応
        mapping.put("パソコン本体", null);                            // 対応なし明示。今日も出ている
        mapping.put("雑電線 80%", "一本線（銅率：80%以上）");           // 相手の実品名と一度も一致しない = 本当のズレ

        // 今日の取得: 「鉄くず」は普通に一致、「パソコン本体」は対応なしのまま今日も出ている、
        // 「新品目」は対照表のどのキーにも一致しない新顔
        List<String> scraped = List.of("鉄くず", "パソコン本体", "新品目");

        CompetitorMappingDrift.Drift drift = service.detectMappingDrift(mapping, scraped);

        // 「パソコン本体」は対応なし明示なので鳴らない。「新品目」だけが本当のズレとして挙がる
        assertThat(drift.scrapedButUnmapped()).containsExactly("新品目");
        // 「雑電線 80%」は一度も取れていないので「取れなくなった」側に挙がる
        assertThat(drift.mappedButNotScraped()).containsExactly("雑電線 80%");
    }

    @Test
    @DisplayName("対応なし明示のキーしか無ければ、そもそもズレを検知しない（毎日「異常なし」を鳴らさない）")
    void detectMappingDrift_silentWhenOnlyDeliberatelyUnmappedKeysExist() {
        java.util.Map<String, String> mapping = new java.util.LinkedHashMap<>();
        mapping.put("パソコン本体", null);
        mapping.put("基盤A", null);

        CompetitorMappingDrift.Drift drift = service.detectMappingDrift(mapping, List.of("パソコン本体"));

        assertThat(drift.hasDrift()).isFalse();
    }
}
