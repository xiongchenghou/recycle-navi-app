package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売上の紙が「仕入の紙」のままだった件の守衛（2026-08-17 大王が実物を見て指摘）。
 *
 * <p>PDF が `isSale` を見ていたのは<b>表題と収入印紙だけ</b>で、明細表・税の行・敬称は
 * 売買で完全に同一だった。税は V25 以降 <b>仕入＝内税／販売＝外税</b>に分かれているのに
 * 紙がそれを知らず、販売でも「単価(税込)」と刷っていた。</p>
 *
 * <p><b>実害</b>: 大王の実例で「単価(税込) ¥120 × 8,776kg = ¥1,053,120」と刷られているのに
 * 税込額計は ¥1,158,432。買主から見て金額が食い違う。</p>
 *
 * <p>⚠️ <b>断言は必ず両方向で書く</b>（販売に在る／仕入に無い）。
 * 片方向だけだと、何も刷らない実装でも通り抜ける。</p>
 */
@DisplayName("売上伝票の顔: 明細・税・敬称が仕入と分かれているか")
class PdfServiceSaleFaceTest {

    /** 大王の実例と同じ数字（8,776kg × ¥120） */
    private static final BigDecimal QTY = new BigDecimal("8776.0");
    private static final BigDecimal UNIT = new BigDecimal("120");
    private static final BigDecimal BEFORE_TAX = new BigDecimal("1053120");

    private String textOf(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                sb.append(PdfTextExtractor.getTextFromPage(doc.getPage(i)));
            }
            // ⚠️ Noto CJK の ToUnicode は「入・車・力・金・日」等を**康熙部首の碼位**で返す
            //    （実測: 金 → ⾦ U+2FA6、入 → ⼊ U+2F0A）。見た目は同じでも contains が外れ、
            //    「金額(税抜)」を探しても永久に見つからない。NFKC で統合漢字へ寄せてから断言する。
            //    ※ PdfServiceSaleLayoutTest が既に同じ手当てをしている — そちらに揃えた。
            return java.text.Normalizer.normalize(sb.toString(), java.text.Normalizer.Form.NFKC);
        }
    }

    private SlipPrintDTO slip(String type, BigDecimal rate, BigDecimal tax, BigDecimal total) {
        return SlipPrintDTO.builder()
                .slipNo(90056).slipType(type)
                .transactionDate(LocalDateTime.of(2026, 8, 17, 22, 26))
                .customerName("近持").plateNo("78").operatorName("四本松 誠")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("ステンレスB（付物有）")
                        .grossWeight(QTY).netWeight(QTY)
                        .unitPrice(UNIT).amount(BEFORE_TAX)
                        .build()))
                .totalNetWeight(QTY)
                .totalAmountBeforeTax(BEFORE_TAX)
                .taxRate(rate).taxAmount(tax).totalAmount(total)
                .build();
    }

    private CompanySettings settings() {
        return CompanySettings.builder()
                .companyName("仁和商事(株)")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .build();
    }

    private final PdfService pdf = new PdfService(null, null);

    private String saleText() throws Exception {
        return textOf(pdf.buildPdf(slip("SALE", new BigDecimal("10.00"),
                new BigDecimal("105312"), new BigDecimal("1158432")), settings()));
    }

    private String purchaseText() throws Exception {
        return textOf(pdf.buildPdf(slip("PURCHASE", new BigDecimal("10.00"),
                new BigDecimal("95738"), BEFORE_TAX), settings()));
    }

    @Test
    @DisplayName("⭐ 単価の見出し: 販売は税抜・仕入は税込（今回いちばん重い誤り）")
    void unitPriceHeaderSplits() throws Exception {
        assertThat(saleText()).contains("単価(税抜)").doesNotContain("単価(税込)");
        assertThat(purchaseText()).contains("単価(税込)").doesNotContain("単価(税抜)");
    }

    @Test
    @DisplayName("金額の見出しも売買で分かれる")
    void amountHeaderSplits() throws Exception {
        assertThat(saleText()).contains("金額(税抜)");
        assertThat(purchaseText()).contains("金額(税込)");
    }

    @Test
    @DisplayName("⭐ 消費税の行: 販売から「内」が消える（外税は足すもの）")
    void taxLabelSplits() throws Exception {
        assertThat(saleText()).contains("消費税10%").doesNotContain("内消費税");
        assertThat(purchaseText()).contains("内消費税10%");
    }

    @Test
    @DisplayName("⭐ 8% の伝票は「8%」と刷る（10% 埋め込みは税務書類の誤記だった）")
    void eightPercentIsPrinted() throws Exception {
        String t = textOf(pdf.buildPdf(slip("SALE", new BigDecimal("8.00"),
                new BigDecimal("84249"), new BigDecimal("1137369")), settings()));
        assertThat(t).contains("消費税8%").doesNotContain("消費税10%");
    }

    @Test
    @DisplayName("⚠️ 税率が無い旧伝票でも「消費税null%」を刷らない")
    void nullRateStillPrintsTen() throws Exception {
        String t = textOf(pdf.buildPdf(slip("SALE", null,
                new BigDecimal("105312"), new BigDecimal("1158432")), settings()));
        assertThat(t).contains("消費税10%").doesNotContain("null");
    }

    @Test
    @DisplayName("⭐ 販売は「税抜合計」が出て、買主が明細から検算できる")
    void saleShowsSubtotal() throws Exception {
        assertThat(saleText()).contains("税抜合計").contains("税込合計");
        // 仕入は明細の和がそのまま税込なので2行のまま
        assertThat(purchaseText()).contains("税込額計").doesNotContain("税抜合計");
    }

    @Test
    @DisplayName("⭐ 敬称: 販売は御中（買主は業者）・仕入は様")
    void honorificSplits() throws Exception {
        assertThat(saleText()).contains("御中").doesNotContain(" 様");
        assertThat(purchaseText()).contains("様").doesNotContain("御中");
    }

    @Test
    @DisplayName("⭐ 仕入先向けの価格調整の脚注は、販売の紙に出さない")
    void priceNoteIsPurchaseOnly() throws Exception {
        assertThat(saleText()).doesNotContain("価格に疑問");
        assertThat(purchaseText()).contains("価格に疑問");
    }

    @Test
    @DisplayName("印紙まわりは従来どおり（販売には枠も脚注も出ない）")
    void stampStaysPurchaseOnly() throws Exception {
        // 2026-09-18 大王裁定で<b>仕入側からも</b>枠と脚注を外した（明細の行高へ回すため）。
        // 以前ここは「売上に無く仕入に在る」ことで両者の差を言っていたが、いまは両方とも無い。
        // 不在だけでは空転するので、それぞれの紙が正しく読めていることを先に言う。
        assertThat(saleText()).as("陽性対照: 売上の紙").contains("売上伝票(控)");
        assertThat(purchaseText()).as("陽性対照: 仕入の紙").contains("仕入伝票(控)");
        assertThat(saleText()).doesNotContain("収入印紙").doesNotContain("印紙代");
        assertThat(purchaseText()).as("🔴 仕入も出さない（2026-09-18 裁定）")
                .doesNotContain("収入印紙").doesNotContain("印紙代");
    }

    @Test
    void mixedPricesRemainRawAndPrintTheirModesWithoutChangingPaperGeometry() throws Exception {
        SlipPrintDTO data = slip("SALE", BigDecimal.TEN,new BigDecimal("4450"),new BigDecimal("48950"));
        data.setTotalAmountBeforeTax(new BigDecimal("44500"));
        data.setItems(List.of(
                SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("テスト鉄")
                    .grossWeight(new BigDecimal("1000")).netWeight(new BigDecimal("1000"))
                    .unitPrice(new BigDecimal("44")).amount(new BigDecimal("44000")).priceTaxMode("EXCL").build(),
                SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(2).productName("テスト込")
                    .grossWeight(BigDecimal.ONE).netWeight(BigDecimal.ONE)
                    .unitPrice(new BigDecimal("550")).amount(new BigDecimal("550")).priceTaxMode("INCL").build()));
        String rendered = textOf(pdf.buildPdf(data, settings()));
        assertThat(rendered).contains("44(抜)","550(込)","48,950", "4,450", "税抜合計");
        assertThat(rendered).doesNotContain("単価(税抜)","単価(税込)");
        data.getItems().get(0).setPriceTaxMode("INCL");
        assertThat(textOf(pdf.buildPdf(data,settings()))).contains("単価(税込)","金額(税込)");
    }

}
