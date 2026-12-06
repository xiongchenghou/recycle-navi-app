package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.SaleStatementDocumentService.Content;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Line;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.SlipPart;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 売上明細書の版を決める指紋と、名前の付け方（DB を使わない部分）。版の増え方そのものは
 * {@code SaleStatementDocumentIntegrationTest} が実 DB で持つ。
 */
@DisplayName("売上明細書: 指紋・ファイル名・種類")
class SaleStatementDocumentServiceTest {

    private static BigDecimal n(String v) {
        return new BigDecimal(v);
    }

    private static Content content(String name, String qty, String price, boolean incl, String amount, String total) {
        SlipPart a = new SlipPart(11, 100512, n("10"), n("1000"), n(total),
                List.of(new Line(name, n(qty), "kg", n(price), incl, n(amount))));
        return new Content("2026-11-10", 7L, "見本メタル", List.of(a), n(total).subtract(n("1000")), n("1000"), n(total));
    }

    @Test
    @DisplayName("⭐ 同じ中身は同じ指紋（2200.00 と 2200.0 は同じ数）。品名・数量・単価・税区分・金額・合計のどれが変わっても別の指紋")
    void fingerprintFollowsWhatTheBuyerSees() {
        String base = SaleStatementDocumentService.fingerprint(content("見本新断", "2200", "50", false, "110000", "121000"));
        assertThat(base).hasSize(64);
        assertThat(SaleStatementDocumentService.fingerprint(content("見本新断", "2200.00", "50.0", false, "110000", "121000.00")))
                .isEqualTo(base);
        assertThat(List.of(
                SaleStatementDocumentService.fingerprint(content("見本H2", "2200", "50", false, "110000", "121000")),
                SaleStatementDocumentService.fingerprint(content("見本新断", "2190", "50", false, "110000", "121000")),
                SaleStatementDocumentService.fingerprint(content("見本新断", "2200", "49", false, "110000", "121000")),
                SaleStatementDocumentService.fingerprint(content("見本新断", "2200", "50", true, "110000", "121000")),
                SaleStatementDocumentService.fingerprint(content("見本新断", "2200", "50", false, "109999", "121000")),
                SaleStatementDocumentService.fingerprint(content("見本新断", "2200", "50", false, "110000", "120999"))))
                .doesNotContain(base).doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("顧客の番号だけ変わっても（顧客統合）同じ指紋＝次の版を付けない。買主の名前が変われば紙が変わるので別の指紋")
    void fingerprintIgnoresTheCustomerIdButNotTheName() {
        Content c = content("見本新断", "2200", "50", false, "110000", "121000");
        String base = SaleStatementDocumentService.fingerprint(c);
        Content merged = new Content(c.date(), 99L, c.customerName(), c.slips(), c.subtotal(), c.tax(), c.total());
        Content renamed = new Content(c.date(), c.customerId(), "見本メタル商事", c.slips(), c.subtotal(), c.tax(), c.total());
        Content otherDay = new Content("2026-11-11", c.customerId(), c.customerName(), c.slips(), c.subtotal(), c.tax(), c.total());
        assertThat(SaleStatementDocumentService.fingerprint(merged)).isEqualTo(base);
        assertThat(SaleStatementDocumentService.fingerprint(renamed)).isNotEqualTo(base);
        assertThat(SaleStatementDocumentService.fingerprint(otherDay)).isNotEqualTo(base);
    }

    @Test
    @DisplayName("品名に区切りの字が入っていても、別の中身と同じ指紋にならない（長さを前に置く）")
    void fingerprintIsNotFooledBySeparators() {
        SlipPart one = new SlipPart(11, 1, null, n("0"), n("0"), List.of(new Line("A|1|kg", n("1"), "kg", n("1"), false, n("1"))));
        SlipPart two = new SlipPart(11, 1, null, n("0"), n("0"), List.of(new Line("A", n("1"), "kg|1", n("1"), false, n("1"))));
        Content a = new Content("2026-11-10", 7L, "見本", List.of(one), n("0"), n("0"), n("0"));
        Content b = new Content("2026-11-10", 7L, "見本", List.of(two), n("0"), n("0"), n("0"));
        assertThat(SaleStatementDocumentService.fingerprint(a)).isNotEqualTo(SaleStatementDocumentService.fingerprint(b));
    }

    @Test
    @DisplayName("ファイル名: 買主・日・版（確定前は「未確定」）・社内用。名前に使えない字は落とす")
    void fileNames() {
        Content c = content("見本新断", "1", "1", false, "1", "1001");
        assertThat(SaleStatementDocumentService.fileName(c, 1, "BUYER")).isEqualTo("売上明細書_見本メタル_20261110_第1版.pdf");
        assertThat(SaleStatementDocumentService.fileName(c, 3, "INTERNAL")).isEqualTo("売上明細書_見本メタル_20261110_第3版_社内用.pdf");
        assertThat(SaleStatementDocumentService.fileName(c, null, "BUYER")).isEqualTo("売上明細書_見本メタル_20261110_未確定.pdf");
        Content odd = new Content("2026-11-10", null, "見本/メタル:\"A\"", c.slips(), c.subtotal(), c.tax(), c.total());
        assertThat(SaleStatementDocumentService.fileName(odd, 1, "BUYER")).isEqualTo("売上明細書_見本メタルA_20261110_第1版.pdf");
        Content blank = new Content("2026-11-10", null, "", c.slips(), c.subtotal(), c.tax(), c.total());
        assertThat(SaleStatementDocumentService.fileName(blank, 1, "BUYER")).isEqualTo("売上明細書_買主_20261110_第1版.pdf");
    }

    @Test
    @DisplayName("種類は BUYER（既定）と INTERNAL だけ。知らない種類は断る")
    void audiences() {
        assertThat(SaleStatementDocumentService.audienceOf(null)).isEqualTo("BUYER");
        assertThat(SaleStatementDocumentService.audienceOf("BUYER")).isEqualTo("BUYER");
        assertThat(SaleStatementDocumentService.audienceOf("INTERNAL")).isEqualTo("INTERNAL");
        assertThatThrownBy(() -> SaleStatementDocumentService.audienceOf("invoice")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("伝票が無い・多すぎる依頼は DB へ行く前に断る")
    void refusesEmptyAndHuge() {
        var svc = new SaleStatementDocumentService(null, null, null, null, null, null, null, null);
        assertThatThrownBy(() -> svc.print(List.of(), "BUYER", "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> svc.list(null)).isInstanceOf(IllegalArgumentException.class);
        List<Long> many = java.util.stream.LongStream.rangeClosed(1, SaleStatementDocumentService.MAX_SLIPS + 1).boxed().toList();
        assertThatThrownBy(() -> svc.print(many, "BUYER", "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> svc.print(List.of(1L), "invoice", "admin1")).isInstanceOf(IllegalArgumentException.class);
    }
}
