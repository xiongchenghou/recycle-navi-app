package com.scrapmetalrecycling.service;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 長い備考が、第2区画の価格注記を紙から押し出さないこと。
 *
 * <p>🔴 <b>2026-09-18 大王裁定「備考は字を小さくしてでも全文刷り、注記を落とさない」。</b>
 * それまでは明細 7 行のとき<b>備考 68 字で注記が紙から消えていた</b>（実測。ERROR ログは
 * 出るが、客に渡る紙には無い）。備考は操作員が打った業務情報なので 1 文字も削らず、
 * 字号のほうを落として両方を載せる。</p>
 *
 * <p>⚠️ <b>下限（{@code FS_REMARK_MIN} = 6.0pt）を割ってまでは縮めない</b> ——
 * 読めない字で刷るのは刷っていないのと同じ。下限でも入らない伝票（実測: 明細 7 行で
 * 備考 130 字以上）は従来どおり溢れ、{@code warnIfOverflowed} が ERROR で鳴く。
 * 本番の備考は 90 日間で最長 17 字なので、実運用はこの崖のはるか手前にある。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("備考: 長くても価格注記を押し出さない（字号のほうを落とす）")
class PdfServiceRemarksFitTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private ListAppender<ILoggingEvent> logs;
    private ch.qos.logback.classic.Logger pdfLogger;

    @BeforeEach
    void attach() {
        pdfLogger = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger(PdfService.class);
        logs = new ListAppender<>();
        logs.start();
        pdfLogger.addAppender(logs);
    }

    @AfterEach
    void detach() {
        pdfLogger.detachAppender(logs);
    }

    private List<String> overflowErrors() {
        return logs.list.stream().filter(e -> e.getLevel() == Level.ERROR)
                .map(ILoggingEvent::getFormattedMessage).filter(m -> m.contains("収まらず")).toList();
    }

    private static String stampPng() {
        byte[] png = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
    }

    /** 本番 company_settings の実値（2026-09-18 SSM 実測） */
    private static CompanySettings prodSettings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .stampImage(stampPng())
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").weightTicketTitle("計量票").build();
    }

    /** 明細を満杯（7 行）にした、いちばん紙が詰まる形。 */
    private static SlipPrintDTO fullSlip(String remarks) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder()
                    .lineNo(i).productName("雑線A（被覆銅線）")
                    .grossWeight(new BigDecimal("1380.0")).netWeight(new BigDecimal("1260.0"))
                    .unitPrice(new BigDecimal("430")).amount(new BigDecimal("541800")).build());
        }
        return SlipPrintDTO.builder().slipNo(100014).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 18, 16, 25))
                .customerName("小田切").plateNo("88").operatorName("四本松 誠")
                .totalNetWeight(new BigDecimal("8820.0"))
                .totalAmount(new BigDecimal("3792600")).taxAmount(new BigDecimal("344782"))
                .remarks(remarks).items(items).build();
    }

    private String paperText(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            return Normalizer.normalize(
                    PdfTextExtractor.getTextFromPage(doc.getPage(1)), Normalizer.Form.NFKC);
        }
    }

    /** 区画1（控）の備考本文の描画片。ラベル【備考】ではなく本文のほう。 */
    private PdfLayoutProbe.Piece remarkPiece(byte[] pdf, String needle) {
        return PdfLayoutProbe.read(pdf).stream()
                .filter(p -> p.text().contains(needle)).findFirst().orElse(null);
    }

    @Test
    @DisplayName("⭐ 明細7行＋備考100字でも、価格注記は紙に残り、備考も全文載る")
    void aLongRemarkShrinksItsOwnTypeInsteadOfPushingTheNoteOff() throws Exception {
        // 100 字。裁定前は 68 字で注記が落ちていた長さの 1.5 倍。
        String remark = "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                + "積込みは第2ゲートからお願いします。計量票の控えは事務所でお渡しします。"
                + "次回は午前中にお越しください。末尾確認用マーカー";
        assertThat(remark.length()).as("この試験が想定している備考の長さ").isBetween(95, 110);

        byte[] pdf = pdfService.buildPdf(fullSlip(remark), prodSettings());
        String text = paperText(pdf);

        assertThat(text).as("🔴 第2区画の価格注記が紙に残っていること —— これが本体")
                .contains("価格に疑問");
        assertThat(text).as("🔴 備考は 1 文字も削らない（末尾まで刷る）")
                .contains("末尾確認用マーカー");
        assertThat(overflowErrors()).as("紙から落ちた要素は無い").isEmpty();

        var piece = remarkPiece(pdf, "軽トラ2台分");
        assertThat(piece).as("備考本文の描画片").isNotNull();
        assertThat(piece.fontSize())
                .as("収めるために字号のほうが落ちていること（既定 7.5pt・下限 6.0pt）")
                .isLessThan(7.5f).isGreaterThanOrEqualTo(6.0f);
    }

    @Test
    @DisplayName("ふつうの短い備考は縮めない — 既定の 7.5pt のまま（本番の備考は 90 日で最長 17 字）")
    void aShortRemarkKeepsTheDefaultType() throws Exception {
        byte[] pdf = pdfService.buildPdf(fullSlip("軽トラ2台分"), prodSettings());

        assertThat(paperText(pdf)).as("価格注記").contains("価格に疑問");
        var piece = remarkPiece(pdf, "軽トラ2台分");
        assertThat(piece).isNotNull();
        assertThat(piece.fontSize())
                .as("短い備考まで小さくしてはいけない（縮小は必要なときだけ）")
                .isEqualTo(7.5f);
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("三聯とも同じ字号で刷る — 控えと本紙で備考の大きさが違う紙を出さない")
    void allThreeCopiesUseTheSameRemarkType() {
        String remark = "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                + "積込みは第2ゲートからお願いします。計量票の控えは事務所でお渡しします。";
        byte[] pdf = pdfService.buildPdf(fullSlip(remark), prodSettings());

        var sizes = PdfLayoutProbe.read(pdf).stream()
                .filter(p -> p.text().contains("軽トラ2台分"))
                .map(PdfLayoutProbe.Piece::fontSize).distinct().toList();
        assertThat(sizes).as("三聯に現れる備考の字号（1 種類であること）").hasSize(1);
    }
}
