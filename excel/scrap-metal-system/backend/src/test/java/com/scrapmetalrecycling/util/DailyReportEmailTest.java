package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("営業日報 HTML メール（大王 2026-10-22・草稿 WUhQhro6dbYASLZxPT49MD）")
class DailyReportEmailTest {

    private static DailyReportSlackCard.Side side(int n, String amount) {
        return new DailyReportSlackCard.Side(n, new BigDecimal(amount));
    }

    private static DailyReportSlackCard.Report report(boolean closed, Integer voided, List<DailyReportSlackCard.Category> cats) {
        return new DailyReportSlackCard.Report(LocalDate.of(2026, 10, 21), closed, LocalDateTime.of(2026, 10, 21, 18, 42),
                side(48, "3412560"), side(2, "2986300"), new BigDecimal("3052000"), new BigDecimal("3263000"),
                new BigDecimal("52480.5"), null, new BigDecimal("48612400"), new BigDecimal("44100000"),
                cats, 41, 3, 30, 9, 2, 0, List.of(),
                side(37, "2604210"), side(11, "808350"),
                closed ? new DailyReportSlackCard.Closing(true, BigDecimal.ZERO, "佐藤")
                        : new DailyReportSlackCard.Closing(false, null, null),
                side(3, "184000"), new int[24], 0, voided, 0, 50, 50, List.of(), new DailyReportSlackCard.IdCheck(48, 0));
    }

    private static DailyReportEmail.Extras extras(BigDecimal target, List<DailyReportEmail.VoidedSlip> voided) {
        return new DailyReportEmail.Extras(new BigDecimal("48000"), 45, target, 15, 25, 18,
                side(1, "1200000"), side(0, "0"), voided);
    }

    private static final List<DailyReportSlackCard.Category> CATS = List.of(
            new DailyReportSlackCard.Category("鉄類", new BigDecimal("1020000"), new BigDecimal("30000")),
            new DailyReportSlackCard.Category("銅<線>", new BigDecimal("900000"), new BigDecimal("900")));

    @Test
    @DisplayName("件名が結論：日付・仕入額・先週比・締め状態")
    void subject() {
        assertThat(DailyReportEmail.subject(report(true, 0, CATS)))
                .isEqualTo("【営業日報】10/21（水） 仕入 ¥3,412,560（先週比 +11.8%） 締め済");
        assertThat(DailyReportEmail.subject(report(false, 0, CATS))).endsWith(" 未締め");
    }

    @Test
    @DisplayName("目標あり：進み % と営業日の判定、先月同日比を出す")
    void monthWithTarget() {
        String h = DailyReportEmail.html(report(true, 0, CATS), extras(new BigDecimal("80000000"), List.of()));
        assertThat(h).contains("目標 ¥80,000,000").contains("60.8%").contains("営業日 15 日目（先月は 25 日）")
                .contains("ほぼ予定どおり").contains("先月同日比");
    }

    @Test
    @DisplayName("目標なし：「目標 未設定」で、進み % も判定も作らない（Q1）")
    void monthWithoutTarget() {
        String h = DailyReportEmail.html(report(true, 0, CATS), extras(null, List.of()));
        assertThat(h).contains("目標 未設定").doesNotContain("予定より").doesNotContain("ほぼ予定どおり")
                .contains("先月同日比");
    }

    @Test
    @DisplayName("作廃は番号・金額・理由を要確認に並べ、理由・品目名は HTML として逃がす")
    void voidedAndEscaped() {
        var v = List.of(new DailyReportEmail.VoidedSlip(101588, new BigDecimal("48200"), "<b>重複</b>"));
        String h = DailyReportEmail.html(report(true, 1, CATS), extras(null, v));
        assertThat(h).contains("作廃 1 件").contains("No.101588 ¥48,200").contains("&lt;b&gt;重複&lt;/b&gt;")
                .doesNotContain("<b>重複</b>").contains("銅&lt;線&gt;");
    }

    @Test
    @DisplayName("未締めは赤い帯と要確認の先頭に「日結がまだです」、締め済なら要確認なし")
    void unclosed() {
        String open = DailyReportEmail.html(report(false, 0, CATS), extras(null, List.of()));
        assertThat(open).contains("未締め").contains("日結がまだです").contains("18:42 時点");
        String closed = DailyReportEmail.html(report(true, 0, CATS), extras(null, List.of()));
        assertThat(closed).contains("締め済 18:42").doesNotContain("日結がまだです").contains(">なし<");
    }

    @Test
    @DisplayName("JS・外部画像を持たず、Outlook 用の 600 幅の包みと予告文がある")
    void emailSafe() {
        String h = DailyReportEmail.html(report(true, 0, CATS), DailyReportEmail.Extras.none());
        assertThat(h).doesNotContain("<script").doesNotContain("<img").doesNotContain("<style")
                .contains("<!--[if mso]><table role=\"presentation\" width=\"600\"")
                .contains("mso-hide:all").contains("販売 ¥2,986,300・伝票 50 件・要確認 0 件");
    }

    @Test
    @DisplayName("比べる相手が無い・0 のときは ▲▼ を出さない（0 と偽らない）")
    void noComparison() {
        assertThat(DailyReportEmail.delta(new BigDecimal("100"), null, "x")).isEmpty();
        assertThat(DailyReportEmail.delta(new BigDecimal("100"), BigDecimal.ZERO, "x")).isEmpty();
        assertThat(DailyReportEmail.pace(null, 15, 25)).isNull();
        assertThat(DailyReportEmail.pace(new BigDecimal("80"), 15, 25)).contains("予定より先行");
        assertThat(DailyReportEmail.pace(new BigDecimal("40"), 15, 25)).contains("予定より遅れ");
    }
}
