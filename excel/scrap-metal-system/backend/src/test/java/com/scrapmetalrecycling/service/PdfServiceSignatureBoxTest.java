package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import javax.imageio.ImageIO;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 三連票の「ごサイン」枠へ客の署名を刷る（V94・裁定 11）。
 *
 * <h2>🔴 この検査の本体は「版面が 1pt も動かないこと」</h2>
 *
 * <p>この紙は A4 を 99mm ずつ 3 段に割っており、最上段の脚注の余白は<b>実測 15.68pt</b>
 * しか無い。署名をセルの中身として足すと行が伸び、<b>顧客の登録番号や脚注が黙って
 * 紙から消える</b> —— 例外も出ず、既存のテストも赤くならず、操作員も気づかない。</p>
 *
 * <p>だから「署名が出たか」だけでなく、<b>署名が在る版と無い版で全文字の座標が
 * 一致すること</b>を釘で留める。</p>
 */
class PdfServiceSignatureBoxTest {

    private final PdfService pdf = new PdfService(null, null);

    /** A4 の 3 段。0 = 最下段（座標は下が 0）、2 = 最上段 */
    private static final int TOP_SECTION = 2;

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").build();
    }

    private static SlipPrintDTO.SlipPrintDTOBuilder slip() {
        return SlipPrintDTO.builder().slipNo(90026).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 15, 23, 30))
                .customerName("田中 太郎")
                // 🔴 これが消えるのが一番怖い（脚注の余白を食うと紙から落ちる）
                .customerInvoiceRegistration("T1234567890123")
                .plateNo("8888").operatorName("四本松 誠")
                .totalAmount(new BigDecimal("60020")).taxAmount(new BigDecimal("5456"))
                .totalAmountBeforeTax(new BigDecimal("54564"))
                .totalNetWeight(new BigDecimal("1250.5"))
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("鋼くず")
                        .grossWeight(new BigDecimal("1250.5")).netWeight(new BigDecimal("1250.5"))
                        .unitPrice(new BigDecimal("48")).amount(new BigDecimal("60020")).build()));
    }

    /** 実際に線が入った PNG（1×1 だと縦横比が 1 になり、枠に合わせる計算を通らない） */
    private static byte[] signaturePng() throws Exception {
        BufferedImage img = new BufferedImage(700, 240, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(17, 24, 39));
        g.setStroke(new BasicStroke(9f));
        g.drawLine(40, 120, 300, 60);
        g.drawLine(300, 60, 560, 170);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    @Test
    @DisplayName("🔴 署名が在っても版面が 1pt も動かない（登録番号も脚注も紙に残る）")
    void layoutIsUntouched() throws Exception {
        byte[] without = pdf.buildPdf(slip().build(), settings());
        byte[] with = pdf.buildPdf(slip().signaturePng(signaturePng()).build(), settings());

        List<PdfLayoutProbe.Piece> a = PdfLayoutProbe.read(without);
        List<PdfLayoutProbe.Piece> b = PdfLayoutProbe.read(with);

        // 母数を先に示す —— 0 件なら「一致した」ではなく「何も読めていない」
        assertThat(a).as("署名なしの紙から読めた文字片（0 ならこの検査は空回り）").hasSizeGreaterThan(50);

        assertThat(b).as("文字片の数が変わらない").hasSameSizeAs(a);
        for (int i = 0; i < a.size(); i++) {
            PdfLayoutProbe.Piece x = a.get(i), y = b.get(i);
            assertThat(y.text()).as("同じ順番に同じ文字").isEqualTo(x.text());
            assertThat(y.baselineY()).as("縦位置 [" + x.text() + "]").isEqualTo(x.baselineY());
            assertThat(y.left()).as("左端 [" + x.text() + "]").isEqualTo(x.left());
        }
    }

    @Test
    @DisplayName("署名は最上段の「ごサイン」枠の中に、1 枚だけ出る（裁定 11）")
    void signatureIsDrawnOnlyOnTheTopCopy() throws Exception {
        List<PdfLayoutProbe.Img> before = PdfLayoutProbe.readImages(pdf.buildPdf(slip().build(), settings()));
        List<PdfLayoutProbe.Img> after =
                PdfLayoutProbe.readImages(pdf.buildPdf(slip().signaturePng(signaturePng()).build(), settings()));

        assertThat(after).as("署名のぶんだけ画像が 1 枚増える").hasSize(before.size() + 1);

        float mm = 2.8346f, sectionH = 99 * mm;
        List<PdfLayoutProbe.Img> added = after.stream()
                .filter(i -> before.stream().noneMatch(j ->
                        Math.abs(j.left() - i.left()) < 0.01f && Math.abs(j.bottom() - i.bottom()) < 0.01f))
                .toList();
        assertThat(added).as("増えた画像はちょうど 1 枚").hasSize(1);

        PdfLayoutProbe.Img sig = added.get(0);
        assertThat(sig.bottom()).as("最上段の中に在る").isGreaterThanOrEqualTo(TOP_SECTION * sectionH);
        assertThat(sig.top()).as("紙からはみ出していない").isLessThanOrEqualTo(297 * mm);
        // 枠は紙の右寄り（6 列表の 6 列目）。左半分に出ていたら別の場所へ描いている
        assertThat(sig.left()).as("右側の「ごサイン」枠の中").isGreaterThan(210 * mm / 2);
        assertThat(sig.width()).as("潰れていない").isGreaterThan(10f);
        assertThat(sig.height()).as("潰れていない").isGreaterThan(4f);
    }

    /** iPad と同じ形: 透明地に青みの黒（#111827 より青い墨色）。線は画布の右下に寄せて書く */
    private static byte[] blueInkOnTransparentCanvas() throws Exception {
        BufferedImage img = new BufferedImage(900, 300, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(java.awt.RenderingHints.KEY_ANTIALIASING, java.awt.RenderingHints.VALUE_ANTIALIAS_ON);
        g.setColor(new Color(30, 40, 110));
        g.setStroke(new BasicStroke(8f));
        g.drawLine(600, 200, 700, 260);
        g.drawLine(700, 260, 860, 180);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    @Test
    @DisplayName("🔴 署名の筆跡は純黒・白地の不透明画像になり、筆跡の外の余白は切り落とされる（2026-09-27 裁定）")
    void signatureInkIsPureBlackAndOpaque() throws Exception {
        byte[] out = PdfService.inkToBlack(blueInkOnTransparentCanvas());
        BufferedImage img = ImageIO.read(new java.io.ByteArrayInputStream(out));

        assertThat(img.getColorModel().hasAlpha()).as("透明地のままだと iText が SMask を書く").isFalse();
        assertThat(img.getWidth()).as("画布の空白（左 600px）ごと枠へ入れていない").isLessThan(300);
        int darkest = 255, lightest = 0;
        boolean colored = false;
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                int rgb = img.getRGB(x, y);
                int r = (rgb >> 16) & 0xff, gg = (rgb >> 8) & 0xff, b = rgb & 0xff;
                if (r != gg || gg != b) colored = true;
                darkest = Math.min(darkest, r);
                lightest = Math.max(lightest, r);
            }
        }
        assertThat(colored).as("色が残っていない（灰度だけ）").isFalse();
        assertThat(darkest).as("線の芯は純黒 —— 墨色の青のまま刷らない").isZero();
        assertThat(lightest).as("地は白紙").isEqualTo(255);
    }

    @Test
    @DisplayName("🔴 透明地の署名を刷っても PDF に SMask が現れない（Chrome が頁全体をビットマップ化しない）")
    void signatureDoesNotBringTransparencyIntoThePdf() throws Exception {
        byte[] pdfBytes = pdf.buildPdf(slip().signaturePng(blueInkOnTransparentCanvas()).build(), settings());
        String raw = new String(pdfBytes, java.nio.charset.StandardCharsets.ISO_8859_1);
        assertThat(PdfLayoutProbe.readImages(pdfBytes)).as("母数: 署名の画像が刷られている").isNotEmpty();
        assertThat(raw).doesNotContain("/SMask");
    }

    @Test
    @DisplayName("🔴 署名は「ごサイン」の右に空いた範囲の左右中央に置く（右端に貼り付けない・2026-09-27 裁定）")
    void signatureIsCenteredRightOfTheLabel() throws Exception {
        // 縦横比 1:1 に近い署名 —— 枠の高さで大きさが決まり、左右に余りが出る形
        BufferedImage img = new BufferedImage(300, 300, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(17, 24, 39));
        g.setStroke(new BasicStroke(10f));
        g.drawLine(20, 20, 280, 280);
        g.drawLine(20, 280, 280, 20);
        g.dispose();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(img, "png", bytes);

        List<PdfLayoutProbe.Img> before = PdfLayoutProbe.readImages(pdf.buildPdf(slip().build(), settings()));
        List<PdfLayoutProbe.Img> after = PdfLayoutProbe.readImages(
                pdf.buildPdf(slip().signaturePng(bytes.toByteArray()).build(), settings()));
        PdfLayoutProbe.Img sig = after.stream()
                .filter(i -> before.stream().noneMatch(j ->
                        Math.abs(j.left() - i.left()) < 0.01f && Math.abs(j.bottom() - i.bottom()) < 0.01f))
                .findFirst().orElseThrow();

        // 枠 = 6 列表の 6 列目（67%〜100%）。ラベルの分（30pt）と内側の余白（2pt）を除いた範囲の中央
        float mm = 2.8346f, pageW = 210 * mm, left = 15 * mm, contentW = pageW - left - 7 * mm;
        float cellLeft = left + contentW * 0.67f, cellRight = left + contentW;
        float expectedCenter = (cellLeft + 2f + 30f + cellRight - 2f) / 2f;
        float center = sig.left() + sig.width() / 2f;
        assertThat(sig.width()).as("前提: 枠の幅いっぱいではない（左右に余りがある）")
                .isLessThan(cellRight - cellLeft - 34f - 10f);
        assertThat(center).as("署名の左右中央").isCloseTo(expectedCenter, org.assertj.core.data.Offset.offset(2f));
    }

    @Test
    @DisplayName("🔴 壊れた画像でも紙は出る（署名なしで印刷する・例外を投げない）")
    void brokenSignatureStillPrints() {
        byte[] pdfBytes = pdf.buildPdf(slip().signaturePng(new byte[]{1, 2, 3, 4}).build(), settings());
        assertThat(pdfBytes).as("紙は出る").isNotEmpty();
        assertThat(PdfLayoutProbe.read(pdfBytes)).as("中身も在る").hasSizeGreaterThan(50);
    }

    /** 大王に見せる見本を書き出す。{@code -Dsample.out=<dir>} を付けたときだけ走る */
    @Test
    @EnabledIfSystemProperty(named = "sample.out", matches = ".+")
    void writeSample() throws Exception {
        java.nio.file.Path dir = java.nio.file.Path.of(System.getProperty("sample.out"));
        java.nio.file.Files.createDirectories(dir);
        java.nio.file.Files.write(dir.resolve("三連票_署名あり.pdf"),
                pdf.buildPdf(slip().signaturePng(signaturePng()).build(), settings()));
        java.nio.file.Files.write(dir.resolve("三連票_署名なし.pdf"),
                pdf.buildPdf(slip().build(), settings()));
        System.out.println("  見本を書き出した: " + dir);
    }
}
