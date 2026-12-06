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
import org.slf4j.LoggerFactory;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 仕入伝票の宛名に顧客のインボイス登録番号を刷る（T2, 2026-09-03 大王裁定
 * 「仕入伝票の宛名は『顧客名（T1234567890123） 様』の形で、番号を同じ行に括弧で刷る。
 * 販売伝票には刷らない」）。
 *
 * <p>版面の実座標は {@link PdfLayoutProbe} で読む（{@link PdfSlipLayoutGuardTest} と同じ手法）。
 * フッター注記の生存確認は {@link PdfServiceFooterNoteSurvivalTest} の最悪ケース構成を借りる。
 * この2本は既存の守衛であり、ここでは「登録番号が増えたとき」に絞って追加で固定する。</p>
 */
@DisplayName("仕入伝票の宛名: 顧客の登録番号")
class PdfServiceCustomerRegistrationTest {

    private final PdfService pdf = new PdfService(null, null);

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

    private static final float MM = 2.8346f;
    private static final float STAMP_X = 210 * MM - 5f * MM - 58f - 2 * MM;

    /** 本番の実顧客で最長級（PdfSlipLayoutGuardTest.LONGEST と同じ値。旧番号のかたまりを含む） */
    private static final String LONGEST = "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）";

    private static CompanySettings.CompanySettingsBuilder settingsBuilder() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票");
    }

    /** 会社自身の登録番号は持たない既定設定 — 顧客番号の断言と紛れないため。 */
    private static CompanySettings settings() {
        return settingsBuilder().build();
    }

    private static SlipPrintDTO slip(String customerName, String customerInvoiceRegistration, String slipType) {
        return SlipPrintDTO.builder().slipNo(90050).slipType(slipType)
                .transactionDate(LocalDateTime.of(2026, 9, 3, 10, 30))
                .customerName(customerName).customerInvoiceRegistration(customerInvoiceRegistration)
                .plateNo("88").operatorName("四本松 誠")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1)
                        .productName("アルミホイール")
                        .grossWeight(new BigDecimal("777")).netWeight(new BigDecimal("777"))
                        .unitPrice(new BigDecimal("400")).amount(new BigDecimal("310800")).build()))
                .totalNetWeight(new BigDecimal("777"))
                .totalAmountBeforeTax(new BigDecimal("282546"))
                .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("28254"))
                .totalAmount(new BigDecimal("310800")).build();
    }

    private List<PdfLayoutProbe.Piece> topSection(SlipPrintDTO data, CompanySettings cs) {
        return PdfLayoutProbe.inSection(PdfLayoutProbe.read(pdf.buildPdf(data, cs)), 2);
    }

    // ------------------------------------------------------------------
    // 8) 番号と「様」が同じ行・同じベースラインに乗り、番号が左にある
    // ------------------------------------------------------------------

    @Test
    @DisplayName("仕入: 登録番号と「様」が同じベースラインに乗り、番号が様の左にある")
    void registrationSharesBaselineWithHonorificAndSitsToItsLeft() {
        var pieces = topSection(slip("山口", "T1234567890123", "PURCHASE"), settings());
        var reg = PdfLayoutProbe.find(pieces, "1234567890123");
        var sama = PdfLayoutProbe.find(pieces, "様");
        assertThat(reg).as("登録番号の描画片が見つかること").isNotNull();
        assertThat(sama).as("「様」の描画片が見つかること").isNotNull();
        assertThat(Math.abs(reg.baselineY() - sama.baselineY()))
                .as("番号と「様」のベースラインの差(pt)")
                .isLessThan(1f);
        assertThat(reg.right())
                .as("番号の右端が「様」の左端より手前（番号が様の左にある）")
                .isLessThanOrEqualTo(sama.left() + 0.01f);
    }

    // ------------------------------------------------------------------
    // 9) 販売には絶対に出さない
    // ------------------------------------------------------------------

    @Test
    @DisplayName("販売: 顧客の登録番号はPDFのどこにも出ない（会社自身の番号と紛れないよう別値で確認）")
    void saleNeverPrintsCustomerRegistration() {
        // settings() は会社自身の registrationNumber を持たない。顧客番号もそれと明確に
        // 違う値にして、混同の余地を無くす。
        byte[] rendered = pdf.buildPdf(slip("山口", "T9998887776665", "SALE"), settings());
        var pieces = PdfLayoutProbe.read(rendered);
        assertThat(pieces.stream().anyMatch(p -> p.text().contains("9998887776665")))
                .as("顧客の登録番号が販売の紙のどこにも出ないこと")
                .isFalse();
    }

    // ------------------------------------------------------------------
    // 10) ⭐ 最長の実顧客名＋番号でも朱印の下へ潜らない
    // ------------------------------------------------------------------

    @Test
    @DisplayName("⭐ 最長の実顧客名＋登録番号でも、宛名の右端は朱印(STAMP_X)を越えない")
    void longestNamePlusRegistrationStaysClearOfTheStamp() {
        var pieces = topSection(slip(LONGEST, "T1234567890123", "PURCHASE"), settings());
        float rightmost = (float) pieces.stream()
                .filter(x -> x.left() < STAMP_X && x.baselineY() > 841.89f - 100f)
                .filter(x -> x.text().contains("Ｃ") || x.text().contains("様")
                        || x.text().contains("株") || x.text().contains("1234567890123"))
                .mapToDouble(PdfLayoutProbe.Piece::right).max().orElse(0);
        assertThat(rightmost).as("宛名(名前＋番号＋様)の右端").isGreaterThan(0f).isLessThan(STAMP_X);
    }

    // ------------------------------------------------------------------
    // 11) ⭐ 最悪ケースでも脚注は落ちない（本タスクの要）
    // ------------------------------------------------------------------

    /**
     * 実務の最悪ケース: 明細7行（品名は長め）＋備考が2行に折り返す長さ。
     * {@code PdfServiceFooterNoteSurvivalTest.worstCaseSlip()} と同じ構成（顧客名「柳沢」）に、
     * 顧客の登録番号を足したもの。
     */
    private static SlipPrintDTO worstCaseSlip(String customerInvoiceRegistration) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder()
                    .lineNo(i).productName("被覆銅線（太物・アルミ混じり）特級")
                    .grossWeight(new BigDecimal("247.0"))
                    .netWeight(new BigDecimal("247.0"))
                    .unitPrice(new BigDecimal("3120"))
                    .amount(new BigDecimal("770940")).build());
        }
        return SlipPrintDTO.builder()
                .slipNo(50765).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 8, 16, 10, 30))
                .customerName("柳沢").customerInvoiceRegistration(customerInvoiceRegistration)
                .plateNo("8801").operatorName("四本松 誠")
                .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。")
                .totalNetWeight(new BigDecimal("247.0"))
                .totalAmount(new BigDecimal("770940"))
                .taxAmount(new BigDecimal("70085"))
                .items(items).build();
    }

    private List<String> overflowErrors() {
        return logs.list.stream()
                .filter(e -> e.getLevel() == Level.ERROR)
                .map(ILoggingEvent::getFormattedMessage)
                .filter(m -> m.contains("収まらず"))
                .toList();
    }

    private String paperText(byte[] pdfBytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdfBytes)))) {
            return Normalizer.normalize(
                    PdfTextExtractor.getTextFromPage(doc.getPage(1)), Normalizer.Form.NFKC);
        }
    }

    @Test
    @DisplayName("⭐ 明細7行＋長い備考＋会社と顧客の両方に登録番号 — 最悪ケースでも脚注は残る")
    void footerNotesSurviveWorstCaseWithBothRegistrationNumbers() throws Exception {
        // 会社と顧客、それぞれ別の番号にして紙の上でどちらの番号か混同しないようにする。
        CompanySettings cs = settingsBuilder().registrationNumber("T1111111111111").build();
        byte[] rendered = pdf.buildPdf(worstCaseSlip("T2222222222222"), cs);

        String text = paperText(rendered);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問がある場合の注記（セクション2・本票）").contains("価格に疑問");
        assertThat(text).as("顧客の登録番号は載る").contains("2222222222222");
        assertThat(overflowErrors()).as("99mmに収まらなかったという ERROR が出ていないこと").isEmpty();
    }

    // ------------------------------------------------------------------
    // Fix round 1（2026-09-03 大王裁定「紙が詰まった伝票だけ番号を省く」）:
    // 「柳沢」（2文字）は番号を足しても pullUp のまま変わらず、標題の下へ落ちる
    // リスクを一度も踏んでいなかった（この事実は初回実装のレビューで判明・記録済み）。
    // 「（株）村井紙業」（T1のstripLegacyChunkテストにも使われている、実在しそうな
    // 長さの社名）は番号を足すと pullUp→pulldown へ転じ、最悪ケースと組み合わせると
    // 実際に脚注が紙から落ちることを実測で確認した。大王の裁定は
    // 「その場合は番号だけを諦める・名前は16ptのまま・脚注は絶対に落とさない」。
    // ------------------------------------------------------------------

    private static SlipPrintDTO worstCaseSlipWithCustomer(String customerName, String customerInvoiceRegistration) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder()
                    .lineNo(i).productName("被覆銅線（太物・アルミ混じり）特級")
                    .grossWeight(new BigDecimal("247.0"))
                    .netWeight(new BigDecimal("247.0"))
                    .unitPrice(new BigDecimal("3120"))
                    .amount(new BigDecimal("770940")).build());
        }
        return SlipPrintDTO.builder()
                .slipNo(50765).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 8, 16, 10, 30))
                .customerName(customerName).customerInvoiceRegistration(customerInvoiceRegistration)
                .plateNo("8801").operatorName("四本松 誠")
                .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。")
                .totalNetWeight(new BigDecimal("247.0"))
                .totalAmount(new BigDecimal("770940"))
                .taxAmount(new BigDecimal("70085"))
                .items(items).build();
    }

    /**
     * 「紙面に余裕が無いので番号を省いた」記録。
     *
     * <p>⚠️ 水準は <b>INFO</b>（2026-09-03 に ERROR から下げた）。これは大王の裁定
     * どおりに働いた結果であって異常ではない。ERROR のままだと3区画ぶん × 該当伝票ごとに
     * 出て、本物の異常（{@code warnIfOverflowed} の「収まらず」＝脚注が落ちた）が
     * その中に埋もれる。<b>下の {@code 登録番号を収められなかった} は別物で、
     * あちらは ERROR のまま</b> —— 最小字でも名前と番号が横に並ばない状態は異常。</p>
     */
    private List<String> paperFullNotices() {
        return logs.list.stream()
                .filter(e -> e.getLevel() == Level.INFO)
                .map(ILoggingEvent::getFormattedMessage)
                .filter(m -> m.contains("紙面には") && m.contains("余裕が無い"))
                .toList();
    }

    @Test
    @DisplayName("⭐ 〔裁定 74 より前に刷った控え〕標題の下へ落ちる長さの社名＋最悪ケース＋会社と顧客の両方に登録番号"
            + " — 脚注は残り、番号だけを諦め、名前は16ptのまま（印刷済みの紙は変えない）")
    void mediumNamePlusWorstCasePlusBothRegistrationsDropsOnlyTheNumber() throws Exception {
        // ⚠️ <b>朱印を付ける</b>。本番の company_settings には朱印があり、朱印があると宛名は
        //    それを避けて下がる（{@code stampShortfallPt}）ぶん、標題の下へ落とす余地が狭い。
        //    朱印なしの設定では余裕が出て番号が載ってしまい、この守衛は空転する（2026-09-18 実測）。
        CompanySettings cs = settingsBuilder().registrationNumber("T1111111111111")
                .stampImage("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAf"
                        + "FcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
                .build();
        SlipPrintDTO data = worstCaseSlipWithCustomer("（株）村井紙業", "T2222222222222");
        // ⚠️ <b>2026-09-18: 備考を伸ばすのをやめた（固定データの 71 字 → helper 既定の 36 字）。</b>
        //    同日に「備考は字を小さくしてでも全文刷る」裁定（{@code remarksSize}）が入ったので、
        //    <b>備考を伸ばしても紙は詰まらなくなった</b> —— 備考の字が縮むだけで、
        //    諦める枝は通らない。いまこの枝を通すのは<b>明細 7 行そのもの</b>
        //    （実測: 区2 の余白は明細 1 行の 8.4pt から 7 行で 5.6pt まで落ち、
        //    宛名を標題の下へ落とす余裕が無くなる）。備考は素の長さのままでよい。
        //    ⚠️ 逆に備考を伸ばすとこの守衛は空転する（番号が載ってしまう）。

        byte[] rendered = pdf.buildPdf(data, cs);
        String text = paperText(rendered);

        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問がある場合の注記（セクション2・本票）").contains("価格に疑問");
        assertThat(overflowErrors()).as("99mmに収まらなかったという ERROR は出ない"
                + "（番号を諦めた結果、そもそも溢れなくなるので）").isEmpty();

        assertThat(text).as("収まらなかった顧客の登録番号はどこにも出ない").doesNotContain("2222222222222");
        assertThat(paperFullNotices())
                .as("番号を省いた理由（紙面に余裕が無い）を INFO ログに残すこと")
                .isNotEmpty();
        assertThat(overflowErrors())
                .as("裁定どおりに働いただけなので ERROR は1本も出さない")
                .isEmpty();

        var pieces = PdfLayoutProbe.inSection(PdfLayoutProbe.read(rendered), 2);
        var name = PdfLayoutProbe.find(pieces, "村井");
        assertThat(name).as("顧客名の描画片").isNotNull();
        assertThat(name.fontSize()).as("顧客名は16ptのまま（縮めない —— 大王裁定）")
                .isEqualTo(16f);
    }

    @Test
    @DisplayName("同じ長さの社名でも、紙に余裕がある軽い伝票では番号がちゃんと載る"
            + "（常に諦めるわけではないことの確認）")
    void mediumNamePlusLightSlipStillPrintsTheNumber() throws Exception {
        // 会社設定に登録番号は無い(settings())。備考も無い軽い伝票。
        SlipPrintDTO data = slip("（株）村井紙業", "T2222222222222", "PURCHASE");

        byte[] rendered = pdf.buildPdf(data, settings());
        String text = paperText(rendered);

        assertThat(text).as("顧客の登録番号が載ること").contains("2222222222222");
        // ⚠️ Fix round 2 レビュー指摘: 「番号を刷る」枝を通る唯一のテストなのに、
        // 賭けの結果（脚注が本当に残ったか）を一度も見ていなかった。番号を残す判断をした
        // テストは必ず紙が壊れていないことも証明する ―― それがこの機能の契約そのもの。
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問がある場合の注記も残っていること").contains("価格に疑問");
        assertThat(overflowErrors())
                .as("99mmに収まらなかったという ERROR も出ていないこと")
                .isEmpty();
        assertThat(paperFullNotices())
                .as("紙に余裕があるので「紙面に余裕が無い」の記録は出ないこと")
                .isEmpty();

        var pieces = PdfLayoutProbe.inSection(PdfLayoutProbe.read(rendered), 2);
        var name = PdfLayoutProbe.find(pieces, "村井");
        assertThat(name).as("顧客名の描画片").isNotNull();
        assertThat(name.fontSize()).as("顧客名は16ptのまま").isEqualTo(16f);
    }

    @Test
    @DisplayName("⭐ 境界: 備考45〜46文字帯 — 理想詰め込みでは2行(無料)に見えるが実際は3行"
            + "になり、番号を残す判断が誤ればここで脚注が落ちる")
    void remarksAtTheFortyFiveToFortySixCharacterBandDoesNotSacrificeTheFooterNotes()
            throws Exception {
        // ⚠️ Fix round 2 レビュー指摘の再現条件そのもの: avail≈175.7pt・FS_REMARK=7.5pt では
        // ceil(全体幅÷利用可能幅)による理想詰め込みの見積りが2行(無料域)と出るのに、
        // iTextの貪欲法+禁則処理により実際には3行になる帯。会社に登録番号が無いので、
        // 備考さえ短ければこの伝票は「番号を残せる(keep)」側に倒れるはずの構成。
        // String.substring で文字数を厳密に46に固定する(手打ちの文字数ゆれを避ける)。
        String longBase = "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                + "誠にありがとうございました。今後ともよろしくお願いいたします。";
        String remarks46 = longBase.substring(0, 46);
        assertThat(remarks46).hasSize(46);

        SlipPrintDTO data = slip("（株）村井紙業", "T2222222222222", "PURCHASE");
        data.setRemarks(remarks46);

        byte[] rendered = pdf.buildPdf(data, settings()); // 会社の登録番号は無し

        String text = paperText(rendered);
        assertThat(text).as("🔴 印紙代の注記は刷らない（2026-09-18 大王裁定）。ここが赤いなら注記が復活している — 直すのは実装であって断言ではない").doesNotContain("印紙代");
        assertThat(text).as("価格に疑問がある場合の注記（セクション2・本票）").contains("価格に疑問");
        assertThat(overflowErrors())
                .as("99mmに収まらなかったという ERROR が出ていないこと（脚注を落としていない証拠）")
                .isEmpty();
    }

    // ------------------------------------------------------------------
    // 12) 極端に長い名前は番号を諦める
    // ------------------------------------------------------------------

    @Test
    @DisplayName("〔裁定 74 より前に刷った控え〕収まりきらない極端な名前では番号を省き、ERRORを残し、名前は刷る")
    void extremeNameDropsRegistrationAndLogsError() {
        // ⚠️ 「金・入・車・力・日」等は Noto CJK の ToUnicode が康熙部首の碼位で返し、
        //    NFKC 正規化でも戻らないことがある（PdfLayoutProbe のクラス Javadoc 参照）。
        //    "長" も同じ癖を持つと実測で判明したため、この文字列には使わない。
        String hugeName = "極端すぎるテスト専用の氏名文字列であり実在の顧客とは無関係です".repeat(3);
        byte[] rendered = pdf.buildPdf(slip(hugeName, "T1234567890123", "PURCHASE"), settings());
        var pieces = PdfLayoutProbe.read(rendered);

        assertThat(pieces.stream().anyMatch(p -> p.text().contains("1234567890123")))
                .as("収まらなかった登録番号が省かれ、紙のどこにも出ないこと")
                .isFalse();
        assertThat(pieces.stream().anyMatch(p -> p.text().contains("極端すぎるテスト")))
                .as("名前そのものは（番号を省いてでも）刷られること")
                .isTrue();
        assertThat(logs.list.stream()
                .anyMatch(e -> e.getLevel() == Level.ERROR
                        && e.getFormattedMessage().contains("登録番号を収められなかった")))
                .as("番号を省いたことを ERROR ログで残すこと")
                .isTrue();
    }

    // ------------------------------------------------------------------
    // 13) 裁定 74（大王 11-05 問答卡）: 番号も刷る・先に客名を 9pt まで縮める・印刷済みの伝票は変えない
    //     上の 2 本（旗なし）が「印刷済みは変えない」、下は「これから刷る紙」。
    // ------------------------------------------------------------------

    /** これから刷る紙（{@code SlipService.getPrintData} が番号付きの伝票に立てる旗）。 */
    private static SlipPrintDTO printedFromNowOn(SlipPrintDTO data) {
        data.setKeepRegistrationByShrinkingName(true);
        return data;
    }

    private static CompanySettings stampedSettings() {
        return settingsBuilder().registrationNumber("T1111111111111")
                .stampImage("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAf"
                        + "FcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
                .build();
    }

    private List<String> droppedRegistrationErrors() {
        return logs.list.stream()
                .filter(e -> e.getLevel() == Level.ERROR)
                .map(ILoggingEvent::getFormattedMessage)
                .filter(m -> m.contains("登録番号を収められなかった"))
                .toList();
    }

    @Test
    @DisplayName("⭐ 裁定 74: 紙が詰まった伝票 — 番号を省かず客名を縮めて標題の横に残す（脚注も落とさない）")
    void tightPaperKeepsTheNumberByShrinkingTheName() throws Exception {
        SlipPrintDTO data = printedFromNowOn(worstCaseSlipWithCustomer("（株）村井紙業", "T2222222222222"));

        byte[] rendered = pdf.buildPdf(data, stampedSettings());
        String text = paperText(rendered);

        assertThat(text).as("番号が紙に載る").contains("2222222222222");
        assertThat(text).as("脚注は落とさない").contains("価格に疑問");
        assertThat(overflowErrors()).as("99mm から溢れない").isEmpty();
        assertThat(paperFullNotices()).as("番号を省いた記録は出ない").isEmpty();

        for (int section : new int[]{2, 1, 0}) { // 上＝控え・中＝本票・下＝計量票
            var pieces = PdfLayoutProbe.inSection(PdfLayoutProbe.read(rendered), section);
            var name = PdfLayoutProbe.find(pieces, "村井");
            var reg = PdfLayoutProbe.find(pieces, "2222222222222");
            var sama = PdfLayoutProbe.find(pieces, "様");
            var title = PdfLayoutProbe.find(pieces, section == 0 ? "計量票" : "仕入伝票");
            assertThat(name).as("区 %d の顧客名", section).isNotNull();
            assertThat(reg).as("区 %d の番号", section).isNotNull();
            assertThat(name.fontSize()).as("区 %d 客名は 16pt より小さく 9pt 以上", section)
                    .isLessThan(16f).isGreaterThanOrEqualTo(9f);
            assertThat(Math.abs(reg.baselineY() - name.baselineY())).as("区 %d 番号は客名と同じ行", section)
                    .isLessThan(1f);
            assertThat(sama.right()).as("区 %d 「様」は標題の墨に届かない", section)
                    .isLessThan(title.left());
        }
    }

    @Test
    @DisplayName("裁定 74: 縮めるのは足りない分だけ（軽い伝票は従来どおり 16pt のまま番号を載せる）")
    void lightSlipIsNotShrunk() {
        var pieces = topSection(printedFromNowOn(slip("（株）村井紙業", "T2222222222222", "PURCHASE")), settings());
        assertThat(PdfLayoutProbe.find(pieces, "2222222222222")).isNotNull();
        assertThat(PdfLayoutProbe.find(pieces, "村井").fontSize()).isEqualTo(16f);
    }

    @Test
    @DisplayName("裁定 74: 本番最長級の社名＋最悪ケースでも番号が載り、紙は壊れない")
    void longestRealNameKeepsTheNumberOnTightPaper() throws Exception {
        byte[] rendered = pdf.buildPdf(printedFromNowOn(worstCaseSlipWithCustomer(LONGEST, "T2222222222222")),
                stampedSettings());
        String text = paperText(rendered);
        assertThat(text).contains("2222222222222").contains("価格に疑問");
        assertThat(overflowErrors()).isEmpty();
        assertThat(droppedRegistrationErrors()).isEmpty();
    }

    @Test
    @DisplayName("裁定 74: 11pt では朱印の手前に収まらない長い名前 — 9pt まで縮めて番号を載せる（旗なしの控えは省いたまま）")
    void nameTooWideAtElevenPointKeepsTheNumberAtSmallerSize() {
        String wide = "極端すぎるテスト専用の氏名文字列であり実在の顧客とは無関係です".repeat(2).substring(0, 42);

        byte[] printedBefore = pdf.buildPdf(slip(wide, "T1234567890123", "PURCHASE"), settings());
        assertThat(PdfLayoutProbe.read(printedBefore).stream().anyMatch(p -> p.text().contains("1234567890123")))
                .as("陽性対照: 旗なし（印刷済みの控え）は番号を省く ＝ この長さが本当に横の関所に掛かっている").isFalse();
        logs.list.clear();

        var pieces = topSection(printedFromNowOn(slip(wide, "T1234567890123", "PURCHASE")), settings());
        assertThat(PdfLayoutProbe.find(pieces, "1234567890123")).as("番号が載る").isNotNull();
        assertThat(PdfLayoutProbe.find(pieces, "極端すぎる").fontSize())
                .isLessThan(11f).isGreaterThanOrEqualTo(9f);
        assertThat(droppedRegistrationErrors()).isEmpty();
    }

    @Test
    @DisplayName("裁定 74: 担当者付きの法人でも紙が詰まった伝票は番号と担当者を両方残す")
    void tightPaperKeepsBothNumberAndContact() throws Exception {
        SlipPrintDTO data = printedFromNowOn(worstCaseSlipWithCustomer("（株）金澤", "T2222222222222"));
        data.setContactName("山田");

        byte[] rendered = pdf.buildPdf(data, stampedSettings());
        String text = paperText(rendered);

        assertThat(text).contains("2222222222222").contains("山田").contains("価格に疑問");
        assertThat(overflowErrors()).isEmpty();
    }

    @Test
    @DisplayName("裁定 74 の物理的な限界: 9pt でも朱印に潜る名前だけは番号を省いて ERROR を残す（本番の番号持ち顧客の最長は 28 字で届かない）")
    void nameTooWideEvenAtNinePointStillDropsAndLogsError() {
        String hugeName = "極端すぎるテスト専用の氏名文字列であり実在の顧客とは無関係です".repeat(3);
        var pieces = PdfLayoutProbe.read(pdf.buildPdf(
                printedFromNowOn(slip(hugeName, "T1234567890123", "PURCHASE")), settings()));
        assertThat(pieces.stream().anyMatch(p -> p.text().contains("1234567890123"))).isFalse();
        assertThat(pieces.stream().anyMatch(p -> p.text().contains("極端すぎるテスト"))).isTrue();
        assertThat(droppedRegistrationErrors()).isNotEmpty();
    }
}
