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
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * フッター注記（印紙代のご負担／価格に疑問がある場合）が<b>紙から静かに消えない</b>こと。
 *
 * <p><b>なぜ要るか</b>（2026-08-16 実測）: 伝票の1セクションは 99mm 固定の
 * {@link com.itextpdf.layout.Canvas} に7つのブロックを上から流し込んで作る。注記は
 * <b>最後の add</b>。会社情報ブロックが1行増えると（インボイス登録番号を設定画面で
 * 入れると起きる）下の余白が <b>9.88pt</b> 減り、注記に要る約 10.6pt を割って
 * iText が注記を捨てる。紙の上では「無かったこと」になる。</p>
 *
 * <p><b>しかも無言だった</b>: iText の {@code CanvasRenderer} は溢れた要素を黙って捨て、
 * 「Canvas is already full」の警告は <b>その後に add された要素</b> に対してしか出さない
 * （{@code addChild} が {@code Property.FULL} を見て警告する実装）。注記は最後の add なので
 * 後続が存在せず、<b>警告は原理的に出ない</b>。だから「消えたことに誰も気づけない」。</p>
 *
 * <p>本番の {@code company_settings} は 2026-08-16 時点で登録番号が空だったので、
 * 実際に消えた紙は出ていない。ただし設定画面で入れた瞬間に消える状態だった。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("フッター注記: 99mmの崖から落ちない")
class PdfServiceFooterNoteSurvivalTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private ListAppender<ILoggingEvent> logs;
    private ch.qos.logback.classic.Logger pdfLogger;

    @BeforeEach
    void attachLogAppender() {
        pdfLogger = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger(PdfService.class);
        logs = new ListAppender<>();
        logs.start();
        pdfLogger.addAppender(logs);
    }

    @AfterEach
    void detachLogAppender() {
        pdfLogger.detachAppender(logs);
    }

    // ── 本番実測値（2026-08-16, SSM 経由で company_settings を読んだもの） ──
    private static final String NOTE1 = "※5万円超は、印紙代:200円はお客様のご負担となります。";
    private static final String NOTE2 = "＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。"
            + "お客様にご満足いただけるよう最大限努めさせていただきます。";

    private static CompanySettings.CompanySettingsBuilder prodSettings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)")
                .postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282")
                .phone("046-401-1806")
                .fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .footerNote1(NOTE1)
                .footerNote2(NOTE2)
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票");
    }

    /** 品目1行・¥770,940（印紙代の注記が出る金額）。 */
    private static SlipPrintDTO slip(int rows, String productName, String remarks) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= rows; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder()
                    .lineNo(i).productName(productName)
                    .grossWeight(new BigDecimal("247.0"))
                    .netWeight(new BigDecimal("247.0"))
                    .unitPrice(new BigDecimal("3120"))
                    .amount(new BigDecimal("770940")).build());
        }
        return SlipPrintDTO.builder()
                .slipNo(50765)
                .transactionDate(LocalDateTime.of(2026, 8, 16, 10, 30))
                .customerName("柳沢").plateNo("8801").operatorName("四本松 誠")
                .slipType("PURCHASE").remarks(remarks)
                .totalNetWeight(new BigDecimal("247.0"))
                .totalAmount(new BigDecimal("770940"))
                .taxAmount(new BigDecimal("70085"))
                .items(items).build();
    }

    private static SlipPrintDTO lightSlip() {
        return slip(1, "鉄くず", null);
    }

    /** 実務の最悪ケース: 明細7行（品名は長め）＋備考が2行に折り返す長さ。 */
    private static SlipPrintDTO worstCaseSlip() {
        return slip(7, "被覆銅線（太物・アルミ混じり）特級",
                "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。");
    }

    private String paperText(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            // Noto CJK の ToUnicode が康熙部首を返すことがあるので NFKC で揃える
            return Normalizer.normalize(
                    PdfTextExtractor.getTextFromPage(doc.getPage(1)), Normalizer.Form.NFKC);
        }
    }

    private List<String> overflowErrors() {
        return logs.list.stream()
                .filter(e -> e.getLevel() == Level.ERROR)
                .map(ILoggingEvent::getFormattedMessage)
                .filter(m -> m.contains("収まらず"))
                .toList();
    }

    @Test
    @DisplayName("登録番号を入れても両方の注記が紙に残る — この不具合の本体")
    void notesSurviveWithRegistrationNumber() throws Exception {
        byte[] pdf = pdfService.buildPdf(lightSlip(),
                prodSettings().registrationNumber("T1234567890123").build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問がある場合の注記（セクション2・本票）").contains("価格に疑問");
        // 注記のために登録番号を落としたのでは本末転倒（インボイスの記載要件）
        assertThat(text).as("インボイス登録番号").contains("T1234567890123");
        assertThat(overflowErrors()).as("溢れの検出ログ").isEmpty();
    }

    @Test
    @DisplayName("登録番号なし（2026-08-16 の本番設定そのまま）でも両方残る — 回帰防止")
    void notesSurviveWithoutRegistrationNumber() throws Exception {
        byte[] pdf = pdfService.buildPdf(lightSlip(), prodSettings().build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).contains("価格に疑問");
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("明細7行＋長い備考＋登録番号 — 実務の最悪ケースでも残る")
    void notesSurviveInWorstCase() throws Exception {
        byte[] pdf = pdfService.buildPdf(worstCaseSlip(),
                prodSettings().registrationNumber("T1234567890123").build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格説明の注記").contains("価格に疑問");
        assertThat(overflowErrors()).isEmpty();
    }

    /**
     * 本番の company_settings には印章画像が入っている（2026-08-16 実測 88,514 byte）。
     * 印章は右上に 58pt 角で、左端は 517.4pt。会社情報は左寄せなので、
     * 1行に詰め込みすぎると<b>登録番号の末尾が朱の印影に重なる</b>（実測 524.9pt まで伸びた）。
     * 印影は白地に 80% で焼いてあり文字が消えるわけではないが、
     * インボイスの登録番号を印影の上に刷るのは読み違いのもとなので手前で折る。
     */
    private static String syntheticStampPng() throws Exception {
        java.awt.image.BufferedImage img =
                new java.awt.image.BufferedImage(200, 200, java.awt.image.BufferedImage.TYPE_INT_ARGB);
        java.awt.Graphics2D g = img.createGraphics();
        g.setColor(new java.awt.Color(200, 30, 30));
        g.fillOval(0, 0, 199, 199);
        g.dispose();
        var out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(img, "png", out);
        return java.util.Base64.getEncoder().encodeToString(out.toByteArray());
    }

    /** 会社情報ブロック（標題行の右カラム）の文字の右端。 */
    private float rightmostCompanyInfoX(byte[] pdf) throws Exception {
        float[] max = {0f};
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            new com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor(
                    new com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener() {
                        @Override public void eventOccurred(
                                com.itextpdf.kernel.pdf.canvas.parser.data.IEventData d,
                                com.itextpdf.kernel.pdf.canvas.parser.EventType t) {
                            if (!(d instanceof com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo tri)) return;
                            if (tri.getText().isBlank()) return;
                            var r = tri.getDescentLine().getBoundingRectangle();
                            // 会社情報カラム(左端 372.4pt)かつ最上部セクションの上寄り
                            if (r.getX() >= 370 && r.getY() > 750) {
                                max[0] = Math.max(max[0], r.getX() + r.getWidth());
                            }
                        }
                        @Override public java.util.Set<com.itextpdf.kernel.pdf.canvas.parser.EventType> getSupportedEvents() {
                            return java.util.Set.of(com.itextpdf.kernel.pdf.canvas.parser.EventType.RENDER_TEXT);
                        }
                    }).processPageContent(doc.getPage(1));
        }
        return max[0];
    }

    @Test
    @DisplayName("印章があるとき、登録番号は印影の手前で折り返す")
    void registrationNumberStaysClearOfTheStamp() throws Exception {
        byte[] pdf = pdfService.buildPdf(lightSlip(), prodSettings()
                .registrationNumber("T1234567890123")
                .stampImage(syntheticStampPng())
                .build());

        String text = paperText(pdf);
        assertThat(text).as("登録番号は載る").contains("T1234567890123");
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格説明の注記は生きている").contains("価格に疑問");
        assertThat(rightmostCompanyInfoX(pdf))
                .as("会社情報の文字が印章(左端 517.4pt)に潜らない")
                .isLessThanOrEqualTo(517.4f);
        assertThat(overflowErrors()).isEmpty();
    }

    /** 顧客の登録番号つきの伝票（宛名が「名前（T…） 様」になる）。 */
    private static SlipPrintDTO slipWithCustomerRegistration(String customerName) {
        SlipPrintDTO base = slip(1, "鉄くず", null);
        base.setCustomerName(customerName);
        base.setCustomerInvoiceRegistration("T2222222222222");
        return base;
    }

    /**
     * <b>本番の設定そのまま</b>（印章あり・会社の登録番号は空）で、顧客の登録番号を刷る。
     *
     * <p>⚠️ この組み合わせが今まで1本も無かった: 上の
     * {@link #registrationNumberStaysClearOfTheStamp} は印章を置くが顧客名が2文字で
     * pulldown 帯に入らず、他の注記テストは印章を置かない。つまり
     * <b>「印章あり × pulldown 帯の顧客名」という本番で最も多い形</b>が素通りしていた。</p>
     *
     * <p>なぜ効くか: 会社情報ブロックの折返し幅は、印章があると
     * {@code COMPANY_COL_R−COMPANY_COL_X}=208.71pt から
     * {@code STAMP_X−COMPANY_COL_X}=145.04pt へ縮む。本番の
     * {@code TEL/FAX:046-401-1806　8:00-19:00 年中無休(年始年末除外)} は 175.93pt あるので、
     * 印章があるだけで<b>1行増える</b>（4行→5行）。1行 = 9.88pt は pulldown の 11pt を
     * 賄えるかどうかを直接ひっくり返す。</p>
     *
     * <p>本番実測（2026-09-03、SSM 経由）: {@code stamp_image} 88,514 byte・
     * {@code registration_number} は空。つまりこれが今の本番の姿。</p>
     */
    @Test
    @DisplayName("印章あり・会社登録番号なし（＝今の本番）で顧客の登録番号を刷っても注記が残る")
    void notesSurviveWithStampAndCustomerRegistration() throws Exception {
        byte[] pdf = pdfService.buildPdf(
                slipWithCustomerRegistration("（株）村井紙業"),
                prodSettings().stampImage(syntheticStampPng()).build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問の注記（セクション2・本票）").contains("価格に疑問");
        assertThat(overflowErrors()).as("溢れの検出ログ").isEmpty();
    }

    /**
     * 同じ紙で、会社の登録番号も入れた場合（大王が設定画面で入れた翌日の姿）。
     * 注記が最優先という裁定は変わらないので、ここでも注記は必ず残る。
     */
    @Test
    @DisplayName("印章あり・会社登録番号ありでも注記が残る")
    void notesSurviveWithStampAndBothRegistrations() throws Exception {
        byte[] pdf = pdfService.buildPdf(
                slipWithCustomerRegistration("（株）村井紙業"),
                prodSettings().stampImage(syntheticStampPng())
                        .registrationNumber("T1021001076992").build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問の注記").contains("価格に疑問");
        assertThat(overflowErrors()).as("溢れの検出ログ").isEmpty();
    }

    /**
     * <b>大王が設定画面で自社の登録番号を入れた翌日の、最も重い伝票。</b>
     *
     * <p>2026-09-03 に大王が「自社の登録番号を入れる」と裁定したので、その状態を先に測る。
     * 本番は印章あり（{@code stamp_image} 88,514 byte・SSM 実測）なので、
     * 会社情報は「印章で1行 ＋ 登録番号で1行」増える。そこへ明細7行＋2行に折り返す備考、
     * つまり実務の最悪ケースを重ねる。</p>
     *
     * <p>⚠️ この便より前から在る組合せ（顧客の登録番号は無関係）なので、
     * <b>今日の本番でも同じことが起きる</b>。だから顧客側の話とは別に測っておく。</p>
     */
    @Test
    @DisplayName("印章あり・自社の登録番号あり・明細7行＋長い備考 — 注記は残るか")
    void notesSurviveWithStampAndCompanyRegistrationOnWorstCaseSlip() throws Exception {
        byte[] pdf = pdfService.buildPdf(worstCaseSlip(), prodSettings()
                .stampImage(syntheticStampPng())
                .registrationNumber("T1021001076992")
                .build());

        String text = paperText(pdf);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問の注記（セクション2・本票）").contains("価格に疑問");
        assertThat(text).as("自社の登録番号").contains("T1021001076992");
        assertThat(overflowErrors()).as("溢れの検出ログ").isEmpty();
    }

    @Test
    @DisplayName("それでも溢れたら ERROR で鳴く — 黙って落とさない")
    void overflowIsReported() throws Exception {
        // 会社情報が5行以上に膨らむ設定（住所が長くて折り返す）。
        // 数字を足し引きして直す類の話ではなく、「気づけるか」を見るための極端な入力。
        // ⚠️ 2026-09-17: 会社情報に自動縮小（companyInfoSize）が入り、行送りも詰めたため、
        //    それまでのこの住所は<b>収まるようになった</b>＝この守衛が空転していた。
        //    見ているのは「溢れたときに気づけるか」であって「この住所が溢れること」ではないので、
        //    <b>どう縮めても入らない長さ</b>へ伸ばして報知能力のほうを確かめ続ける。
        CompanySettings bloated = prodSettings()
                .address("神奈川県厚木市戸田1282番地 第2ビル 3階 スクラップ事業部 計量課 受付窓口"
                        + " 大型車用計量機は北側入口 小型車用は南側入口をご利用ください"
                        + " 年末年始とお盆の営業時間は掲示板とホームページでお知らせします")
                .registrationNumber("T1234567890123")
                .build();

        // ⚠️ 2026-09-17（2 度目の強化）: 明細の行送りを既定 1.448em から 1.3 へ固定して
        //    7 行で 9.8pt 返したため、前回伸ばした住所でも収まるようになった＝また空転していた。
        //    見ているのは「溢れたときに気づけるか」なので、備考も足して確実に溢れさせる。
        SlipPrintDTO overflowing = worstCaseSlip();
        overflowing.setRemarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                + "積込みは第2ゲートからお願いします。計量票の控えは事務所でお渡しします。"
                + "次回のお持ち込み予定が決まりましたら前日までにご一報ください。");

        pdfService.buildPdf(overflowing, bloated);

        assertThat(overflowErrors())
                .as("99mmに収まらなかったことを ERROR で残す")
                .isNotEmpty();
        assertThat(overflowErrors().get(0))
                .as("どの伝票か分かること")
                .contains("50765");
    }

    // ---- 裁定〔仮番・印紙注記〕（大王 2026-12-20「客人那一联要有，只在满5万的单上印」） ----

    private static SlipPrintDTO withStampNotice(SlipPrintDTO d) {
        d.setStampNoticeOnCustomerCopy(Boolean.TRUE);
        return d;
    }

    private static int count(String text, String needle) {
        int n = 0;
        for (int i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) n++;
        return n;
    }

    @Test
    @DisplayName("印紙の注記: 旗が立った伝票は本票にだけ 1 回刷り、価格の注記と入れ替わる")
    void stampNoticeOnCustomerCopyOnly() throws Exception {
        byte[] pdf = pdfService.buildPdf(withStampNotice(lightSlip()), prodSettings().build());
        String text = paperText(pdf);
        assertThat(count(text, "印紙代")).as("本票だけ（控え・計量票には刷らない）").isEqualTo(1);
        assertThat(text).as("満5万は価格の注記と入れ替え（大王 2026-12-20）").doesNotContain("価格に疑問");
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("印紙の注記: 最悪ケース（明細7行＋長い備考＋登録番号）でも崖から落ちない")
    void stampNoticeSurvivesWorstCase() throws Exception {
        byte[] pdf = pdfService.buildPdf(withStampNotice(worstCaseSlip()),
                prodSettings().registrationNumber("T1234567890123").build());
        String text = paperText(pdf);
        assertThat(text).contains("印紙代");
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("印紙の注記: 旗の無い伝票（5万未満・現金でない・古い控え）は今までどおり刷らない")
    void noStampNoticeWithoutFlag() throws Exception {
        String text = paperText(pdfService.buildPdf(lightSlip(), prodSettings().build()));
        assertThat(text).doesNotContain("印紙代").contains("価格に疑問");
    }
}
