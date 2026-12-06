package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.ShipmentItem;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 支払明細書・請求書の<b>版面</b>の守衛（2026-08-18 新設）。
 *
 * <p><b>なぜ要るか。</b> この2枚には版面を守るテストが<b>1本も無かった</b>
 * （既存は「%PDF で始まる非空バイト列」と、自ら「スモークテスト」と名乗るもの）。
 * 字号も座標も誰も見ていないので、<b>どう壊しても全部緑のまま</b>だった。</p>
 *
 * <p>⚠️ 断言はすべて<b>壊すと赤くなること</b>を変異で確認済み。
 * ⚠️ 否定断言の前には必ず<b>前提の肯定断言</b>を置く（材料が空だと無条件で緑になるため）。</p>
 */
@DisplayName("流し込みの紙の版面: 宛名・印影・日付")
class FlowPaperLayoutGuardTest {

    /** 本番の実顧客で最長級（顧客CSV 2,945種の実測から） */
    private static final String LONGEST = "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）";
    private static final float A4_RIGHT_EDGE = 595.28f - 40f;

    private static final ShipmentItemMapper ITEMS = Mockito.mock(ShipmentItemMapper.class);
    static {
        Mockito.when(ITEMS.findByShipmentId(ArgumentMatchers.anyLong()))
                .thenReturn(List.of(ShipmentItem.builder().productName("鉄スクラップ").build()));
    }

    private final PayableStatementPdfService payable =
            new PayableStatementPdfService(null, null, null, null);
    private final InvoicePdfService invoice = new InvoicePdfService(null, null, ITEMS, null, null);

    private static CompanySettings cs(String stamp) {
        return CompanySettings.builder().id(1L).companyName("仁和商事(株)")
                .postalCode("〒243-0023").address("神奈川県厚木市戸田1282")
                .phone("046-401-1806").registrationNumber("T1234567890123")
                .stampImage(stamp).build();
    }

    /**
     * アルファチャンネル付き PNG（透明背景に赤い正方形）— 実際の印章アップロードと同じ形。
     *
     * <p>⚠️ <b>ここを手抜きすると守衛が空転する。</b> 最初 1×1 の小さな PNG を使ったところ、
     * flattenStamp を素通しに戻す変異を当てても <b>/SMask が出ず緑のまま</b>だった
     * （＝「透明構造が無いこと」を確かめているつもりで、何も確かめていなかった）。
     * 本物の透明領域を持つ画像でないと、この検査は成立しない。</p>
     */
    private static String alphaPng() {
        try {
            java.awt.image.BufferedImage img =
                    new java.awt.image.BufferedImage(120, 120, java.awt.image.BufferedImage.TYPE_INT_ARGB);
            java.awt.Graphics2D g = img.createGraphics();
            g.setColor(new java.awt.Color(200, 40, 40, 255));
            g.fillRect(20, 20, 80, 80);   // 周囲 20px は透明のまま残す
            g.dispose();
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(img, "png", out);
            return java.util.Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (Exception e) {
            throw new IllegalStateException("テスト用の印影が作れない", e);
        }
    }

    private static List<PayableStatementPdfService.StatementLine> lines() {
        return List.of(new PayableStatementPdfService.StatementLine(
                50001, LocalDate.of(2026, 8, 2), new BigDecimal("123456"),
                BigDecimal.ZERO, new BigDecimal("123456")));
    }

    private byte[] statement(String customer, String stamp) {
        return payable.buildPdf(customer, "T5010001102178",
                LocalDate.of(2026, 9, 10), lines(), cs(stamp));
    }

    private byte[] bill(String customer) {
        Invoice inv = Invoice.builder().id(10L).invoiceNo("INV-202608-001").customerId(9L)
                .customerName(customer).status("ISSUED")
                .issueDate(LocalDate.of(2026, 8, 31)).dueDate(LocalDate.of(2026, 9, 30))
                .subtotal(new BigDecimal("909090")).taxAmount(new BigDecimal("90909"))
                .totalAmount(new BigDecimal("999999")).paidAmount(BigDecimal.ZERO).build();
        return invoice.buildPdf(inv, List.of(Shipment.builder().id(71L).shipmentNo("S-20260802-001")
                .shipmentDate(LocalDateTime.of(2026, 8, 2, 10, 0))
                .subtotalExclTax(new BigDecimal("909090")).build()), cs(alphaPng()));
    }

    // ── 宛名 ────────────────────────────────────────────────

    @Test
    @DisplayName("⭐ 支払明細書: 相手の名前が 16pt で刷られる（以前は 13pt）")
    void statementNameIsBigEnough() {
        var name = PdfLayoutProbe.find(PdfLayoutProbe.read(statement("北村金属", null)), "北村金属");
        assertThat(name).as("宛名が紙に在ること").isNotNull();
        assertThat(name.fontSize()).as("宛名の字号").isGreaterThanOrEqualTo(16f);
    }

    @Test
    @DisplayName("⭐ 請求書: 相手の名前が 16pt で刷られる（以前は 13pt）")
    void billNameIsBigEnough() {
        var name = PdfLayoutProbe.find(PdfLayoutProbe.read(bill("富山繫")), "富山繫");
        assertThat(name).as("宛名が紙に在ること").isNotNull();
        assertThat(name.fontSize()).as("宛名の字号").isGreaterThanOrEqualTo(16f);
    }

    @Test
    @DisplayName("⭐ 最長の実顧客名でも 1 行に収まる（以前は狭い列に入れて折り返していた）")
    void longestNameStaysOnOneLine() {
        for (byte[] pdf : List.of(statement(LONGEST, null), bill(LONGEST))) {
            var parts = PdfLayoutProbe.read(pdf).stream()
                    .filter(p -> p.fontSize() >= 15f)
                    .filter(p -> p.text().contains("Ｃ") || p.text().contains("株")
                            || p.text().contains("５") || p.text().contains("リュ"))
                    .toList();
            // ⚠️ 前提: 材料が空だと下の断言が無条件で通る
            assertThat(parts).as("宛名の断片が取れていること").isNotEmpty();
            assertThat(parts.stream().map(p -> Math.round(p.baselineY() * 10)).distinct().toList())
                    .as("宛名が同じ1行に在ること（複数あれば折り返している）").hasSize(1);
        }
    }

    @Test
    @DisplayName("⭐ 最長の名前でも紙の右余白を越えない")
    void longestNameStaysInsideTheMargin() {
        for (byte[] pdf : List.of(statement(LONGEST, null), bill(LONGEST))) {
            var parts = PdfLayoutProbe.read(pdf).stream()
                    .filter(p -> p.fontSize() >= 15f).toList();
            assertThat(parts).as("宛名の断片が取れていること").isNotEmpty();
            assertThat(parts.stream().mapToDouble(PdfLayoutProbe.Piece::right).max().orElse(0))
                    .as("宛名の右端").isLessThanOrEqualTo(A4_RIGHT_EDGE);
        }
    }

    @Test
    @DisplayName("敬称は名前より小さい（同じ大きさで刷らないのが伝票の作法）")
    void honorificIsSmallerThanTheName() {
        var pieces = PdfLayoutProbe.read(statement("北村金属", null));
        var name = PdfLayoutProbe.find(pieces, "北村金属");
        var hon = PdfLayoutProbe.find(pieces, "御中");
        assertThat(name).isNotNull();
        assertThat(hon).as("敬称が紙に在ること").isNotNull();
        assertThat(hon.fontSize()).as("敬称の字号").isLessThan(name.fontSize());
    }

    // ── 印影 ────────────────────────────────────────────────

    @Test
    @DisplayName("⭐ 会社印が文字を潰さない（絶対座標をやめて流し込みに置いた理由そのもの）")
    void stampDoesNotOverlapAnyText() {
        byte[] pdf = statement("北村金属", alphaPng());
        var images = PdfLayoutProbe.readImages(pdf);
        // ⚠️ 前提: 印影が実在すること（無ければ「重なっていない」は無意味）
        assertThat(images).as("印影が紙に在ること").isNotEmpty();
        var texts = PdfLayoutProbe.read(pdf);
        assertThat(texts).as("文字が紙に在ること").isNotEmpty();
        for (var img : images) {
            for (var t : texts) {
                boolean xOverlap = t.left() < img.right() && img.left() < t.right();
                boolean yOverlap = t.baselineY() < img.top() && img.bottom() < t.baselineY() + t.fontSize();
                assertThat(xOverlap && yOverlap)
                        .as("印影と「%s」が重なっていないこと", t.text()).isFalse();
            }
        }
    }

    @Test
    @DisplayName("⭐ 印影に透明構造が無い（1つでも入ると印刷で頁全体がビットマップ化する）")
    void stampCarriesNoTransparency() {
        String raw = new String(statement("北村金属", alphaPng()),
                java.nio.charset.StandardCharsets.ISO_8859_1);
        // ⚠️ 前提を先に置く。画像が無ければ下の2本は無条件に通ってしまう
        assertThat(raw).as("前提: 画像が埋め込まれている").contains("/XObject");
        assertThat(raw).as("透明度（/ExtGState）が無いこと").doesNotContain("/ExtGState");
        assertThat(raw).as("画像アルファ（/SMask）が無いこと — flattenStamp を通した証拠")
                .doesNotContain("/SMask");
    }

    @Test
    @DisplayName("会社印が未設定でも紙は出る")
    void paperSurvivesWithoutStamp() {
        assertThat(statement("北村金属", null)).isNotEmpty();
        assertThat(PdfLayoutProbe.readImages(statement("北村金属", null))).isEmpty();
    }

    // ── 書式 ────────────────────────────────────────────────

    @Test
    @DisplayName("⭐ 請求書の同じ紙に日付の書き方が2つ無い（明細だけ ISO 形式だった）")
    void billHasOneDateFormat() {
        var pieces = PdfLayoutProbe.read(bill("富山繫"));
        // ⚠️ 前提: 日付らしき文字が在ること
        assertThat(pieces.stream().anyMatch(p -> p.text().matches(".*\\d{4}/\\d{2}/\\d{2}.*")))
                .as("前提: スラッシュ形式の日付が在る").isTrue();
        assertThat(pieces.stream().filter(p -> p.text().matches(".*\\d{4}-\\d{2}-\\d{2}.*")).toList())
                .as("ISO 形式（2026-08-02）が混ざっていないこと").isEmpty();
    }

    @Test
    @DisplayName("⚠️ 郵便番号の〒が二重にならない（本番の設定値は〒込みで入っている）")
    void postalMarkIsNotDoubled() {
        var pieces = PdfLayoutProbe.read(bill("富山繫"));
        assertThat(pieces.stream().anyMatch(p -> p.text().contains("〒")))
                .as("前提: 郵便番号が刷られている").isTrue();
        assertThat(pieces.stream().filter(p -> p.text().contains("〒〒")).toList())
                .as("〒が二重になっていないこと").isEmpty();
    }
}
