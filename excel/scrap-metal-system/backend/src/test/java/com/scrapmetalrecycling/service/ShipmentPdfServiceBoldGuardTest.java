package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.EventType;
import com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor;
import com.itextpdf.kernel.pdf.canvas.parser.data.IEventData;
import com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener;
import com.scrapmetalrecycling.dto.ShipmentDTO;
import com.scrapmetalrecycling.dto.ShipmentItemDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出荷伝票PDF: <b>「正味重量・金額」が実際に太字で刷られている</b>ことのバイト層検査。
 *
 * <p><b>なぜ要るのか。</b> {@code ShipmentPdfService.tdBold} は 2026-08-22 まで
 * <b>名前だけが太字で、中身は普通の {@code td} と一字一句同じ</b>だった（導入した
 * 34b50de から一度も {@code setBold} が書かれた形跡が無い＝出生時から）。
 * {@link PdfService} と {@code InvoicePdfService} と {@code PayableStatementPdfService}
 * は実Bold字体を使っており、<b>出荷伝票だけが取り残されていた</b>
 * （同じ「PdfService だけ直して出荷伝票が漏れる」形は bc25b3c の透明度でも起きている）。</p>
 *
 * <p><b>なぜ目視で守れないのか。</b> 実測では 実Bold と 合成ボールドの全頁レンダリング差は
 * <b>画素で 0.49%・墨量で 0.05%</b> しかない。人間の走査では通り抜ける。だから紙ではなく
 * <b>バイト列</b>を見る。</p>
 *
 * <p><b>検査の形と、それぞれを殺す変異（2026-08-22 に全部 赤 を実測）</b>:
 * <ol>
 *   <li><b>生バイトに {@code NotoSansCJKjp-Bold} が居る</b> ＝ 実Bold字体が<b>実際に使われた</b>。
 *       iText は使った書体しか埋めないので「読んだだけ」と区別できる</li>
 *   <li><b>伸長した内容流に {@code "2 Tr"} が1つも無い</b> ＝ 合成ボールドを使っていない</li>
 *   <li><b>太字が載るのは正味重量と金額の欄だけ</b> ＝ 掛け先が正しい
 *       （明細の取値は欄ごとに全部違えてある。同じ値だと「どの欄が太いか」を言えない）</li>
 * </ol>
 *
 * <table border="1">
 *   <caption>陰性対照</caption>
 *   <tr><th>変異</th><th>①書体</th><th>②2 Tr</th><th>③欄</th></tr>
 *   <tr><td>A: 太字を全く掛けない（この bug の姿）</td><td>赤</td><td>緑</td><td>赤</td></tr>
 *   <tr><td>B: {@code emphasize} でなく {@code setBold()}</td><td>赤</td><td>赤</td><td>赤</td></tr>
 *   <tr><td>C: bold を読むが使わない</td><td>赤</td><td>緑</td><td>赤</td></tr>
 *   <tr><td>D: 太字が隣の欄（当方重量）へずれる</td><td>緑</td><td>緑</td><td><b>赤</b></td></tr>
 * </table>
 *
 * <p><b>D は ③ だけが殺せる</b> — 「バイト列に Bold が在る」だけでは<b>どの欄が太いか</b>を
 * 言えないので、③ を落とすと掛け先違いが素通りする。</p>
 *
 * <p>⚠️ <b>{@code "2 Tr"} は生バイトには現れない</b> — 内容流は Flate 圧縮されているので、
 * 生バイトへ {@code doesNotContain("2 Tr")} と書くと<b>合成ボールドでも黙って通る</b>（実測）。
 * 必ず {@code contentStreams()} で伸長してから数えること。
 * ⚠️ 数えるのは<b>出現回数</b>。{@code grep -c} は行数を数えるのでバイナリでは誤る。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("出荷伝票PDF: 正味重量・金額が実Bold字体で刷られている守衛")
class ShipmentPdfServiceBoldGuardTest {

    private static final String BOLD_FONT = "NotoSansCJKjp-Bold";
    private static final String REGULAR_FONT = "NotoSansCJKjp-Regular";
    /** iText の合成ボールドの署名: setTextRenderingMode(FILL_STROKE) が内容流へ吐く記号 */
    private static final String SYNTHETIC_BOLD = "2 Tr";

    @Mock private ShipmentService shipmentService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private ShipmentPdfService shipmentPdfService;

    /** 出現「回数」を数える（行数ではない） */
    private static int count(String haystack, String needle) {
        int n = 0, i = 0;
        while ((i = haystack.indexOf(needle, i)) >= 0) {
            n++;
            i += needle.length();
        }
        return n;
    }

    /** 全頁の内容流を伸長して連結する（Flate を解かないと "2 Tr" は見えない） */
    private static String contentStreams(byte[] pdf) throws IOException {
        StringBuilder sb = new StringBuilder();
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= d.getNumberOfPages(); p++) {
                sb.append(new String(d.getPage(p).getContentBytes(), StandardCharsets.ISO_8859_1));
            }
        }
        return sb.toString();
    }

    private static ShipmentDTO data() {
        return ShipmentDTO.builder()
                .id(1L).shipmentNo("SH-20260822-001")
                .shipmentDate(LocalDateTime.of(2026, 8, 22, 13, 0))
                .customerName("東光金属株式会社")
                .vehiclePlate("6417").operatorName("四本松 誠")
                // ⚠️ 欄ごとに全部違う値にしてある。同じ文字列が2つの欄に出ると
                //    「どの欄が太いか」をテストが言えなくなる。
                .ourTotalWeight(new BigDecimal("9999.0"))
                .subtotalExclTax(new BigDecimal("666666"))
                .taxAmount(new BigDecimal("66666"))
                .totalInclTax(new BigDecimal("733332"))
                .items(List.of(ShipmentItemDTO.builder()
                        .lineNo(1).productName("鉄くず")
                        .ourWeight(new BigDecimal("1111.0"))     // 当方重量 — 太らせない
                        .tareWeight(new BigDecimal("222.0"))     // 風袋   — 太らせない
                        .netWeight(new BigDecimal("3333.0"))     // 正味重量 — 太字
                        .agreedUnitPrice(new BigDecimal("44"))   // 単価   — 太らせない
                        .lineAmount(new BigDecimal("555555"))    // 金額   — 太字
                        .build()))
                .build();
    }

    /**
     * 文字塊ごとに「太字か普通か」を取り出す。同じ文字列が複数の欄に出れば集合に両方入る。
     * 生バイトを数えるだけでは<b>どの欄が太いか</b>を言えないので、ここだけ内容流を解釈する。
     */
    private static Map<String, Set<String>> typefacesByText(byte[] pdf) throws IOException {
        Map<String, Set<String>> byText = new LinkedHashMap<>();
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            IEventListener listener = new IEventListener() {
                @Override
                public void eventOccurred(IEventData data, EventType type) {
                    if (!(data instanceof TextRenderInfo)) return;
                    TextRenderInfo t = (TextRenderInfo) data;
                    if (t.getText() == null || t.getText().isBlank()) return;
                    String face = t.getFont().getFontProgram().getFontNames().getFontName();
                    byText.computeIfAbsent(t.getText().trim(), k -> new LinkedHashSet<>())
                            .add(face.contains(BOLD_FONT) ? "太字" : "普通");
                }

                @Override
                public Set<EventType> getSupportedEvents() {
                    return Set.of(EventType.RENDER_TEXT);
                }
            };
            for (int p = 1; p <= d.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(listener).processPageContent(d.getPage(p));
            }
        }
        return byText;
    }

    private byte[] pdf() {
        CompanySettings cs = CompanySettings.builder()
                .id(1L).companyName("仁和商事株式会社").build();
        return shipmentPdfService.buildPdf(data(), cs);
    }

    @Test
    @DisplayName("実Bold字体が紙に載っている（Regular も残る＝全部が太字になっていない）")
    void realBoldFontIsOnThePaper() throws Exception {
        byte[] pdf = pdf();
        String raw = new String(pdf, StandardCharsets.ISO_8859_1);

        assertThat(count(raw, BOLD_FONT))
                .as("実Bold字体が1つも無い — tdBold が名前だけの偽物へ戻っていないか"
                        + "（PdfFontUtil.loadJapaneseBoldFont + emphasize を通すこと）")
                .isGreaterThan(0);

        assertThat(count(raw, REGULAR_FONT))
                .as("Regular が消えた — 紙の全部が太字になっている（強調は正味重量と金額だけ）")
                .isGreaterThan(0);
    }

    @Test
    @DisplayName("合成ボールドの署名 \"2 Tr\" が伸長した内容流に1つも無い")
    void noSyntheticBoldInContentStream() throws Exception {
        byte[] pdf = pdf();
        String streams = contentStreams(pdf);

        assertThat(streams.length())
                .as("前提: 内容流が伸長できている — 空なら以降の否定断言は空転する")
                .isGreaterThan(1000);

        assertThat(count(streams, SYNTHETIC_BOLD))
                .as("合成ボールド（輪郭を線でなぞる方式）が使われている — 画数の多い漢字の内側が潰れる。"
                        + "実Bold字体に setBold() を重ねていないか")
                .isZero();
    }

    @Test
    @DisplayName("太字が載るのは正味重量と金額だけ — 当方重量・風袋・単価・合計は普通のまま")
    void onlyNetWeightAndAmountAreBold() throws Exception {
        Map<String, Set<String>> faces = typefacesByText(pdf());

        assertThat(faces.get("3333kg"))
                .as("正味重量が太字で刷られていない — emphasize の掛け先が正味重量の欄から外れた")
                .containsExactly("太字");
        assertThat(faces.get("¥555,555"))
                .as("金額が太字で刷られていない — emphasize の掛け先が金額の欄から外れた")
                .containsExactly("太字");

        assertThat(faces.get("1111kg"))
                .as("当方重量まで太字になっている — tdBold を隣の欄へ広げていないか")
                .containsExactly("普通");
        assertThat(faces.get("222kg"))
                .as("風袋まで太字になっている — tdBold を隣の欄へ広げていないか")
                .containsExactly("普通");
        assertThat(faces.get("¥44"))
                .as("単価まで太字になっている — tdBold を隣の欄へ広げていないか")
                .containsExactly("普通");
        assertThat(faces.get("¥666,666"))
                .as("税抜合計まで太字になっている — 強調するのは明細の2欄だけ")
                .containsExactly("普通");
    }
}
