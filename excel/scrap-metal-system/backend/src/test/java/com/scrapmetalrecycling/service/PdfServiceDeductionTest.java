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
 * 情報未提供の差し引きが<b>客に渡る紙</b>にどう出るか（扣税・裁定 60-3 / 64-0 / 60-2）。
 *
 * <p>見るのは 4 つ:</p>
 * <ol>
 *   <li>金額の行「うち調整 −¥N（消費税 M の P%）」が<b>伝票 2 区画に</b>出る</li>
 *   <li><b>計量票には出ない</b>（あれは重さの証憑。金の話は載せない）</li>
 *   <li>説明文は<b>紙面に余裕があるときだけ</b>（大王裁定 2026-09-17）。
 *       詰まった伝票では諦めるが、<b>金額の行と脚注は必ず残る</b></li>
 *   <li>{@code remarks} は 1 バイトも書き換えない（あれは操作員の欄）</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("紙: 情報未提供の差し引き（扣税）")
class PdfServiceDeductionTest {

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

    private static CompanySettings.CompanySettingsBuilder settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806").fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票");
    }

    /** 明細 ¥147,515 を 80% で引いて ¥144,880（後端の式が実際に出す組み合わせ）。 */
    private static SlipPrintDTO.SlipPrintDTOBuilder deducted(int rows, String remarks) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= rows; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder()
                    .lineNo(i).productName("雑品（家電混じり）")
                    .grossWeight(new BigDecimal("2950.3")).netWeight(new BigDecimal("2950.3"))
                    .unitPrice(new BigDecimal("50")).amount(new BigDecimal("147515")).build());
        }
        return SlipPrintDTO.builder()
                .slipNo(90026).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 17, 10, 30))
                .customerName("佐藤").plateNo("4321").operatorName("四本松 誠")
                .remarks(remarks)
                .items(items)
                .totalNetWeight(new BigDecimal("2950.3"))
                .totalAmountBeforeTax(new BigDecimal("131709"))
                .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("13171"))
                .totalAmount(new BigDecimal("144880"))
                .deductionAmount(new BigDecimal("2635"))
                .transitionalRate(80);
    }

    private String paperText(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            // Noto CJK の ToUnicode が康熙部首を返すことがあるので NFKC で揃える
            // （揃えないと「本人確認」が 0 件・「消費税の控除できない分」が 1 件、という
            //   同じ一文の中で矛盾する数え方になる。2026-09-17 に実際に踏んだ）
            return Normalizer.normalize(
                    PdfTextExtractor.getTextFromPage(doc.getPage(1)), Normalizer.Form.NFKC);
        }
    }

    private static int countOf(String haystack, String needle) {
        int n = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) n++;
        return n;
    }

    private List<String> overflowErrors() {
        return logs.list.stream()
                .filter(e -> e.getLevel() == Level.ERROR)
                .map(ILoggingEvent::getFormattedMessage)
                .filter(m -> m.contains("収まらず"))
                .toList();
    }

    @Test
    @DisplayName("引いた伝票は、金額の行に「うち調整」と割合が出る")
    void theAdjustmentLineIsPrinted() throws Exception {
        String text = paperText(pdfService.buildPdf(deducted(1, null).build(), settings().build()));

        assertThat(text).as("差し引きの行").contains("うち調整");
        assertThat(text).as("差し引いた額").contains("2,635");
        assertThat(text).as("🔴 何に対する調整かを言う（裁定 64-0）").contains("消費税 13,171 の 20%");
        assertThat(text).as("焼かれた合計＝実際に渡す額").contains("144,880");
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("🔴 計量票には出ない — 伝票 2 区画だけ")
    void theWeightTicketNeverCarriesMoney() throws Exception {
        String text = paperText(pdfService.buildPdf(deducted(1, null).build(), settings().build()));

        // 1 枚の紙に 3 区画（控え・本紙・計量票）。金の話が載るのは前 2 つだけ
        assertThat(countOf(text, "うち調整")).as("控え + 本紙 の 2 回だけ").isEqualTo(2);
        assertThat(countOf(text, "計量票")).as("母数: 計量票の区画は在る（検出器が空振りしていない）")
                .isGreaterThanOrEqualTo(1);
    }

    @Test
    @DisplayName("引いていない伝票には 1 文字も出ない（陰性対照）")
    void nothingIsPrintedWithoutADeduction() throws Exception {
        SlipPrintDTO plain = deducted(1, null)
                .deductionAmount(null).transitionalRate(null)
                .taxAmount(new BigDecimal("13410")).totalAmount(new BigDecimal("147515")).build();
        String text = paperText(pdfService.buildPdf(plain, settings().build()));

        assertThat(text).doesNotContain("うち調整");
        assertThat(text).doesNotContain("控除できない消費税分");
        assertThat(text).as("母数: 紙そのものは出ている").contains("147,515");
    }

    @Test
    @DisplayName("紙面に余裕があれば、備考に大白話の説明が出る（裁定 60-2 A 案）")
    void theExplanationIsPrintedWhenThereIsRoom() throws Exception {
        String text = paperText(pdfService.buildPdf(deducted(1, null).build(), settings().build()));
        assertThat(text).as("なぜ引いたか").contains("本人確認ができず");
        assertThat(text).as("🔴 引いたのは控除できない分であって、消費税の全部ではない")
                .contains("控除できない消費税分");
        assertThat(text).as("🔴 次にどうすれば引かれないか（客を連れ戻す一句）")
                .contains("次回ご提示で不要");
    }

    @Test
    @DisplayName("🔴 詰まった伝票では説明文を諦める — 金額の行と脚注は必ず残る")
    void theExplanationIsDroppedRatherThanTheFooterNote() throws Exception {
        // 最悪ケース: 明細 7 行 + 長い備考。
        // ⚠️ <b>2026-09-18 に備考をさらに伸ばした（66 → 110 字）。</b> 同日の裁定で
        //    備考は<b>字号のほうが縮む</b>ようになった（{@code remarksSize}・下限 6.0pt）ため、
        //    66 字では紙が詰まらず<b>説明文が落ちなくなった</b> —— この護りが何も見ていない状態。
        //    実測した窓は 100〜120 字（100 字未満なら説明文も載る／130 字を超えると
        //    今度は価格注記まで落ちて、この護りが見たい形ではなくなる）。
        //    備考欄は DB 上 255 字まで入るので、この長さ自体は実在し得る。
        SlipPrintDTO worst = deducted(7,
                "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                        + "なお前回お預かりのパレットは次回ご来店時にお返しします。"
                        + "積込みは第2ゲートから、計量票の控えは事務所でお受け取りください。")
                .totalAmountBeforeTax(new BigDecimal("922229"))
                .taxAmount(new BigDecimal("92223"))
                .totalAmount(new BigDecimal("1014452"))
                .deductionAmount(new BigDecimal("18153"))
                .build();
        String text = paperText(pdfService.buildPdf(worst, settings().registrationNumber("T1234567890123").build()));

        assertThat(text).as("🔴 金の話は必ず紙に残る").contains("うち調整");
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("諦めるのは説明文のほう").doesNotContain("次回ご提示で不要");
        assertThat(overflowErrors()).as("紙から落ちた要素は無い").isEmpty();
        assertThat(logs.list.stream().map(ILoggingEvent::getFormattedMessage)
                .anyMatch(m -> m.contains("差し引きの説明文を省いた")))
                .as("黙って省かない —— 理由を残す").isTrue();
    }

    /** 1×1 の透明 PNG。中身は問わない —— <b>朱印が設定されているか</b>だけが版面に効く */
    private static final String STAMP_PNG = "data:image/png;base64,"
            + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    @Test
    @DisplayName("🔴 朱印のぶん余白は減る —— 見ていないと、刷れないはずの説明文を刷ろうとする")
    void theStampShortfallIsSubtractedFromTheBudget() throws Exception {
        // 🔴 <b>本番には朱印がある</b>。朱印は絶対座標なので、宛名ブロックがそれを避けて下がり、
        //    そのぶん下の余白が減る。`estimateSlackPt` の 6 番目の引数がそれ。
        //    2026-09-18 に発見: こちらの判定だけ 5 引数の旧い方を呼んでいて<b>朱印を見ていなかった</b>
        //    —— 同じ判断が宛名の登録番号側にもあり、そちらだけ 6 引数へ更新されていた。
        //
        // ⚠️ <b>2026-09-18: 固定データを「会社名だけ」の設定へ差し替えた。</b> 同日に社名を
        //    14 → 17pt へ上げた便で、標題行の高さが朱印の下端（STAMP_SIZE + 間隔）に届き、
        //    本番同等の設定では<b>逃げが 5.6 → 0.1pt になった</b>（実測）。逃げが 0 では
        //    引いても引かなくても結果が同じ ＝ <b>この守衛は変異させても赤くならない飾り</b>に
        //    なる。逃げが実在する形（会社情報が 1 行しかなく上部が低い設定 ＝ 逃げ 16.9pt）で
        //    確かめる。守りたいのは「本番の字号」ではなく「逃げを引いているか」なので、
        //    入力のほうを逃げが起きる側へ寄せるのが正しい。
        CompanySettings.CompanySettingsBuilder lean = settings()
                .postalCode(null).address(null).phone(null).fax(null).businessHours(null);

        String withoutStamp = paperText(pdfService.buildPdf(
                deducted(1, null).build(), lean.build()));
        String withStamp = paperText(pdfService.buildPdf(
                deducted(1, null).build(), lean.stampImage(STAMP_PNG).build()));

        assertThat(withoutStamp).as("朱印が無ければ余白が足りるので刷る").contains("本人確認ができず");
        assertThat(withStamp)
                .as("🔴 朱印の逃げを引かないと、ここが刷られて紙から静かに落ちる")
                .doesNotContain("本人確認ができず");
        assertThat(overflowErrors()).as("どちらの場合も紙は壊れない（諦めるだけ）").isEmpty();
    }

    @Test
    @DisplayName("🔴 remarks は 1 バイトも書き換えない（操作員の欄）")
    void theOperatorsRemarksAreNeverMutated() throws Exception {
        String original = "軽トラ2台分";
        SlipPrintDTO data = deducted(1, original).build();
        pdfService.buildPdf(data, settings().build());

        assertThat(data.getRemarks())
                .as("紙へ足すのは描画時だけ。DTO（＝slips.remarks の写し）は不変")
                .isEqualTo(original);
    }

    @Test
    @DisplayName("🔴 長い顧客名でも脚注は紙に残る（版面の余白が足りていること）")
    void aLongCustomerNameNeverCostsTheFooterNote() throws Exception {
        // 2026-09-17 は全角 12 文字から宛名が標題の下へ落ち、脚注が 99mm の崖から落ちていた。
        // 翌日の別便が標題を上げて pulldown の代価を 11pt → 8pt にし、根元が直った。
        // ⚠️ <b>この用例が赤くなるかは、その時の紙の余白しだい</b>。
        //    2026-09-18 00:2x の便で {@code BASE_SLACK_PT} が 10.0 → 24.2 へ増えたので、
        //    いまは {@code CUST_MARGIN_TOP_LONG} を旧値(5f)へ戻しても赤くならない（実測）。
        //    紙が再び詰まったとき（余白を削る便が入ったとき）に鳴る<b>置き針</b>として残す ——
        //    実際 9/17 の版面では赤かった。
        //    ⚠️ 一時期ここに「縮めて持ち上げる」補正が入っていたが、紙が詰まっているときに
        //    それが救ってしまい、<b>この置き針が鳴らなくなる</b>ので撤去した（2026-09-18）。
        SlipPrintDTO data = deducted(1, null)
                .deductionAmount(null).transitionalRate(null)
                .taxAmount(new BigDecimal("13410")).totalAmount(new BigDecimal("147515"))
                .customerName("（株）ＣＸＺリューションズ").build();

        String text = paperText(pdfService.buildPdf(
                data, settings().registrationNumber("T1234567890123").build()));

        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("🔴 価格に疑問がある場合の案内").contains("価格に疑問");
        assertThat(text).as("名前そのものは落とさない・切らない").contains("リューションズ");
        assertThat(overflowErrors()).isEmpty();
    }
}
