package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票の<b>版面</b>の守衛（2026-08-18 新設）。
 *
 * <p><b>なぜ要るか。</b> この紙には版面を守るテストが実質 1 本
 * （会社情報が朱印に潜らないこと）しか無く、<b>字号も縦位置も行間も機械は見ていなかった</b>。
 * だから大王が実物を見るまで「顧客名が表に貼り付いている（隙間 0.16mm）」に誰も気づけなかった。
 * ここでは {@link PdfLayoutProbe} で PDF から実座標を読み、目でしか分からなかったことを固定する。</p>
 *
 * <p>⚠️ 断言はすべて<b>壊すと赤くなること</b>を変異で確認済み。</p>
 */
@DisplayName("伝票の版面: 顧客名の置き場と標題の中心")
class PdfSlipLayoutGuardTest {

    private final PdfService pdf = new PdfService(null, null);

    private static final float MM = 2.8346f;
    // ⚠️ 本体（PdfService）の版面定数の<b>写し</b>。2026-09-17 に 6/5mm → 15/7mm へ
    //    変えたとき、ここを直し忘れて「標題が 8.9pt ずれている」と嘘の赤が出た。
    //    ずれていたのは紙ではなくこの2行。本体を動かしたら必ず一緒に動かす。
    private static final float PAD_LEFT = 15f * MM;
    private static final float STAMP_X = 210 * MM - 5f * MM - 58f - 2 * MM;
    private static final float CONTENT_W = (210 - 15 - 7) * MM;

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .registrationNumber("T1234567890123")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票").build();
    }

    private static SlipPrintDTO slip(String customer) {
        return SlipPrintDTO.builder().slipNo(90026).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 8, 18, 1, 30))
                .customerName(customer).plateNo("88").operatorName("四本松 誠")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1)
                        .productName("アルミホイール")
                        .grossWeight(new BigDecimal("777")).netWeight(new BigDecimal("777"))
                        .unitPrice(new BigDecimal("400")).amount(new BigDecimal("310800")).build()))
                .totalNetWeight(new BigDecimal("777"))
                .totalAmountBeforeTax(new BigDecimal("282546"))
                .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("28254"))
                .totalAmount(new BigDecimal("310800")).build();
    }

    /** 本番の実顧客で最長級（顧客CSV 2,945種の実測から） */
    private static final String LONGEST = "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）";

    private List<PdfLayoutProbe.Piece> topSection(String customer) {
        return PdfLayoutProbe.inSection(PdfLayoutProbe.read(pdf.buildPdf(slip(customer), settings())), 2);
    }

    @Test
    @DisplayName("⭐ 顧客名が直下の表に貼り付かない — 大王が「下すぎる」と言った症状そのもの")
    void nameIsNotGluedToTheTable() {
        var p = topSection("山口");
        var name = PdfLayoutProbe.find(p, "山口");
        var firstLabel = PdfLayoutProbe.find(p, "日時");
        assertThat(name).isNotNull();
        assertThat(firstLabel).isNotNull();

        // y は下向きが小さい。名前のほうが上にある。
        float gap = name.baselineY() - firstLabel.baselineY();
        // 直す前は名前の字面下端から罫線まで 0.16mm しか無く、名前が「表の見出し」に見えていた。
        assertThat(gap)
                .as("顧客名のベースラインと、直下の情報表の最初のラベルとの縦の隔たり")
                .isGreaterThanOrEqualTo(15f);
    }

    @Test
    @DisplayName("⭐ 顧客名は 16pt 以上で刷る（大王裁定: 12pt は場所が半分になっていた）")
    void nameIsBigEnough() {
        var name = PdfLayoutProbe.find(topSection("山口"), "山口");
        assertThat(name).isNotNull();
        assertThat(name.fontSize()).as("顧客名の字号").isGreaterThanOrEqualTo(16f);
    }

    @Test
    @DisplayName("⭐ 最長の実顧客名でも朱印の下へ潜らない（この衝突を見張る守衛は今まで無かった）")
    void longestNameStaysClearOfTheStamp() {
        var p = topSection(LONGEST);
        float rightmost = (float) p.stream()
                .filter(x -> x.left() < STAMP_X && x.baselineY() > 841.89f - 100f)
                .filter(x -> x.text().contains("Ｃ") || x.text().contains("様") || x.text().contains("株"))
                .mapToDouble(PdfLayoutProbe.Piece::right).max().orElse(0);
        assertThat(rightmost).as("宛名の右端").isGreaterThan(0f).isLessThan(STAMP_X);
    }

    @Test
    @DisplayName("⭐ 長い顧客名が標題の墨に重ならない（重ねて刷ると読めない紙になる）")
    void longNameDoesNotCollideWithTitle() {
        var p = topSection(LONGEST);
        var title = PdfLayoutProbe.find(p, "仕入伝票(控)");
        assertThat(title).as("標題").isNotNull();

        // 宛名の断片（16pt 前後で左から始まるもの）を集め、標題と2次元で交差しないことを見る
        var nameParts = p.stream()
                .filter(x -> x.left() < CONTENT_W * 0.9f && x.fontSize() >= 10f)
                .filter(x -> x.text().contains("株") || x.text().contains("Ｃ") || x.text().contains("５"))
                .toList();
        assertThat(nameParts).as("宛名の断片が取れていること（空だと断言が空転する）").isNotEmpty();

        for (var part : nameParts) {
            boolean xOverlap = part.left() < title.right() && title.left() < part.right();
            boolean yOverlap = Math.abs(part.baselineY() - title.baselineY())
                    < Math.max(part.fontSize(), title.fontSize());
            assertThat(xOverlap && yOverlap)
                    .as("宛名の断片 %s が標題「%s」と重なっていないこと", part.text(), title.text())
                    .isFalse();
        }
    }

    @Test
    @DisplayName("⭐ 標題が表の中心にある（以前は 3.98mm 左へずれていた・3区画とも）")
    void titleIsCenteredOverTheTable() {
        var title = PdfLayoutProbe.find(topSection("山口"), "仕入伝票(控)");
        assertThat(title).isNotNull();
        float titleCenter = (title.left() + title.right()) / 2f;
        float tableCenter = PAD_LEFT + CONTENT_W / 2f;
        // setCharacterSpacing(2f) が最後の1字の後ろにも入るぶん、数pt の許容を置く
        assertThat(Math.abs(titleCenter - tableCenter))
                .as("標題の中心と表の中心のずれ(pt)")
                .isLessThanOrEqualTo(6f);
    }
}
