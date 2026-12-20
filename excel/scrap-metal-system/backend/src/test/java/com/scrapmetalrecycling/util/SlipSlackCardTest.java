package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("Slack 伝票カード（草稿 v3）")
class SlipSlackCardTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static SlipItemDTO item(String name, String net, String price, String amount) {
        SlipItemDTO it = new SlipItemDTO();
        it.setProductName(name);
        it.setGrossWeight(new BigDecimal(net));
        it.setNetWeight(new BigDecimal(net));
        it.setUnitPrice(new BigDecimal(price));
        it.setAmount(new BigDecimal(amount));
        return it;
    }

    private static SlipDTO purchase() {
        SlipDTO s = new SlipDTO();
        s.setId(9L);
        s.setSlipNo(101523);
        s.setSlipType("PURCHASE");
        s.setTransactionDate(LocalDateTime.of(2026, 10, 20, 10, 15));
        s.setCustomerId(5L);
        s.setCustomerName("サンプル 太郎");
        s.setPlateNo("1234");
        s.setPlateRegion("品川");
        s.setPlateClass("400");
        s.setPlateKana("あ");
        s.setOperatorName("田中");
        s.setPaymentMethod("CASH");
        s.setTotalAmount(new BigDecimal("88910"));
        s.setTaxAmount(new BigDecimal("8083"));
        s.setItems(List.of(item("上銅", "42.5", "1180", "50150"), item("込銅", "38.0", "1020", "38760")));
        return s;
    }

    private static SlipSlackCard.Context ctx(Integer visits) {
        return new SlipSlackCard.Context(37, new BigDecimal("2384500"), new BigDecimal("18600"),
                new BigDecimal("2129000"), visits, 14, new BigDecimal("1920000"),
                LocalDateTime.of(2026, 10, 11, 9, 0), 3, 21, "INDIVIDUAL", false, visits,
                new BigDecimal("38420600"));
    }

    private static JsonNode payload(SlipSlackCard.Card card) throws Exception {
        return JSON.readTree(card.payloadJson());
    }

    /** 画面に出る順: top-level blocks（大見出し）→ attachment の blocks。 */
    private static List<JsonNode> blocks(SlipSlackCard.Card card) throws Exception {
        List<JsonNode> out = new ArrayList<>();
        payload(card).get("blocks").forEach(out::add);
        payload(card).at("/attachments/0/blocks").forEach(out::add);
        return out;
    }

    /** 画面に出る文字を全部集める（rich_text は片を連結し、改行で行に分ける）。 */
    private static List<String> visibleLines(SlipSlackCard.Card card) throws Exception {
        List<String> out = new ArrayList<>();
        for (JsonNode b : blocks(card)) {
            switch (b.get("type").asText()) {
                case "header" -> out.add(b.at("/text/text").asText());
                case "context" -> b.get("elements").forEach(e -> out.add(e.get("text").asText()));
                case "rich_text" -> {
                    StringBuilder sb = new StringBuilder();
                    b.at("/elements/0/elements").forEach(e -> sb.append(e.get("text").asText()));
                    out.addAll(List.of(sb.toString().split("\n")));
                }
                default -> { }
            }
        }
        return out;
    }

    /** rich_text 中で太字になっている片。 */
    private static List<String> boldRuns(SlipSlackCard.Card card) throws Exception {
        List<String> out = new ArrayList<>();
        for (JsonNode b : blocks(card)) {
            if (!"rich_text".equals(b.get("type").asText())) continue;
            b.at("/elements/0/elements").forEach(e -> {
                if (e.at("/style/bold").asBoolean(false)) out.add(e.get("text").asText());
            });
        }
        return out;
    }

    private static List<SlipSlackCard.Card> variety() {
        SlipDTO sale = purchase();
        sale.setSlipType("SALE");
        sale.setTaxRate(new BigDecimal("10"));
        SlipDTO big = purchase();
        big.setTotalAmount(new BigDecimal("486200"));
        big.setIsTest(true);
        big.setRemarks("備考*あり*");
        SlipSlackCard.Context forced = new SlipSlackCard.Context(1, null, null, null, 5, 1, null, null,
                null, null, "CORPORATE", true, 5, null);
        return List.of(SlipSlackCard.build(purchase(), ctx(1)), SlipSlackCard.build(purchase(), ctx(23)),
                SlipSlackCard.build(sale, ctx(3)), SlipSlackCard.build(big, forced),
                SlipSlackCard.build(purchase(), SlipSlackCard.Context.empty()));
    }

    @Test
    @DisplayName("🔴 mrkdwn を使わない: 星号が客の画面に出る余地を作らない（10-18 本番で露出）")
    void neverUsesMrkdwn() throws Exception {
        for (SlipSlackCard.Card card : variety()) {
            String json = card.payloadJson();
            assertThat(json).doesNotContain("\"mrkdwn\"", "```");
            // 客の備考に入った * は文字のまま出る（飾りに化けない）。それ以外に * は無い
            assertThat(json.replace("備考*あり*", "")).doesNotContain("*");
        }
    }

    @Test
    @DisplayName("🔴 環境名（[Web-Prod] 等）はどこにも出さない（大王 10-18「绝对不要再标」）")
    void neverShowsEnvLabel() throws Exception {
        for (SlipSlackCard.Card card : variety()) {
            assertThat(card.payloadJson()).doesNotContainIgnoringCase("web-prod");
            assertThat(visibleLines(card)).noneMatch(l -> l.contains("[") || l.contains("]"));
            assertThat(card.fallbackText()).doesNotContainIgnoringCase("web-prod").doesNotContain("[");
        }
    }

    @Test
    @DisplayName("手機の通知用に text を置き、blocks を併せて置くので text は画面に重複して出ない")
    void notificationTextWithoutDuplicateLine() throws Exception {
        JsonNode p = payload(SlipSlackCard.build(purchase(), ctx(23), SAME_DAY));
        assertThat(p.get("text").asText()).isEqualTo("第37件 買取 ¥88,910 サンプル 太郎 様\n本日累計 ¥2,384,500・No.101523・10:15");
        assertThat(p.get("blocks")).hasSize(2);
        assertThat(p.at("/blocks/0/type").asText()).isEqualTo("rich_text");
        assertThat(p.at("/blocks/1/type").asText()).isEqualTo("header");
        assertThat(p.at("/attachments/0/fallback").asText()).isEqualTo(p.get("text").asText());
    }

    @Test
    @DisplayName("買取は #買取伝票 へ・青の帯・一番上に取引日と番号、その下に大見出し「買取 ¥金額」")
    void purchaseRouteAndHeader() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23));
        assertThat(card.route()).isEqualTo("買取伝票");
        JsonNode p = payload(card);
        assertThat(p.at("/attachments/0/color").asText()).isEqualTo(SlipSlackCard.PURCHASE_COLOR);
        assertThat(blocks(card).get(1).get("type").asText()).isEqualTo("header");
        List<String> types = new ArrayList<>();
        p.at("/attachments/0/blocks").forEach(b -> types.add(b.get("type").asText()));
        assertThat(types.subList(0, 4)).containsExactly("header", "context", "divider", "rich_text");
        List<String> lines = visibleLines(card);
        assertThat(lines.get(0)).isEqualTo("2026年10月20日（火） 10:15:00　No.101523");
        assertThat(lines.get(1)).isEqualTo("買取 ¥88,910");
        assertThat(lines.get(4)).isEqualTo("サンプル 太郎 様");
        assertThat(lines.get(5)).isEqualTo("個人・常連 23 回目（前回 10/11）");
        assertThat(lines.get(6)).isEqualTo("💴 現金　　🚚 1234 品川 400 あ　　👤 田中");
        assertThat(lines.stream().filter(l -> l.contains("No.101523"))).hasSize(1);
        assertThat(boldRuns(card)).contains("サンプル 太郎", "2026年10月20日（火） 10:15:00").doesNotContain("　No.101523");
    }

    @Test
    @DisplayName("明細は「品名」＋「重量 × 単価 ＝ 金額」の 2 行ずつ、最後に合計（等幅の枠は使わない）")
    void itemLines() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23));
        List<String> lines = visibleLines(card);
        assertThat(lines).containsSubsequence("上銅", "42.5 kg × ¥1,180 ＝ ¥50,150",
                "込銅", "38.0 kg × ¥1,020 ＝ ¥38,760", "合計 80.5 kg ・ ¥88,910");
        assertThat(boldRuns(card)).contains("上銅", "¥50,150", "¥88,910");
    }

    @Test
    @DisplayName("調整行（運賃など）は金額だけ")
    void adjustmentRowShowsAmountOnly() throws Exception {
        SlipDTO s = purchase();
        SlipItemDTO fare = new SlipItemDTO();
        fare.setProductName("運賃");
        fare.setAmount(new BigDecimal("-200"));
        s.setItems(List.of(item("ピカ線", "320", "1520", "486400"), fare));
        List<String> lines = visibleLines(SlipSlackCard.build(s, ctx(2)));
        assertThat(lines).containsSubsequence("運賃", "−¥200");
        assertThat(lines).noneMatch(l -> l.contains("0 kg × ¥0"));
    }

    @Test
    @DisplayName("5 万円以上の現金買取は 内税・印紙代・お支払額（お支払額だけ太字）")
    void stampDutyOnCash() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(2));
        assertThat(visibleLines(card)).containsSubsequence("うち消費税（内税） ¥8,083", "印紙代 −¥200", "お支払額 ¥88,710");
        assertThat(boldRuns(card)).contains("お支払額 ¥88,710").doesNotContain("印紙代 −¥200");
    }

    @Test
    @DisplayName("束（続き伝票）は 1 枚で印紙を決めない")
    void bundledSlipDoesNotDecideStamp() throws Exception {
        SlipDTO s = purchase();
        s.setContinuationOfSlipId(8L);
        List<String> lines = visibleLines(SlipSlackCard.build(s, ctx(2)));
        assertThat(lines).noneMatch(l -> l.contains("印紙代")).contains("お支払額 束の合計で判定");
    }

    @Test
    @DisplayName("振込は印紙を引かない")
    void transferHasNoStamp() throws Exception {
        SlipDTO s = purchase();
        s.setPaymentMethod("TRANSFER");
        List<String> lines = visibleLines(SlipSlackCard.build(s, ctx(2)));
        assertThat(lines).noneMatch(l -> l.contains("印紙代"));
        assertThat(String.join("\n", lines)).contains("🏦 振込");
    }

    @Test
    @DisplayName("🔴 本日第 N 件・本日累計は金額のすぐ下に大見出し（大王 10-18 v4 A「要明显」）・今月累計は出さない（10-20 v5 B）")
    void progressIsProminentAtTop() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23));
        List<String> lines = visibleLines(card);
        assertThat(lines.subList(0, 4)).containsExactly("2026年10月20日（火） 10:15:00　No.101523", "買取 ¥88,910",
                "📈 本日 第 37 件 ・ ¥2,384,500", "先週同曜 +12%　・　18.6 t");
        assertThat(lines).contains("👥 この客 今年 14 回・¥1,920,000");
        assertThat(lines.stream().filter(l -> l.contains("本日 第"))).hasSize(1);
        assertThat(lines).noneMatch(l -> l.contains("｜"));
    }

    @Test
    @DisplayName("🔴 今月累計は取れていてもどこにも出さない（大王 10-20「本月总销售额放到营业日报里去」v5 B）")
    void monthTotalNeverShown() throws Exception {
        for (SlipSlackCard.Card card : variety()) {
            assertThat(card.payloadJson()).doesNotContain("今月", "🗓", "38,420,600");
            assertThat(card.fallbackText()).doesNotContain("今月", "🗓", "38,420,600");
        }
    }

    @Test
    @DisplayName("番号が無い伝票は「No.null」を出さない：日付だけ／日付も無ければ No.—（A 査読 #1004）")
    void noSlipNoNeverPrintsNull() throws Exception {
        SlipDTO s = purchase();
        s.setSlipNo(null);
        SlipSlackCard.Card card = SlipSlackCard.build(s, ctx(2));
        assertThat(visibleLines(card).get(0)).isEqualTo("2026年10月20日（火） 10:15:00");
        assertThat(card.payloadJson()).doesNotContain("null");
        assertThat(payload(card).get("text").asText()).as("番号が無ければ 2 行目に出さない").doesNotContain("No.");

        s.setTransactionDate(null);
        SlipSlackCard.Card bare = SlipSlackCard.build(s, ctx(2));
        assertThat(visibleLines(bare).get(0)).isEqualTo("No.—");
        assertThat(bare.payloadJson()).doesNotContain("null");
    }

    @Test
    @DisplayName("一番上の行と通知文に取引の時刻（時:分:秒・2 桁ずつ）を出す（大王 2026-10-27「几点几分几秒」）")
    void dateLineCarriesTimeOfDay() throws Exception {
        SlipDTO s = purchase();
        s.setTransactionDate(LocalDateTime.of(2026, 10, 27, 9, 5, 7));
        SlipSlackCard.Card card = SlipSlackCard.build(s, ctx(2));
        assertThat(visibleLines(card).get(0)).isEqualTo("2026年10月27日（火） 09:05:07　No.101523");
        assertThat(boldRuns(card)).contains("2026年10月27日（火） 09:05:07");
        assertThat(payload(SlipSlackCard.build(s, ctx(2), s.getTransactionDate().toLocalDate())).get("text").asText())
                .as("通知は時:分まで（裁定 365）").endsWith("・No.101523・09:05");
    }

    @Test
    @DisplayName("取引日が無い伝票は番号だけを一番上に出す（日付を偽らない）")
    void noDateShowsNumberOnly() throws Exception {
        SlipDTO s = purchase();
        s.setTransactionDate(null);
        SlipSlackCard.Card card = SlipSlackCard.build(s, ctx(2));
        assertThat(visibleLines(card).subList(0, 2)).containsExactly("No.101523", "買取 ¥88,910");
        assertThat(card.fallbackText()).contains("No.101523");
        // 🔴 実際に送る payload の text（手機の通知はここしか読まない）にも番号が在る（Codex P2 #1004）
        assertThat(payload(card).get("text").asText()).isEqualTo("第37件 買取 ¥88,910 サンプル 太郎 様\n本日累計 ¥2,384,500・No.101523");
    }

    @Test
    @DisplayName("通知の本文（plain）にも番号と時刻が在る（取引日は送る日と違うときだけ ⚠ で出す・裁定 365）")
    void plainTextCarriesDate() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23), SAME_DAY);
        assertThat(card.fallbackText()).contains("No.101523・10:15").doesNotContain("新規客");
        assertThat(card.fallbackText().split("No.101523", -1)).as("番号は 1 回だけ").hasSize(2);
    }

    @Test
    @DisplayName("底の統計は「この客 今年」だけの 1 行・新規客の人数は出さない（10-20 v5 B ④）・竖线も星号も無い")
    void statLines() throws Exception {
        List<String> lines = visibleLines(SlipSlackCard.build(purchase(), ctx(23)));
        assertThat(lines).contains("👥 この客 今年 14 回・¥1,920,000");
        assertThat(lines).noneMatch(l -> l.contains("新規客"));
        assertThat(lines).noneMatch(l -> l.contains("｜"));
    }

    @Test
    @DisplayName("初めての客は「🆕 初めてのお客様」を 1 回だけ（v2 は 2 回出ていた）")
    void newCustomerBadgeOnce() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(1));
        String all = String.join("\n", visibleLines(card));
        assertThat(all.split("🆕", -1)).hasSize(2);
        assertThat(all).contains("🆕 初めてのお客様　個人").doesNotContain("常連", "新規客*");
        assertThat(String.join("\n", visibleLines(SlipSlackCard.build(purchase(), ctx(2))))).doesNotContain("🆕");
    }

    @Test
    @DisplayName("販売は #販売伝票・橙・小計は税抜・外税と請求額（請求額だけ太字）")
    void saleCard() throws Exception {
        SlipDTO s = purchase();
        s.setSlipType("SALE");
        s.setTaxRate(new BigDecimal("10"));
        s.setTotalAmount(new BigDecimal("97801"));
        s.setTaxAmount(new BigDecimal("8891"));
        SlipSlackCard.Card card = SlipSlackCard.build(s, ctx(3));
        assertThat(card.route()).isEqualTo("販売伝票");
        assertThat(card.payloadJson()).contains(SlipSlackCard.SALE_COLOR);
        List<String> lines = visibleLines(card);
        assertThat(lines.subList(0, 2)).containsExactly("2026年10月20日（火） 10:15:00　No.101523", "販売 ¥97,801");
        assertThat(lines).contains("小計 80.5 kg ・ ¥88,910", "消費税（外税 10%） ¥8,891", "請求額（税込） ¥97,801",
                "個人・販売 3 回目（前回 10/11）").noneMatch(l -> l.contains("印紙代"));
        assertThat(String.join("\n", lines)).contains("📈 本日 第 37 件 ・ ¥2,384,500").doesNotContain("🗓 今月");
        assertThat(lines).contains("先週同曜 +12%");
        assertThat(boldRuns(card)).contains("請求額（税込） ¥97,801");
    }

    @Test
    @DisplayName("強制印刷・高額・テストは名前の下の札")
    void warnings() throws Exception {
        SlipDTO s = purchase();
        s.setTotalAmount(new BigDecimal("300000"));
        s.setIsTest(true);
        SlipSlackCard.Context c = new SlipSlackCard.Context(1, null, null, null, 5, 1, null, null,
                null, null, null, true, 5, null);
        List<String> bold = boldRuns(SlipSlackCard.build(s, c));
        assertThat(bold).contains("🧪 テスト　⚠️ 強制印刷（署名なし）　💰 高額 30 万円以上");
    }

    @Test
    @DisplayName("買取の常連が初めて販売に来ても新規客にしない（新規の判定は区分を問わない通算）")
    void firstSaleOfRegularIsNotNewCustomer() throws Exception {
        SlipDTO s = purchase();
        s.setSlipType("SALE");
        SlipSlackCard.Context c = new SlipSlackCard.Context(1, null, null, null, 1, 1, null, null,
                null, null, "INDIVIDUAL", false, 12, null);
        String t = String.join("\n", visibleLines(SlipSlackCard.build(s, c)));
        assertThat(t).contains("販売は初めて").doesNotContain("新規客", "初めてのお客様");
    }

    @Test
    @DisplayName("累計が取れなかったら欄を出さない（0 と偽らない）")
    void missingCountsAreOmitted() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), SlipSlackCard.Context.empty());
        String t = String.join("\n", visibleLines(card));
        assertThat(t).doesNotContain("📈", "🗓", "本日 第", "今月", "先週同曜", "この客", "新規客", "常連", "初めて");
        assertThat(payload(card).at("/attachments/0/blocks/0/type").asText()).isEqualTo("rich_text");
        assertThat(visibleLines(card).get(0)).isEqualTo("2026年10月20日（火） 10:15:00　No.101523");
    }

    @Test
    @DisplayName("顧客未登録・名前なしでも組める")
    void noCustomer() throws Exception {
        SlipDTO s = purchase();
        s.setCustomerId(null);
        s.setCustomerName(null);
        String t = String.join("\n", visibleLines(SlipSlackCard.build(s, ctx(null))));
        assertThat(t).contains("（名前なし） 様", "顧客未登録").doesNotContain("🆕");
    }

    @Test
    @DisplayName("先週同曜比: 増・減・先週 0")
    void lastWeek() {
        assertThat(SlipSlackCard.lastWeekComparison(new BigDecimal("112"), new BigDecimal("100"))).isEqualTo("+12%");
        assertThat(SlipSlackCard.lastWeekComparison(new BigDecimal("95"), new BigDecimal("100"))).isEqualTo("−5%");
        assertThat(SlipSlackCard.lastWeekComparison(new BigDecimal("5"), BigDecimal.ZERO)).isEqualTo("先週 ¥0");
        assertThat(SlipSlackCard.lastWeekComparison(null, BigDecimal.ONE)).isNull();
    }

    @Test
    @DisplayName("客名の & < > は文字のまま出す（plain_text / rich_text は逃がすと &amp; が見える）")
    void controlCharsStayLiteral() throws Exception {
        SlipDTO s = purchase();
        s.setCustomerName("A&B <株>");
        SlipSlackCard.Card card = SlipSlackCard.build(s, ctx(2));
        assertThat(visibleLines(card)).contains("A&B <株> 様");
        assertThat(card.payloadJson()).doesNotContain("&amp;");
    }

    // ── 裁定 365（大王 2026-12-20 問答卡「A 第几件在最前」）: 手機のロック画面は text の先頭 2 行しか見えない ──

    private static final java.time.LocalDate SAME_DAY = java.time.LocalDate.of(2026, 10, 20);

    @Test
    @DisplayName("裁定 365: 当日の伝票は 1 行目「第N件 買取 ¥ 名 様」・2 行目「本日累計・No.・時:分」")
    void lockScreenTextSameDay() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23), SAME_DAY);
        JsonNode p = payload(card);
        assertThat(p.get("text").asText()).isEqualTo("第37件 買取 ¥88,910 サンプル 太郎 様\n本日累計 ¥2,384,500・No.101523・10:15");
        assertThat(p.at("/attachments/0/fallback").asText()).isEqualTo(p.get("text").asText());
        assertThat(card.fallbackText()).startsWith(p.get("text").asText() + "\n");
        // 販売も同じ並び
        SlipDTO sale = purchase();
        sale.setSlipType("SALE");
        assertThat(payload(SlipSlackCard.build(sale, ctx(3), SAME_DAY)).get("text").asText())
                .startsWith("第37件 販売 ¥88,910 サンプル 太郎 様\n");
    }

    @Test
    @DisplayName("裁定 365: 取引日が送る日と違えば 2 行目は「⚠ M/d（曜）の伝票・No.」")
    void lockScreenTextPastDay() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), ctx(23), SAME_DAY.plusDays(1));
        assertThat(payload(card).get("text").asText()).isEqualTo("第37件 買取 ¥88,910 サンプル 太郎 様\n⚠ 10/20（火）の伝票・No.101523");
    }

    @Test
    @DisplayName("裁定 365: 件数が取れなければ「第N件 」を省く・欠けた項目は「・」ごと省く")
    void lockScreenTextWithoutDayCount() throws Exception {
        SlipSlackCard.Card card = SlipSlackCard.build(purchase(), SlipSlackCard.Context.empty(), SAME_DAY);
        assertThat(payload(card).get("text").asText()).isEqualTo("買取 ¥88,910 サンプル 太郎 様\nNo.101523・10:15");
        SlipDTO s = purchase();
        s.setSlipNo(null);
        assertThat(payload(SlipSlackCard.build(s, SlipSlackCard.Context.empty(), SAME_DAY)).get("text").asText())
                .isEqualTo("買取 ¥88,910 サンプル 太郎 様\n10:15");
        s.setTransactionDate(null);
        assertThat(payload(SlipSlackCard.build(s, SlipSlackCard.Context.empty(), SAME_DAY)).get("text").asText())
                .as("何も無ければ 1 行だけ（空の 2 行目を作らない）").isEqualTo("買取 ¥88,910 サンプル 太郎 様");
    }
}
