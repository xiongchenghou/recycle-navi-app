package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDictionary;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfName;
import com.itextpdf.kernel.pdf.PdfPage;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfStream;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Random;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 朱印は 1 枚の伝票に 3 回（控・本票・計量票）押すが、PDF へは<b>1 回だけ埋める</b>（2026-11-08 大王「确定→打印好慢」）。
 *
 * <p>本番の印影は 600×600 の PNG（約 46 万バイト）。区画ごとに埋め直していたので伝票 1 枚の PDF が約 1.8MB になり、
 * 生成・保存・代理の取得と描画のすべてで 3 倍の重さを運んでいた。紙の見た目は変えない（3 か所に同じ位置・同じ大きさで押す）。</p>
 */
class PdfServiceStampEmbedOnceTest {

    private final PdfService pdf = new PdfService(null, null);

    /** 本番と同じ寸法・同じくらい圧縮の効かない印影（乱れた朱色の点） */
    private static String noisyStampDataUrl() throws Exception {
        BufferedImage img = new BufferedImage(600, 600, BufferedImage.TYPE_INT_ARGB);
        Random r = new Random(20261108);
        for (int y = 0; y < 600; y++) {
            for (int x = 0; x < 600; x++) {
                int a = r.nextInt(256);
                img.setRGB(x, y, (a << 24) | ((180 + r.nextInt(76)) << 16) | (r.nextInt(60) << 8) | r.nextInt(60));
            }
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(out.toByteArray());
    }

    private static CompanySettings settings(String stamp) {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").stampImage(stamp).build();
    }

    private static SlipPrintDTO slip() {
        return SlipPrintDTO.builder().slipNo(102887).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 11, 8, 13, 3))
                .customerName("田中 太郎").plateNo("8888").operatorName("四本松 誠")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("被覆銅線（太物）")
                        .grossWeight(new BigDecimal("1200.0")).emptyWeight(new BigDecimal("1000.0"))
                        .netWeight(new BigDecimal("200.0"))
                        .unitPrice(new BigDecimal("120")).amount(new BigDecimal("24000")).build()))
                .totalNetWeight(new BigDecimal("200.0"))
                .totalAmountBeforeTax(new BigDecimal("24000")).taxRate(new BigDecimal("10.00"))
                .taxAmount(new BigDecimal("2182")).totalAmount(new BigDecimal("24000"))
                .build();
    }

    @Test
    @DisplayName("🔴 朱印は 3 か所に押すが、画像として埋めるのは 1 回だけ")
    void stampIsEmbeddedOnceAndDrawnThreeTimes() throws Exception {
        byte[] bytes = pdf.buildPdf(slip(), settings(noisyStampDataUrl()));

        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            PdfPage page = doc.getFirstPage();
            PdfDictionary xobjects = page.getResources().getResource(PdfName.XObject);
            assertThat(xobjects).as("頁に画像の資源がある（印影が描かれている）").isNotNull();

            int images = 0;
            String stampName = null;
            for (PdfName name : xobjects.keySet()) {
                PdfStream s = xobjects.getAsStream(name);
                if (s != null && PdfName.Image.equals(s.getAsName(PdfName.Subtype))) {
                    images++;
                    stampName = name.getValue();
                }
            }
            assertThat(images).as("埋めた画像の数（署名なしの伝票＝朱印だけ）").isEqualTo(1);

            String content = new String(page.getContentBytes(), StandardCharsets.ISO_8859_1);
            Matcher m = Pattern.compile("/" + Pattern.quote(stampName) + "\\s+Do").matcher(content);
            int draws = 0;
            while (m.find()) draws++;
            assertThat(draws).as("朱印を押す回数（控・本票・計量票）").isEqualTo(3);
        }
    }
    /**
     * 朱印を「どこに・どの大きさで」押すかを、描画命令の行列（{@code a b c d e f cm}）の 6 つの数で固定する。
     *
     * <p>#1462 の A 審査の変異で「朱印を右へ 10pt ずらす」「幅を半分にする」が生き残った
     * （{@code PdfServiceStampClearanceTest} は表との縦の隙間しか見ない）。その穴を塞ぐ。</p>
     *
     * <ul>
     *   <li>大きさ 58pt 四方・回転なし（a=d=58, b=c=0）</li>
     *   <li>左端 x = 用紙幅 210mm − 右余白 7mm − 58pt = 517.42pt（3 区画とも同じ）</li>
     *   <li>下端 y = 区画の上端 − 上余白 1.6mm − 58pt − 上を下げた量。本票は下げないので 498.72pt。
     *       控と計量票は中身が収まる範囲で下げる量がこの伝票の中身で決まるため、この fixture での実測値を置く</li>
     * </ul>
     *
     * <p>PDF は座標を小数 2 桁で書くので、許す差は 0.01pt。紙の見た目を変える改修で値が変わるのは正しい —
     * そのときは実紙で確かめてからこの数を直すこと。</p>
     */
    @Test
    @DisplayName("🔴 朱印は 3 か所とも 58pt 四方・右余白 7mm の内側・各区画の上端に押す")
    void stampIsPlacedAtTheSamePositionAndSize() throws Exception {
        byte[] bytes = pdf.buildPdf(slip(), settings(noisyStampDataUrl()));

        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            String content = new String(doc.getFirstPage().getContentBytes(), StandardCharsets.ISO_8859_1);
            Matcher m = Pattern.compile(
                    "(-?[\\d.]+) (-?[\\d.]+) (-?[\\d.]+) (-?[\\d.]+) (-?[\\d.]+) (-?[\\d.]+) cm\\s*/\\w+\\s+Do")
                    .matcher(content);
            List<double[]> draws = new java.util.ArrayList<>();
            while (m.find()) {
                double[] v = new double[6];
                for (int i = 0; i < 6; i++) v[i] = Double.parseDouble(m.group(i + 1));
                draws.add(v);
            }
            assertThat(draws).as("朱印を押した回数（控・本票・計量票）— 0 なら正規表現が空振りしている").hasSize(3);

            final double mm = 2.8346;
            final double size = 58;
            final double x = 210 * mm - 7 * mm - size;                  // 517.42
            final double receiptY = 297 * mm - 99 * mm - 1.6 * mm - size; // 本票: 下げない = 498.72
            double[][] expected = {
                    {size, 0, 0, size, x, 770.87},    // 控（この fixture で上を 8.47pt 下げる）
                    {size, 0, 0, size, x, receiptY},  // 本票
                    {size, 0, 0, size, x, 206.75},    // 計量票（上を 4mm 下げる）
            };
            String[] names = {"控", "本票", "計量票"};
            String[] parts = {"幅(a)", "b", "c", "高さ(d)", "左端 x(e)", "下端 y(f)"};
            for (int k = 0; k < 3; k++) {
                for (int i = 0; i < 6; i++) {
                    assertThat(draws.get(k)[i]).as(names[k] + " の朱印の " + parts[i])
                            .isCloseTo(expected[k][i], org.assertj.core.data.Offset.offset(0.01));
                }
            }
        }
    }
}
