package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.TempWeighSlipPayload;
import com.scrapmetalrecycling.dto.TempWeighSlipRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 一時計量票: 検証・正規化・<b>金額計算（正式伝票と同じ実装）</b>・要約・照合用の摘要（DB なし）。
 * 計算の期待値は<b>手計算</b>（プログラムの出力を写していない）。
 */
@DisplayName("一時計量票: 検証・計算・要約・照合用の摘要（DB なし）")
class TempWeighSlipServiceTest {

    // ── 組み立て ──

    private static TempWeighSlipRequest req(String type, TempWeighSlipRequest.Item... items) {
        return new TempWeighSlipRequest(UUID.randomUUID(), type, null, null, null, null, List.of(items));
    }

    private static TempWeighSlipRequest reqTax(String type, String mode, String rate, TempWeighSlipRequest.Item... items) {
        return new TempWeighSlipRequest(UUID.randomUUID(), type, null, null, mode,
                rate == null ? null : new BigDecimal(rate), List.of(items));
    }

    private static TempWeighSlipRequest reqWho(String type, String customer, String plate, TempWeighSlipRequest.Item... items) {
        return new TempWeighSlipRequest(UUID.randomUUID(), type, customer, plate, null, null, List.of(items));
    }

    private static BigDecimal bd(String v) {
        return v == null ? null : new BigDecimal(v);
    }

    /** 品名・総重・単価（null = 単価が空）だけの行 */
    private static TempWeighSlipRequest.Item item(String name, String gross, String price) {
        return new TempWeighSlipRequest.Item(name, bd(gross), null, null, null, bd(price), null);
    }

    private static TempWeighSlipRequest.Item item(String name, String gross) {
        return item(name, gross, null);
    }

    private static TempWeighSlipPayload norm(TempWeighSlipRequest r) {
        return TempWeighSlipService.normalize(r);
    }

    private static void assertBad(TempWeighSlipRequest r) {
        assertThatThrownBy(() -> norm(r)).isInstanceOf(IllegalArgumentException.class);
    }

    // ── 検証 ──

    @Test
    @DisplayName("品名と総重だけで通る。客先・車号・単価は要らない（空は NULL）。単価が空なら金額・税・合計も無い")
    void onlyNameAndGrossWeightAreRequired() {
        TempWeighSlipPayload p = norm(req("PURCHASE", item("銅くず", "30")));
        assertThat(p.customerName()).isNull();
        assertThat(p.plateNo()).isNull();
        assertThat(p.items()).hasSize(1);
        var it = p.items().get(0);
        assertThat(it.grossWeight()).isEqualByComparingTo("30");
        assertThat(it.netWeight()).isEqualByComparingTo("30");
        assertThat(it.unitPrice()).isNull();
        assertThat(it.amount()).isNull();
        assertThat(it.unit()).isEqualTo("kg");
        assertThat(p.totalAmount()).isNull();
        assertThat(p.taxAmount()).isNull();
        assertThat(p.priceComplete()).isFalse();
    }

    @Test
    @DisplayName("空白だけの客先・車号は NULL（空文字にしない）。前後の空白は落とす")
    void blankOptionalFieldsBecomeNull() {
        TempWeighSlipPayload p = norm(reqWho("SALE", "   ", "", item("  鉄  ", "1.5")));
        assertThat(p.customerName()).isNull();
        assertThat(p.plateNo()).isNull();
        assertThat(p.items().get(0).productName()).isEqualTo("鉄");
    }

    @Test
    @DisplayName("品目が 0 行・品名が空・総重が 0 以下／空・正味が 0 は出せない")
    void rejectsRowsThatCannotBePrinted() {
        assertBad(new TempWeighSlipRequest(UUID.randomUUID(), "PURCHASE", null, null, null, null, List.of()));
        assertBad(req("PURCHASE", item("  ", "1")));
        assertBad(req("PURCHASE", item("銅", "0")));
        assertBad(req("PURCHASE", item("銅", "-1")));
        assertBad(req("PURCHASE", item("銅", null)));
        // 皮重が総重と同じ＝正味 0。皮重が総重を超える＝正味が負（正式伝票の計算が拒否する）
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), bd("10"), null, null, null, null)));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), bd("11"), null, null, null, null)));
        // 重量引で正味が 0 になる
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), null, null, bd("10"), null, null)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "OTHER", "purchase"})
    @DisplayName("種別は PURCHASE か SALE だけ")
    void rejectsUnknownSlipType(String type) {
        assertBad(req(type, item("銅", "1")));
    }

    @Test
    @DisplayName("鍵が無い／行数・文字数・小数の上限を超える入力は拒否する")
    void enforcesLimits() {
        assertBad(new TempWeighSlipRequest(null, "PURCHASE", null, null, null, null, List.of(item("銅", "1"))));
        var many = IntStream.rangeClosed(1, TempWeighSlipService.MAX_ITEMS + 1).mapToObj(i -> item("品" + i, "1"))
                .toArray(TempWeighSlipRequest.Item[]::new);
        assertBad(req("PURCHASE", many));
        assertBad(req("PURCHASE", item("あ".repeat(101), "1")));
        assertBad(reqWho("PURCHASE", "あ".repeat(101), null, item("銅", "1")));
        assertBad(reqWho("PURCHASE", null, "1".repeat(21), item("銅", "1")));
        assertBad(req("PURCHASE", item("銅", "1.234")));
        assertBad(req("PURCHASE", item("銅", "100000")));  // 総重の上限は 99999.9（正式伝票と同じ）
        assertBad(req("PURCHASE", item("銅", "1", "10.123")));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), bd("0.123"), null, null, null, null)));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), null, bd("5.00001"), null, null, null)));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), null, bd("101"), null, null, null)));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), null, null, null, bd("10000000"), null)));
        assertBad(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("10"), null, null, null, bd("-10000000"), null)));
    }

    @Test
    @DisplayName("小数 2 位までは通り、末尾の 0 は小数に数えない（1.50 は通る）")
    void twoDecimalPlacesAreAccepted() {
        assertThat(norm(req("PURCHASE", item("銅", "1.25"))).items().get(0).grossWeight()).isEqualByComparingTo("1.25");
        assertThat(norm(req("PURCHASE", item("銅", "1.500"))).items().get(0).grossWeight()).isEqualByComparingTo("1.5");
    }

    // ── 計算（正式伝票と同じ実装・手計算） ──

    @Test
    @DisplayName("販売（税抜・10%）: 鉄 120.5×35=4,217／銅 15.2×980=14,896 → 税 1,911・合計 21,024（草稿 v3.1 の数字）")
    void saleExclusiveMatchesTheApprovedDraft() {
        // 120.5×35 = 4217.5 → floor 4217。15.2×980 = 14896.0。合計 19,113。税 = round(1911.3) = 1911
        TempWeighSlipPayload p = norm(req("SALE", item("鉄", "120.5", "35"), item("銅", "15.2", "980")));
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("4217");
        assertThat(p.items().get(1).amount()).isEqualByComparingTo("14896");
        assertThat(p.taxAmount()).isEqualByComparingTo("1911");
        assertThat(p.totalAmount()).isEqualByComparingTo("21024");
        assertThat(p.salePriceTaxMode()).isEqualTo("EXCL");
        assertThat(p.taxRate()).isEqualByComparingTo("10");
        assertThat(p.priceComplete()).isTrue();
    }

    @Test
    @DisplayName("仕入（内税）: 各行を 5 円の倍数へ向下 → 4,217→4,215・14,896→14,895・合計 19,110・税 round(1737.27)=1,737")
    void purchaseRoundsEachLineDownToFiveYen() {
        TempWeighSlipPayload p = norm(req("PURCHASE", item("鉄", "120.5", "35"), item("銅", "15.2", "980")));
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("4215");
        assertThat(p.items().get(1).amount()).isEqualByComparingTo("14895");
        assertThat(p.totalAmount()).isEqualByComparingTo("19110");
        assertThat(p.taxAmount()).isEqualByComparingTo("1737");
        assertThat(p.salePriceTaxMode()).isNull();
        assertThat(p.taxRate()).isEqualByComparingTo("10");
    }

    @Test
    @DisplayName("販売（税込入力）: 金額は打ったまま・合計は 19,113・税は 19,113×10/110=1,737.54→1,738")
    void saleInclusiveKeepsTheTypedAmountsAndBackCalculatesTax() {
        TempWeighSlipPayload p = norm(reqTax("SALE", "INCL", null, item("鉄", "120.5", "35"), item("銅", "15.2", "980")));
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("4217");
        assertThat(p.totalAmount()).isEqualByComparingTo("19113");
        assertThat(p.taxAmount()).isEqualByComparingTo("1738");
        assertThat(p.salePriceTaxMode()).isEqualTo("INCL");
    }

    @Test
    @DisplayName("販売の税率は指定できる: 8% なら 1,000 → 税 80・合計 1,080。空は 10")
    void saleTaxRateIsUsed() {
        TempWeighSlipPayload p = norm(reqTax("SALE", null, "8", item("鉄", "100", "10")));
        assertThat(p.taxAmount()).isEqualByComparingTo("80");
        assertThat(p.totalAmount()).isEqualByComparingTo("1080");
        assertThat(p.taxRate()).isEqualByComparingTo("8");
        assertThat(norm(reqTax("SALE", null, null, item("鉄", "100", "10"))).taxRate()).isEqualByComparingTo("10");
    }

    @ParameterizedTest
    @ValueSource(strings = {"-1", "100.01", "101", "8.123"})
    @DisplayName("🔴 販売の税率が範囲外・小数 3 位以上なら 400。黙って 10 に落とさない（紙の税額が静かに変わる）")
    void invalidSaleTaxRateIsRejected(String rate) {
        assertBad(reqTax("SALE", null, rate, item("鉄", "100", "10")));
    }

    @Test
    @DisplayName("仕入は税率・税区分を無視して内税 10 固定（8% を送っても 10%・INCL を送っても保存しない）")
    void purchaseIgnoresTaxRateAndMode() {
        TempWeighSlipPayload p = norm(reqTax("PURCHASE", "INCL", "8", item("鉄", "100", "11")));
        assertThat(p.taxRate()).isEqualByComparingTo("10");
        assertThat(p.salePriceTaxMode()).isNull();
        // 100×11 = 1100（5 の倍数）。内税 round(1100×10/110) = 100。8% の外税 88 にはならない
        assertThat(p.totalAmount()).isEqualByComparingTo("1100");
        assertThat(p.taxAmount()).isEqualByComparingTo("100");
        // 仕入では税区分が不正な文字でも拒否せず無視する（無関係な値で出せなくならない）
        assertThat(norm(reqTax("PURCHASE", "TAX_FREE", "999", item("鉄", "100", "11"))).totalAmount()).isEqualByComparingTo("1100");
    }

    @Test
    @DisplayName("販売の税区分は EXCL / INCL（空は EXCL）。それ以外は 400")
    void saleModeMustBeKnown() {
        assertThat(norm(reqTax("SALE", null, null, item("鉄", "1", "100"))).salePriceTaxMode()).isEqualTo("EXCL");
        assertThat(norm(reqTax("SALE", "  ", null, item("鉄", "1", "100"))).salePriceTaxMode()).isEqualTo("EXCL");
        assertBad(reqTax("SALE", "TAX_FREE", null, item("鉄", "1", "100")));
        assertBad(reqTax("SALE", "incl", null, item("鉄", "1", "100")));
    }

    @Test
    @DisplayName("正味 = 総重 − 皮重 − ダスト引 − 重量引（ダスト引は (総重−皮重)×率 を 1 回だけ小数 2 位へ四捨五入）")
    void netWeightFollowsTheFormalFormula() {
        // 基礎 100−10 = 90。ダスト 90×5% = 4.50。正味 100−10−4.50−1.5 = 84.00。金額 floor(84×10) = 840
        var line = new TempWeighSlipRequest.Item("鉄", bd("100"), bd("10"), bd("5"), bd("1.5"), bd("10"), null);
        TempWeighSlipPayload p = norm(req("SALE", line));
        var it = p.items().get(0);
        assertThat(it.dustDeduction()).isEqualByComparingTo("4.50");
        assertThat(it.netWeight()).isEqualByComparingTo("84.00");
        assertThat(it.amount()).isEqualByComparingTo("840");
        // 紙に出さない皮重・ダスト率・重量引も冻結には残る（正式開単への参考）
        assertThat(it.emptyWeight()).isEqualByComparingTo("10");
        assertThat(it.dustRate()).isEqualByComparingTo("5");
        assertThat(it.weightDeduction()).isEqualByComparingTo("1.5");
    }

    @Test
    @DisplayName("ダスト引は小数 2 位へ 1 回だけ四捨五入（HALF_UP）: 11.5×10%=1.15 はそのまま・0.05×10%=0.005 は 0.01")
    void dustIsRoundedOnceHalfUp() {
        // 基礎 11.5 × 10% = 1.15 → HALF_UP で 1.15（2 桁なのでそのまま）。正味 11.5−1.15 = 10.35。金額 floor(10.35×100) = 1035
        var a = new TempWeighSlipRequest.Item("鉄", bd("11.5"), null, bd("10"), null, bd("100"), null);
        TempWeighSlipPayload p = norm(req("SALE", a));
        assertThat(p.items().get(0).dustDeduction()).isEqualByComparingTo("1.15");
        assertThat(p.items().get(0).netWeight()).isEqualByComparingTo("10.35");
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("1035");
        // 基礎 0.05 × 10% = 0.005 → HALF_UP で 0.01（四捨五入）。正味 0.05−0.01 = 0.04
        var b = new TempWeighSlipRequest.Item("鉄", bd("0.05"), null, bd("10"), null, bd("100"), null);
        TempWeighSlipPayload q = norm(req("SALE", b));
        assertThat(q.items().get(0).dustDeduction()).isEqualByComparingTo("0.01");
        assertThat(q.items().get(0).netWeight()).isEqualByComparingTo("0.04");
    }

    @Test
    @DisplayName("🔴 単価 0 は有効（金額 ¥0・合計に入る）。空とは別物")
    void zeroUnitPriceIsValidAndCounted() {
        // 鉄 4217 + 銅 14896 + 雑品 0×8.0 = 0 → 合計は変わらない（草稿の「雑品 ¥0」の板と同じ数）
        TempWeighSlipPayload p = norm(req("SALE", item("鉄", "120.5", "35"), item("銅", "15.2", "980"), item("雑品", "8", "0")));
        assertThat(p.items().get(2).unitPrice()).isNotNull();
        assertThat(p.items().get(2).unitPrice()).isEqualByComparingTo("0");
        assertThat(p.items().get(2).amount()).isEqualByComparingTo("0");
        assertThat(p.priceComplete()).isTrue();
        assertThat(p.taxAmount()).isEqualByComparingTo("1911");
        assertThat(p.totalAmount()).isEqualByComparingTo("21024");
    }

    @Test
    @DisplayName("🔴 1 行でも単価が空なら税額・合計は出さない。単価のある行の金額は出る・0 の行は ¥0・空の行は空")
    void anyBlankPriceHidesTheTotals() {
        TempWeighSlipPayload p = norm(req("SALE", item("鉄", "120.5", "35"), item("銅", "15.2", "0"), item("アルミ", "8")));
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("4217");
        assertThat(p.items().get(1).unitPrice()).isEqualByComparingTo("0");
        assertThat(p.items().get(1).amount()).isEqualByComparingTo("0");
        assertThat(p.items().get(2).unitPrice()).isNull();
        assertThat(p.items().get(2).amount()).isNull();
        assertThat(p.totalAmount()).isNull();
        assertThat(p.taxAmount()).isNull();
        assertThat(p.priceComplete()).isFalse();
    }

    @Test
    @DisplayName("値引き行（負の単価）: 10kg×−100 = −1,000 → 販売の税 −100・合計 −1,100（正式伝票と同じ向き）")
    void negativeUnitPriceFlowsThrough() {
        TempWeighSlipPayload p = norm(req("SALE", item("値引き", "10", "-100")));
        assertThat(p.items().get(0).amount()).isEqualByComparingTo("-1000");
        assertThat(p.taxAmount()).isEqualByComparingTo("-100");
        assertThat(p.totalAmount()).isEqualByComparingTo("-1100");
        // 仕入は 5 円の倍数へ −∞ 方向: 10×−101 = −1010 → −1010（5 の倍数）。10×−103 = −1030 は元から。7×−101 = −707 → −710
        TempWeighSlipPayload q = norm(req("PURCHASE", item("値引き", "7", "-101")));
        assertThat(q.items().get(0).amount()).isEqualByComparingTo("-710");
    }

    @Test
    @DisplayName("🔴 合計の上限は税込合計で見る: 1,000kg×9,999,999 は税抜入力なら 10 億超で 400、税込入力（合計=金額）なら通る")
    void totalCapAppliesToTheTaxInclusiveTotal() {
        // 金額 9,999,999,000。税抜なら税 999,999,900 が乗って合計 10,999,998,900 > 9,999,999,999
        assertBad(reqTax("SALE", "EXCL", null, item("鉄", "1000", "9999999")));
        // 税込入力は合計＝金額 9,999,999,000 ≤ 上限
        assertThat(norm(reqTax("SALE", "INCL", null, item("鉄", "1000", "9999999"))).totalAmount())
                .isEqualByComparingTo("9999999000");
        // 1 行の上限いっぱい（99999.9kg × 9,999,999）は行の検証は通るが、合計の上限で止まる
        assertBad(reqTax("SALE", "INCL", null, item("鉄", "99999.9", "9999999")));
    }

    @Test
    @DisplayName("🔴 金額・正味・行ごとの税区分はリクエストに載せても無視される（サーバーが計算した値だけが残る）")
    void amountNetAndLineTaxModeAreNotAccepted() throws Exception {
        String bodyJson = """
                {"clientRequestId":"%s","slipType":"SALE","salePriceTaxMode":"EXCL",
                 "items":[{"productName":"鉄","grossWeight":10,"unitPrice":100,
                           "amount":999999,"netWeight":1,"priceTaxMode":"INCL","dustDeduction":9}]}
                """.formatted(UUID.randomUUID());
        TempWeighSlipRequest r = new ObjectMapper().readValue(bodyJson, TempWeighSlipRequest.class);
        TempWeighSlipPayload p = norm(r);
        var it = p.items().get(0);
        assertThat(it.amount()).as("amount は無視").isEqualByComparingTo("1000");
        assertThat(it.netWeight()).as("netWeight は無視").isEqualByComparingTo("10");
        assertThat(it.dustDeduction()).as("dustDeduction は無視").isEqualByComparingTo("0");
        assertThat(p.salePriceTaxMode()).as("行の priceTaxMode:INCL は無視、整単の EXCL").isEqualTo("EXCL");
        assertThat(p.totalAmount()).isEqualByComparingTo("1100");
    }

    // ── 照合用の摘要・要約・番号 ──

    @Test
    @DisplayName("照合用の摘要: 同じ内容は同じ・違う内容は違う・書き方の揺れ（空白・末尾 0）には左右されない")
    void digestFollowsNormalizedContent() {
        var a = norm(reqWho("PURCHASE", "田中", "1234", item("銅", "30", "10")));
        var same = norm(reqWho("PURCHASE", " 田中 ", "1234", item(" 銅 ", "30.00", "10.0")));
        var otherWeight = norm(reqWho("PURCHASE", "田中", "1234", item("銅", "31", "10")));
        var otherType = norm(reqWho("SALE", "田中", "1234", item("銅", "30", "10")));
        var otherPrice = norm(reqWho("PURCHASE", "田中", "1234", item("銅", "30", "11")));
        assertThat(TempWeighSlipService.digest(a)).isEqualTo(TempWeighSlipService.digest(same));
        assertThat(TempWeighSlipService.digest(a)).isNotEqualTo(TempWeighSlipService.digest(otherWeight));
        assertThat(TempWeighSlipService.digest(a)).isNotEqualTo(TempWeighSlipService.digest(otherType));
        assertThat(TempWeighSlipService.digest(a)).isNotEqualTo(TempWeighSlipService.digest(otherPrice));
        assertThat(TempWeighSlipService.digest(a)).matches("^[0-9a-f]{64}$");
    }

    @Test
    @DisplayName("🔴 照合用の摘要は「単価が空」と「単価 0」を別物にする・税区分・税率の違いも別物にする")
    void digestDistinguishesBlankFromZeroAndTaxSettings() {
        var blank = norm(req("SALE", item("銅", "30")));
        var zero = norm(req("SALE", item("銅", "30", "0")));
        assertThat(TempWeighSlipService.digest(blank)).isNotEqualTo(TempWeighSlipService.digest(zero));
        var excl = norm(reqTax("SALE", "EXCL", null, item("銅", "30", "10")));
        var incl = norm(reqTax("SALE", "INCL", null, item("銅", "30", "10")));
        var rate8 = norm(reqTax("SALE", "EXCL", "8", item("銅", "30", "10")));
        assertThat(TempWeighSlipService.digest(excl)).isNotEqualTo(TempWeighSlipService.digest(incl));
        assertThat(TempWeighSlipService.digest(excl)).isNotEqualTo(TempWeighSlipService.digest(rate8));
        // 仕入は税率・税区分を見ないので、送ってきた値が違っても同じ内容として照合できる
        var p1 = norm(reqTax("PURCHASE", "INCL", "8", item("銅", "30", "10")));
        var p2 = norm(reqTax("PURCHASE", null, null, item("銅", "30", "10")));
        assertThat(TempWeighSlipService.digest(p1)).isEqualTo(TempWeighSlipService.digest(p2));
    }

    @Test
    @DisplayName("サービス層の権限: ADMIN/OPERATOR だけ通る。FIELD_OPERATOR・role 不明・未特定は拒否（拦截器とは別の、この層だけの守り）")
    void serviceLayerChecksTheCurrentRole() {
        var service = new TempWeighSlipService(null, null);
        for (String ok : List.of("ADMIN", "OPERATOR")) {
            var a = new com.scrapmetalrecycling.dto.CurrentActor(1L, "x", "名", ok, java.util.Set.of());
            assertThat(service.requireOperator(a)).isSameAs(a);
        }
        for (String bad : java.util.Arrays.asList("FIELD_OPERATOR", "VIEWER", "", null)) {
            var a = new com.scrapmetalrecycling.dto.CurrentActor(1L, "x", "名", bad, java.util.Set.of());
            assertThatThrownBy(() -> service.requireOperator(a))
                    .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        }
        assertThatThrownBy(() -> service.requireOperator(null))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
    }

    @Test
    @DisplayName("一覧の要約（正味で書く）と受付番号の書式（「仮No. 0042」・T- は使わない）")
    void summaryAndLabel() {
        var one = norm(req("PURCHASE", item("銅くず", "30")));
        assertThat(TempWeighSlipService.summary(one)).isEqualTo("銅くず 30kg");
        var two = norm(req("PURCHASE", item("銅くず", "30.5"), item("鉄", "5")));
        assertThat(TempWeighSlipService.summary(two)).isEqualTo("銅くず 30.5kg 他1件");
        // 正味で書く（総重 100・皮重 10 → 90kg）
        var tare = norm(req("PURCHASE", new TempWeighSlipRequest.Item("銅", bd("100"), bd("10"), null, null, null, null)));
        assertThat(TempWeighSlipService.summary(tare)).isEqualTo("銅 90kg");
        assertThat(TempWeighSlipService.label(42)).isEqualTo("仮No. 0042");
        assertThat(TempWeighSlipService.label(12345)).isEqualTo("仮No. 12345");
        assertThat(TempWeighSlipService.label(42)).doesNotContain("T-");
        assertThat(TempWeighSlipService.numberOnly(42)).isEqualTo("0042");
    }

    @Test
    @DisplayName("要約は 200 字に収まる（列は VARCHAR(200)）")
    void summaryIsTruncated() {
        var long100 = "あ".repeat(100);
        var p = norm(req("PURCHASE", item(long100, "1"), item(long100, "1")));
        assertThat(TempWeighSlipService.summary(p).length()).isLessThanOrEqualTo(200);
    }
}
