package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.List;
import java.util.TreeMap;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票の<b>紙面そのもの</b>を守る 2 つの機械検査（大王裁定 2026-09-15）。
 *
 * <p>どちらも<b>壊しても画面では良く見える</b>たぐいの口径なので、人の目に任せると必ず戻る。
 * 既存の {@code PdfServiceTransparencyGuardTest}（印刷のビットマップ化）と同じ理由で置く ——
 * 紙に出して初めて分かる欠陥は、バイトで見張るしかない。</p>
 *
 * <ol>
 *   <li><b>地色（背景色）を 1 箇所も置かない</b>（64-0）。現場のプリンタはインクの質が悪く、
 *       ベタ面は汚れて出る。実物を刷った上での裁定。</li>
 *   <li><b>フッターの縦線が明細の縦線と一致する</b>（68-5）。線が紙の下まで通らない帳票は
 *       素人くさく見える。幅の比率を変えるときは明細の累積位置の集合から選ぶしかない。</li>
 * </ol>
 *
 * <p>⚠️ <b>どちらも変異で赤くなることを確認してある</b>（2026-09-15 実施）:
 * {@code th()} に {@code setBackgroundColor} を戻すと①が 22 件のベタ面を見つけて赤、
 * {@code fCols} を明細と揃わない値（{44,30,26}）にすると②が赤。</p>
 */
@DisplayName("伝票PDF: 紙面の守衛（地色ゼロ・縦線が下まで通る）")
class PdfServicePaperInkGuardTest {

    private final PdfService pdfService = new PdfService(null, null);
    private final ObjectMapper json = new ObjectMapper().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    /** 上段（控）の区画。99mm = 280.63pt を 3 つ積むので、いちばん上は y 561.26〜841.89。 */
    private static final float TOP_SECTION_BOTTOM = 561.26f;
    private static final float TOP_SECTION_TOP = 841.89f;

    private SlipPrintDTO.SlipItemPrintDTO item(int line, String name, String qty, String price) {
        ObjectNode n = json.createObjectNode();
        n.put("lineNo", line);
        n.put("productName", name);
        n.put("unit", "kg");
        n.put("grossWeight", qty);
        n.put("netWeight", qty);
        n.put("unitPrice", price);
        n.put("amount", new BigDecimal(qty).multiply(new BigDecimal(price)).setScale(0, RoundingMode.FLOOR));
        return json.convertValue(n, SlipPrintDTO.SlipItemPrintDTO.class);
    }

    /** 明細 7 行が埋まった実物同型の伝票（大王が 2026-09-15 に刷って見た形）。 */
    private byte[] fullSlipPdf() {
        var items = List.of(
                item(1, "鉄スクラップ", "3210.5", "43"),
                item(2, "新断", "1180.0", "52"),
                item(3, "銅ピカ線", "220.4", "1180"),
                item(4, "真鍮削粉", "98.6", "720"),
                item(5, "アルミサッシ（付物）", "640.2", "210"),
                item(6, "ステンレス３０４", "312.8", "330"),
                item(7, "雑線（込）", "77.3", "560"));
        BigDecimal sum = items.stream().map(SlipPrintDTO.SlipItemPrintDTO::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        var totals = com.scrapmetalrecycling.util.SlipTaxCalculator.compute("PURCHASE", sum, BigDecimal.TEN, true);
        var data = SlipPrintDTO.builder().slipNo(12439).slipType("PURCHASE")
                .customerName("森下興業株式会社").plateNo("1234")
                .transactionDate(LocalDateTime.of(2026, 9, 15, 10, 30)).items(items)
                .totalNetWeight(items.stream().map(SlipPrintDTO.SlipItemPrintDTO::getNetWeight)
                        .reduce(BigDecimal.ZERO, BigDecimal::add))
                .totalAmount(totals.totalAmount()).taxAmount(totals.taxAmount()).taxRate(BigDecimal.TEN)
                .totalAmountBeforeTax(totals.totalAmount().subtract(totals.taxAmount()))
                .build();
        byte[] pdf = pdfService.buildPdf(data, CompanySettings.builder()
                .companyName("株式会社ジンワリサイクル").build());
        // 検査したそのバイトを残す（紙を目で見たい人がここから取れる）。
        try {
            java.nio.file.Path out = java.nio.file.Path.of("target", "paper-ink-guard", "slip-12439.pdf");
            java.nio.file.Files.createDirectories(out.getParent());
            java.nio.file.Files.write(out, pdf);
        } catch (java.io.IOException failure) {
            throw new IllegalStateException("検査した PDF を残せない", failure);
        }
        return pdf;
    }

    @Test
    @DisplayName("紙にベタ面（地色）を1つも置かない — 安いインクで汚れて出る")
    void theSlipPaintsNoFilledAreaAtAll() {
        byte[] pdf = fullSlipPdf();

        // 手法の妥当性を先に取る: 文字が読めていなければ「塗り 0 件」は何も証明しない。
        assertThat(PdfLayoutProbe.read(pdf))
                .as("陽性対照: そもそも PDF を読めているか（文字片が取れる）")
                .isNotEmpty();

        List<PdfInkProbe.Fill> inked = PdfInkProbe.inkedFills(pdf);
        assertThat(inked)
                .as("紙に載るベタ面: " + inked.stream().map(PdfInkProbe.Fill::describe)
                        .collect(Collectors.joining(" / ")))
                .isEmpty();
    }

    @Test
    @DisplayName("フッターの縦線は明細の縦線と一致する — 線が紙の下まで通る")
    void footerDividersLineUpWithTheItemTableColumns() {
        byte[] pdf = fullSlipPdf();

        List<PdfInkProbe.VLine> top = PdfInkProbe.readVerticalLines(pdf).stream()
                .filter(v -> v.bottom() >= TOP_SECTION_BOTTOM - 2 && v.top() <= TOP_SECTION_TOP + 2)
                .toList();
        assertThat(top).as("陽性対照: 上段に縦罫線が引かれている").isNotEmpty();

        // iText は表ごとに罫線を描くので、線分は「フッター表」「明細表の本体」「見出し行」
        // 「宛名・日時の表」の4群に分かれて積み上がる。下端の位置で群を選び分ける。
        float paperBottom = (float) top.stream().mapToDouble(PdfInkProbe.VLine::bottom).min().orElseThrow();
        List<PdfInkProbe.VLine> footerSegments = top.stream()
                .filter(v -> v.bottom() <= paperBottom + 2f).toList();
        assertThat(footerSegments)
                .as("フッターの縦線（外枠2本＋区切り2本）")
                .hasSize(4);

        // フッター表の上端 ＝ 明細表の下端。そこから立ち上がる線分が明細の列の境目。
        float itemTableBottom = (float) footerSegments.stream()
                .mapToDouble(PdfInkProbe.VLine::top).max().orElseThrow();
        List<Float> itemColumnLines = top.stream()
                .filter(v -> v.bottom() >= itemTableBottom - 1.5f && v.bottom() <= itemTableBottom + 2f)
                .map(PdfInkProbe.VLine::x).sorted().toList();
        assertThat(itemColumnLines)
                .as("陽性対照: 明細表の列の境目（外枠2本＋列の区切り7本）")
                .hasSize(9);

        List<Float> footerXs = footerSegments.stream().map(PdfInkProbe.VLine::x).sorted().toList();
        List<Float> dividers = footerXs.subList(1, footerXs.size() - 1);
        for (float divider : dividers) {
            assertThat(itemColumnLines)
                    .as("フッターの区切り x=%.2f は明細の縦線と一致しなければならない"
                            + "（fCols は明細 cols の累積位置の集合からしか選べない）。明細の縦線: %s",
                            divider, itemColumnLines)
                    .anyMatch(x -> Math.abs(x - divider) < 0.5f);
        }
    }
}
