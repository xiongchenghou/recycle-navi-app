package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Event;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Totals;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("Slack 訂正カード（大王 2026-10-19 草稿 v1 XN791Z7daurjwuatBkwYhd）")
class SlipCorrectionSlackCardTest {

    private static final LocalDateTime ORIG = LocalDateTime.of(2026, 10, 18, 19, 9);
    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 18, 19, 32);
    private static final Totals TOTALS = new Totals(42, new BigDecimal("1665265"), new BigDecimal("38291070"));

    private static SlipItemDTO item(String name, String net, String price, String amount) {
        SlipItemDTO it = new SlipItemDTO();
        it.setProductName(name);
        it.setNetWeight(new BigDecimal(net));
        it.setUnitPrice(new BigDecimal(price));
        it.setAmount(new BigDecimal(amount));
        return it;
    }

    private static SlipDTO slip(String type, String total, List<SlipItemDTO> items) {
        SlipDTO s = new SlipDTO();
        s.setId(1L);
        s.setSlipNo(101565);
        s.setTransactionDate(LocalDateTime.of(2026, 10, 18, 10, 0));
        s.setSlipType(type);
        s.setCustomerName("架空 一郎");
        s.setTotalAmount(new BigDecimal(total));
        s.setPaymentMethod("CASH");
        s.setItems(items);
        return s;
    }

    private static JsonNode json(SlipSlackCard.Card c) throws Exception {
        return new ObjectMapper().readTree(c.payloadJson());
    }

    @Test
    @DisplayName("作廃: 大見出し・赤い色帯・訂正後の累計・金額 旧→¥0（取り消し線）・操作人と理由・通知の 1 行")
    void voidCard() throws Exception {
        var c = SlipCorrectionSlackCard.build(new Event(Kind.VOID, slip("PURCHASE", "129530", List.of()), null, ORIG,
                "佐藤", AT, "重量の打ち間違い"), TOTALS, ORIG.toLocalDate());
        JsonNode p = json(c);
        // 🔴 top-level に blocks を置かない（在ると手機の通知がその先頭を読む・12-20 問答卡 B）。日付の行は色帯の一番上
        assertThat(p.has("blocks")).isFalse();
        assertThat(p.at("/attachments/0/blocks/0/type").asText()).isEqualTo("rich_text");
        assertThat(p.at("/attachments/0/blocks/0/elements/0/elements/0/text").asText()).isEqualTo("2026年10月18日（日） 10:00");
        assertThat(p.at("/attachments/0/blocks/0/elements/0/elements/1/text").asText()).isEqualTo("　No.101565");
        assertThat(p.at("/text").asText()).startsWith("【作廃】買取 ¥129,530 架空 一郎 様");
        assertThat(p.at("/attachments/0/color").asText()).isEqualTo("#e01e3c");
        assertThat(c.route()).isEqualTo(SlipSlackCard.ROUTE_PURCHASE);
        assertThat(p.at("/text").asText()).isEqualTo("【作廃】買取 ¥129,530 架空 一郎 様\nNo.101565・原カード 19:09");
        assertThat(c.payloadJson()).contains("📉 訂正後 本日 第 42 件 ・ ¥1,665,265").doesNotContain("今月", "🗓", "38,291,070")
                .contains("原カード 10/18 19:09").contains("\"strike\":true").contains("🖊 作廃：佐藤 19:32")
                .contains("理由：重量の打ち間違い").contains("この伝票は無効になりました");
    }

    @Test
    @DisplayName("販売の削除は販売の宛先・理由が無ければ理由の行を出さない")
    void saleDeleteNoReason() {
        var c = SlipCorrectionSlackCard.build(new Event(Kind.DELETE, slip("SALE", "1155000", List.of()), null, ORIG,
                null, AT, null), TOTALS);
        assertThat(c.route()).isEqualTo(SlipSlackCard.ROUTE_SALE);
        assertThat(c.payloadJson()).contains("【削除】販売 ¥1,155,000").contains("🟠 販売").doesNotContain("理由");
        assertThat(c.fallbackText()).startsWith("【削除】販売 ¥1,155,000 架空 一郎 様\n");
    }

    @Test
    @DisplayName("印刷取消: 累計から外したと書く・印刷し直したら新しいカード")
    void cancelPrintCard() {
        var c = SlipCorrectionSlackCard.build(new Event(Kind.CANCEL_PRINT, slip("PURCHASE", "86400", List.of()), null, ORIG,
                "鈴木", AT, null), TOTALS);
        assertThat(c.payloadJson()).contains("【印刷取消】買取 ¥86,400").contains("累計から ¥86,400 を外しました")
                .contains("印刷し直したら新しいカードを送ります");
    }

    @Test
    @DisplayName("復元: ♻️ 見出し・累計に戻したと書く・赤い色帯")
    void restoreCard() throws Exception {
        var c = SlipCorrectionSlackCard.build(new Event(Kind.RESTORE, slip("PURCHASE", "129530", List.of()), null, ORIG,
                "佐藤", AT, null), TOTALS);
        assertThat(json(c).at("/text").asText()).startsWith("【復元】買取 ¥129,530 架空 一郎 様");
        assertThat(c.payloadJson()).contains("累計に ¥129,530 を戻しました").contains("有効に戻りました")
                .contains("🖊 復元：佐藤 19:32").contains("#e01e3c");
    }

    @Test
    @DisplayName("訂正: 旧→新・差額・変わった明細（🔁 改 ➖ 削 ➕ 加）・変わらない行は省略・お支払額も旧→新")
    void editCard() throws Exception {
        SlipDTO before = slip("PURCHASE", "129530", List.of(item("一本線", "82.0", "1490", "122180"),
                item("雑線", "7.5", "980", "7350"), item("真鍮", "10", "800", "8000")));
        SlipDTO after = slip("PURCHASE", "118180", List.of(item("一本線", "74.5", "1490", "111005"),
                item("真鍮", "10", "800", "8000"), item("真鍮 ナマコ", "0.5", "350", "175")));
        var c = SlipCorrectionSlackCard.build(new Event(Kind.EDIT, after, before, ORIG, "佐藤", AT, null), TOTALS, ORIG.toLocalDate());
        assertThat(json(c).at("/text").asText()).startsWith("【訂正】買取 ¥129,530→¥118,180 架空 一郎 様");
        assertThat(c.payloadJson()).contains("印刷後に内容が変わりました（−¥11,350）")
                .contains("🔁 一本線").contains("82.0 kg").contains("74.5 kg")
                .contains("➖ 雑線").contains("（行を削除）").contains("➕ 真鍮 ナマコ").contains("（追加）")
                .contains("変わっていない明細 1 行は省略").contains("お支払額 ").contains("¥129,330").contains("¥117,980");
        assertThat(json(c).at("/text").asText()).isEqualTo("【訂正】買取 ¥129,530→¥118,180 架空 一郎 様\nNo.101565・原カード 19:09");
    }

    @Test
    @DisplayName("変わった明細は 5 行まで、残りは「ほか N 行」")
    void diffCapsAtFive() {
        List<SlipItemDTO> a = new ArrayList<>(), b = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            a.add(item("品" + i, "1", "100", "100"));
            b.add(item("品" + i, "2", "100", "200"));
        }
        var d = SlipCorrectionSlackCard.diff(slip("PURCHASE", "700", a), slip("PURCHASE", "1400", b));
        assertThat(d.lines()).hasSize(6);
        assertThat(SlipSlackCard.join(d.lines().get(5))).isEqualTo("ほか 2 行");
    }

    @Test
    @DisplayName("大王 10-19 c: 金額か明細が変わったときだけ（備考だけは訂正にしない）")
    void onlyAmountOrItemsCount() {
        SlipDTO a = slip("PURCHASE", "100", List.of(item("鉄", "1", "100", "100")));
        SlipDTO sameButRemarks = slip("PURCHASE", "100", List.of(item("鉄", "1.0", "100.00", "100")));
        sameButRemarks.setRemarks("備考だけ");
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(a, sameButRemarks)).isFalse();
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(a, slip("PURCHASE", "100", List.of(item("銅", "1", "100", "100"))))).isTrue();
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(a, slip("PURCHASE", "100",
                List.of(item("鉄", "1", "100", "100"), item("鉄", "0", "0", "0"))))).isTrue();
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(a, slip("PURCHASE", "120", List.of(item("鉄", "1", "120", "120"))))).isTrue();
    }

    @Test
    @DisplayName("裁定 97: 星号・環境名を出さない")
    void noAsteriskNoEnv() {
        for (Kind k : Kind.values()) {
            var s = slip("PURCHASE", "129530", List.of(item("一本線", "82.0", "1490", "122180")));
            var c = SlipCorrectionSlackCard.build(new Event(k, s, k == Kind.EDIT ? slip("PURCHASE", "1", List.of()) : null,
                    ORIG, "佐藤", AT, "x"), TOTALS);
            assertThat(c.payloadJson()).doesNotContain("*").doesNotContain("Web-Prod").doesNotContain("mrkdwn");
        }
    }

    @Test
    @DisplayName("裁定 365: 訂正カードの通知も 1 行目「【種類】買取 ¥ 名 様」・2 行目に番号（過去日は ⚠ 日付）")
    void lockScreenText() throws Exception {
        java.time.LocalDate day = java.time.LocalDate.of(2026, 10, 18);
        var v = SlipCorrectionSlackCard.build(new Event(Kind.VOID, slip("PURCHASE", "129530", List.of()), null, ORIG,
                "佐藤", AT, "x"), TOTALS, day);
        assertThat(json(v).at("/text").asText()).isEqualTo("【作廃】買取 ¥129,530 架空 一郎 様\nNo.101565・原カード 19:09");
        assertThat(json(v).at("/attachments/0/fallback").asText()).isEqualTo(json(v).at("/text").asText());
        assertThat(v.fallbackText()).startsWith(json(v).at("/text").asText());

        var e = SlipCorrectionSlackCard.build(new Event(Kind.EDIT, slip("SALE", "118180", List.of()),
                slip("SALE", "129530", List.of()), ORIG, "佐藤", AT, null), TOTALS, day.plusDays(1));
        assertThat(json(e).at("/text").asText())
                .isEqualTo("【訂正】販売 ¥129,530→¥118,180 架空 一郎 様\n⚠ 10/18（日）の伝票・No.101565・原カード 19:09");
    }

    @Test
    @DisplayName("裁定 366 ⑧: 訂正カードも同じ並び——知らせは色帯の一番上に太字・訂正後の累計は一番下の灰字")
    void r366SameStructure() throws Exception {
        var c = SlipCorrectionSlackCard.build(new Event(Kind.VOID, slip("PURCHASE", "129530", List.of()), null, ORIG,
                "佐藤", AT, "x"), TOTALS, ORIG.toLocalDate());
        JsonNode atts = json(c).at("/attachments/0/blocks");
        // 色帯の一番上は取引日と番号の行（12-20 問答卡 B）、その次に知らせ
        assertThat(atts.at("/0/elements/0/elements/0/text").asText()).isEqualTo("2026年10月18日（日） 10:00");
        assertThat(atts.get(1).get("type").asText()).isEqualTo("rich_text");
        assertThat(atts.at("/1/elements/0/elements/0/text").asText()).isEqualTo("🔵 買取　この伝票は無効になりました");
        assertThat(atts.at("/1/elements/0/elements/0/style/bold").asBoolean()).isTrue();
        JsonNode last = atts.get(atts.size() - 1);
        assertThat(last.get("type").asText()).isEqualTo("context");
        assertThat(last.at("/elements/0/text").asText()).isEqualTo("📉 訂正後 本日 第 42 件 ・ ¥1,665,265");
        atts.forEach(b -> assertThat(b.get("type").asText()).isNotEqualTo("header"));
        assertThat(json(c).has("blocks")).isFalse();
    }
}
