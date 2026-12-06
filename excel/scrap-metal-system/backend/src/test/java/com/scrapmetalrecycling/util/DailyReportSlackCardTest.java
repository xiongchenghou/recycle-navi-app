package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("営業日報カード（#経営日報・大王 2026-10-18 草稿 v2）")
class DailyReportSlackCardTest {

    private static DailyReportSlackCard.Side side(int n, String amount) {
        return new DailyReportSlackCard.Side(n, new BigDecimal(amount));
    }

    private static DailyReportSlackCard.Report report(boolean closed, List<DailyReportSlackCard.Category> cats,
                                                      int[] hourly, Integer sent, Integer total) {
        return new DailyReportSlackCard.Report(LocalDate.of(2026, 10, 17), closed, LocalDateTime.of(2026, 10, 17, 19, 0),
                side(63, "3842100"), side(2, "2112000"), new BigDecimal("3557500"), new BigDecimal("2673000"),
                new BigDecimal("28400"), new BigDecimal("3100"), new BigDecimal("61200000"), new BigDecimal("58850000"),
                cats, 58, 6, 41, 14, 3, 0,
                List.of(new DailyReportSlackCard.TopCustomer("サンプル金属", new BigDecimal("420000"))),
                side(52, "3214800"), side(11, "627300"),
                closed ? new DailyReportSlackCard.Closing(true, BigDecimal.ZERO, "佐藤")
                        : new DailyReportSlackCard.Closing(false, null, null),
                side(3, "184000"), hourly, 1, 2, 1, sent, total, market(), new DailyReportSlackCard.IdCheck(63, 0));
    }

    private static List<DailyReportSlackCard.MarketLine> market() {
        return List.of(
                new DailyReportSlackCard.MarketLine("線類", new BigDecimal("1017"), "COPPER", new BigDecimal("2380"), new BigDecimal("-1.2734")),
                new DailyReportSlackCard.MarketLine("アルミ", new BigDecimal("389"), "ALUMINUM", null, new BigDecimal("2.5641")),
                new DailyReportSlackCard.MarketLine("鉄類", new BigDecimal("44"), null, null, null));
    }

    private static List<DailyReportSlackCard.Category> cats(int n) {
        List<DailyReportSlackCard.Category> c = new java.util.ArrayList<>();
        for (int i = 0; i < n; i++) {
            c.add(new DailyReportSlackCard.Category("分類" + i, BigDecimal.valueOf(1000L * (n - i)), BigDecimal.valueOf(100)));
        }
        return c;
    }

    @Test
    @DisplayName("締め済: 見出し・買取販売と先週同曜・日結の差額と締めた人・通知の送信数が出る")
    void closedReport() throws Exception {
        int[] h = new int[24];
        h[8] = 5; h[10] = 12; h[17] = 3;
        var card = DailyReportSlackCard.build(report(true, cats(3), h, 65, 65));

        assertThat(card.plainText())
                .contains("10/17（土） 営業日報")
                .contains("✅ 日結 締め済・差額 ¥0・締め 佐藤")
                .contains("買取 63 件 ¥3,842,100　先週同曜 +8%")
                .contains("販売 2 件 ¥2,112,000　先週同曜 −21%")
                .contains("入荷重量 28.4 t（うち非鉄 3.1 t）")
                .contains("今月累計（買取） ¥61,200,000　先月同期 +4%")
                .contains("来店 58 人（新規 6・常連 52）")
                .contains("区分 個人 41・法人 14・その他 3")
                .contains("本日の上位（買取） サンプル金属 様 ¥420,000")
                .contains("未払の後日払い 3 件 ¥184,000")
                .contains("8 時 ")
                .contains("いちばん多い 10 時台 12 件")
                .contains("強制印刷 1 件・作廃 2 件・保存したまま未印刷 1 件")
                .contains("伝票通知 65/65 送信済")
                .contains("本人確認 全 63 件済")
                .contains("線類 平均 ¥1,017／建値 ¥2,380（43%）・LME 銅 前日比 −1.3%")
                .contains("アルミ 平均 ¥389／建値 —・LME アルミ 前日比 +2.6%")
                .contains("鉄類 平均 ¥44／建値 —・LME —")
                .doesNotContain("⚠️ 届いていない");
        assertThat(card.emailSubject()).isEqualTo("【営業日報】10/17（土） 買取 63 件 ¥3,842,100 ・ 販売 2 件 ¥2,112,000");

        JsonNode p = new ObjectMapper().readTree(card.payloadJson());
        assertThat(p.at("/blocks/0/type").asText()).isEqualTo("header");
        assertThat(p.at("/attachments/0/color").asText()).isEqualTo(DailyReportSlackCard.CLOSED_COLOR);
    }

    @Test
    @DisplayName("🔴 未締め: 何時時点か・未締めと分かる・件名にも（未締め）・色も変わる")
    void unclosedReport() throws Exception {
        var card = DailyReportSlackCard.build(report(false, cats(2), new int[24], 10, 10));

        assertThat(card.plainText()).contains("⚠️ 未締め（19:00 時点）").contains("日結 未締め").doesNotContain("締め済");
        assertThat(card.emailSubject()).endsWith("（未締め）");
        JsonNode p = new ObjectMapper().readTree(card.payloadJson());
        assertThat(p.at("/attachments/0/color").asText()).isEqualTo(DailyReportSlackCard.UNCLOSED_COLOR);
    }

    @Test
    @DisplayName("裁定 97: 本文に mrkdwn の星号も環境名も出さない")
    void noAsteriskNoEnvLabel() {
        var card = DailyReportSlackCard.build(report(true, cats(8), new int[24], 1, 2));
        assertThat(card.payloadJson()).doesNotContain("*").doesNotContain("Web-Prod").doesNotContain("mrkdwn");
        assertThat(card.plainText()).doesNotContain("*");
    }

    @Test
    @DisplayName("品目は 6 行まで、7 行目以降は「その他」にまとめる（金額・重量を足す）")
    void categoriesFoldIntoOther() {
        var lines = DailyReportSlackCard.categoryLines(cats(8));
        assertThat(lines).hasSize(6);
        String last = lines.get(5).stream().map(DailyReportSlackCard.Run::text).reduce("", String::concat);
        // 分類5〜7 = 3000+2000+1000、重量 100×3
        assertThat(last).startsWith("その他").contains("¥6,000").contains("300 kg");
        assertThat(DailyReportSlackCard.categoryLines(cats(6))).hasSize(6);
    }

    @Test
    @DisplayName("届かなかった伝票カードがあれば日報で分かる（漏発を当日中に見つける・大王 10-18）")
    void notificationGapIsFlagged() {
        var card = DailyReportSlackCard.build(report(true, cats(1), new int[24], 61, 65));
        assertThat(card.plainText()).contains("伝票通知 61/65 送信済 ⚠️ 届いていない伝票あり");
    }

    @Test
    @DisplayName("本人確認: 要対応が残れば件数を出す・対象が無い日は「対象なし」")
    void idCheckFlag() {
        assertThat(DailyReportSlackCard.idCheckFlag(new DailyReportSlackCard.IdCheck(63, 2)))
                .isEqualTo("⚠️ 本人確認 要対応 2 件／対象 63 件");
        assertThat(DailyReportSlackCard.idCheckFlag(new DailyReportSlackCard.IdCheck(0, 0))).isEqualTo("本人確認 対象なし");
        assertThat(DailyReportSlackCard.idCheckFlag(null)).isNull();
    }

    @Test
    @DisplayName("相場と単価: 分類は 6 行まで・平均の無い分類は出さない・LME の前日比は小数 1 桁")
    void marketLinesCapAndFormat() {
        List<DailyReportSlackCard.MarketLine> m = new java.util.ArrayList<>();
        for (int i = 0; i < 8; i++) m.add(new DailyReportSlackCard.MarketLine("分類" + i, BigDecimal.TEN, null, null, null));
        m.add(0, new DailyReportSlackCard.MarketLine("重量なし", null, "COPPER", new BigDecimal("2380"), BigDecimal.ONE));
        assertThat(DailyReportSlackCard.marketLines(m)).hasSize(6);
        assertThat(DailyReportSlackCard.signedPct(new BigDecimal("0.04"))).isEqualTo("±0.0%");
        assertThat(DailyReportSlackCard.signedPct(new BigDecimal("1.25"))).isEqualTo("+1.3%");
    }

    @Test
    @DisplayName("取れなかった欄は出さない（0 と偽らない）")
    void missingSectionsAreOmitted() {
        var r = new DailyReportSlackCard.Report(LocalDate.of(2026, 10, 18), false, LocalDateTime.of(2026, 10, 18, 19, 0),
                null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null);
        var card = DailyReportSlackCard.build(r);
        assertThat(card.plainText()).doesNotContain("買取").doesNotContain("品目別").doesNotContain("来店")
                .doesNotContain("相場").doesNotContain("本人確認")
                .doesNotContain("¥0").contains("10/18（日） 営業日報");
    }
}
