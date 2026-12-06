package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 収入印紙まわり（貼付枠と「印紙代のご負担」の脚注）が<b>紙に出ないこと</b>。
 *
 * <p>🔴 <b>2026-09-18 の大王裁定でどちらも廃止した。</b> 実紙を見て「明細の行が窄い」と
 * 判断し、枠と脚注が使っていた高さを明細の行高へ回すことを選んだ（旧版実紙と同じ 14.5pt へ）。
 * つまりこれは不具合ではなく取引であり、<b>勝手に復活してはいけない</b>。</p>
 *
 * <p><b>この試験の前身が守っていたもの</b>（2026-08-16）: 合計 ¥9,880 の仕入伝票に
 * 「収入印紙(5万円超)」の点線枠が刷られていた。枠を描く分岐は<b>金額を一度も見ておらず</b>、
 * 同じ紙の脚注は金額で正しく抑止されていた ——<b>1 枚の伝票の中で判定が 2 つに割れていた</b>。
 * その「2 つに割れる」形は今も同じ危険なので、<b>金額を振った入力で</b>両方の不在を見る。
 * 閾値そのものの知識（5万円ちょうどは課税）は消しておらず {@code StampDutyRuleTest} が固定する。</p>
 *
 * <p>⚠️ <b>不在の断言だけでは空転する</b>（文字抽出が壊れても緑になる）。だから毎回
 * 同じ紙から<b>在るはずのもの</b>（標題・品名・第2区画の価格注記）も読んで陽性対照にする。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("収入印紙: 枠も脚注も紙に出ない（2026-09-18 裁定）")
class PdfServiceStampDutyBoxTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private static SlipPrintDTO slip(String totalAmount, String slipType) {
        return SlipPrintDTO.builder()
                .slipNo(50765)
                .transactionDate(LocalDateTime.of(2026, 8, 16, 10, 30))
                .customerName("柳沢").plateNo("8801").operatorName("四本松 誠")
                .slipType(slipType)
                .totalNetWeight(new BigDecimal("247.0"))
                .totalAmount(new BigDecimal(totalAmount))
                .taxAmount(new BigDecimal("898"))
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("鉄くず")
                        .grossWeight(new BigDecimal("247.0"))
                        .netWeight(new BigDecimal("247.0"))
                        .unitPrice(new BigDecimal("40"))
                        .amount(new BigDecimal(totalAmount)).build()))
                .build();
    }

    /**
     * 会社情報は<b>社名だけ</b>の軽い設定。ここで見たいのは印紙枠の出し分けなので、
     * レイアウトの余白が絡まない範囲に留める。
     *
     * <p>※ ここには以前「住所・TEL・登録番号まで入れると注記が 99mm から押し出されて消える」
     * という注意書きがあった。その不具合は 2026-08-16 に直し、
     * {@link PdfServiceFooterNoteSurvivalTest} が<b>本番実測の会社設定そのまま</b>（登録番号あり）で
     * 注記の生存を固定している。</p>
     */
    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L).companyName("仁和商事株式会社")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください")
                .build();
    }

    private String pdfText(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            // Noto CJK の ToUnicode が康熙部首を返すことがあるので NFKC で揃える
            return java.text.Normalizer.normalize(
                    PdfTextExtractor.getTextFromPage(doc.getPage(1)), java.text.Normalizer.Form.NFKC);
        }
    }

    /** 不在の断言が空転していないことの陽性対照 — 同じ紙から必ず読めるもの。 */
    private void assertPaperWasActuallyRead(String text, String amount) {
        assertThat(text).as("陽性対照: ¥%s の紙から標題と品名が読めていること"
                        + "（読めていないなら不在の断言は何も証明していない）", amount)
                .contains("仕入伝票(控)").contains("鉄くず");
    }

    @ParameterizedTest(name = "仕入 ¥{0} → 枠も脚注も出ない")
    @CsvSource({
            "9880",     // 2026-08-16 に大王が枠を見つけた伝票
            "49999",    // 閾値の直下
            "50000",    // ★ 課税される額。以前はここから枠と脚注が出ていた
            "50001",
            "3792600",  // 明細が詰まる高額
    })
    void neitherBoxNorFooterNoteIsPrintedAtAnyAmount(String amount) throws Exception {
        String text = pdfText(pdfService.buildPdf(slip(amount, "PURCHASE"), settings()));
        assertPaperWasActuallyRead(text, amount);
        assertThat(text).as("¥%s: 収入印紙の貼付枠", amount).doesNotContain("収入印紙");
        assertThat(text).as("¥%s: 印紙代の脚注", amount).doesNotContain("印紙代");
    }

    @Test
    @DisplayName("第2区画の価格注記は生きている — 「脚注を全部やめた」のではない")
    void thePriceNoteStillSurvives() throws Exception {
        String text = pdfText(pdfService.buildPdf(slip("50000", "PURCHASE"), settings()));
        assertThat(text).as("廃止したのは印紙代の 1 行だけ。価格注記まで消えていたら版面が溢れている")
                .contains("価格に疑問");
    }

    @Test
    @DisplayName("売上伝票も同じ（金銭の受取書ではないので元から出ない）")
    void saleNeverShowsBox() throws Exception {
        String text = pdfText(pdfService.buildPdf(slip("770940", "SALE"), settings()));
        assertThat(text).as("陽性対照").contains("売上伝票(控)");
        assertThat(text).doesNotContain("収入印紙").doesNotContain("印紙代");
    }

    @Test
    @DisplayName("金額が無い伝票でも落ちない")
    void nullAmountIsSafe() throws Exception {
        SlipPrintDTO d = slip("50000", "PURCHASE");
        d.setTotalAmount(null);
        String text = pdfText(pdfService.buildPdf(d, settings()));
        assertPaperWasActuallyRead(text, "null");
        assertThat(text).doesNotContain("収入印紙");
    }
}
