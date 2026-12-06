package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.service.SaleStatementDocumentPdf.Internal;
import com.scrapmetalrecycling.service.SaleStatementDocumentPdf.InternalSlip;
import com.scrapmetalrecycling.service.SaleStatementDocumentPdf.Paper;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Content;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Issuer;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Line;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.SlipPart;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Snapshot;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売上明細書の紙に<b>何が刷られ・何が刷られないか</b>（裁定 261・草稿 9DNZzCg4mJ3kcT26gh5TJy）。
 * 否定の断言の前には必ず肯定の断言を置く（文字が 1 つも取れていなければ否定は無条件で通る）。
 */
@DisplayName("売上明細書の紙: 刷るもの・刷らないもの")
class SaleStatementDocumentPdfTest {

    private final SaleStatementDocumentPdf pdf = new SaleStatementDocumentPdf();
    private static final LocalDateTime AT = LocalDateTime.of(2026, 11, 12, 14, 5);

    private static BigDecimal n(String v) {
        return new BigDecimal(v);
    }

    /** 外税 10% の 2 台（税抜 2 行＋税抜 1 行）。合計 ¥225,170 */
    private static Content content() {
        SlipPart a = new SlipPart(11, 100512, n("10"), n("12100"), n("133100"), List.of(
                new Line("見本新断", n("2200"), "kg", n("50"), false, n("110000")),
                new Line("見本ダライ粉", n("31.25"), "kg", n("352"), false, n("11000"))));
        SlipPart b = new SlipPart(12, 100513, n("10"), n("8370"), n("92070"), List.of(
                new Line("見本廃タイヤ", n("4"), "本", n("20925"), false, n("83700"))));
        return new Content("2026-11-10", 7L, "見本メタル（株）", List.of(a, b), n("204700"), n("20470"), n("225170"));
    }

    private static Snapshot snap(Content c, BigDecimal statementTotal) {
        return new Snapshot(1, c, new Issuer("見本商事（株）", "見本県見本市 1-2-3", "000-000-0000", "T0000000000000"), statementTotal);
    }

    private static Internal internal() {
        return new Internal(AT, List.of(
                new InternalSlip(100512, n("2372.25"), n("2231.25"), true,
                        List.of("見本新断 の総重量 5,341.0 → 5,200.0 kg"), "admin1", LocalDateTime.of(2026, 11, 11, 9, 30)),
                new InternalSlip(100513, n("4"), n("4"), false, List.of(), null, null)),
                n("225170"), 2);
    }

    static String text(byte[] bytes) {
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder all = new StringBuilder();
            for (int i = 1; i <= d.getNumberOfPages(); i++) all.append(PdfTextExtractor.getTextFromPage(d.getPage(i))).append('\n');
            return readable(all.toString());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * 抜き出した文字を、紙に見える字へ戻す。埋め込みフォントの逆引きは同じ形の別の符号を返す
     * （「用」→ 康熙部首 U+2F64・「・」→ U+2027・「／」→ U+2215）。字形は同じで紙は正しいので、断言の前にここで均す。
     * 空白（全角・幅なしを含む）は落とす —— 表の列の間に入る空白は版面の都合で、中身ではない。
     */
    static String readable(String raw) {
        StringBuilder sb = new StringBuilder();
        raw.codePoints().forEach(cp -> {
            if (cp >= 0x2F00 && cp <= 0x2FDF) sb.append(java.text.Normalizer.normalize(new String(Character.toChars(cp)), java.text.Normalizer.Form.NFKC));
            else if (cp == 0x2027) sb.append('・');
            else if (cp == 0x2215) sb.append('／');
            else if (!Character.isWhitespace(cp) && !Character.isSpaceChar(cp)) sb.appendCodePoint(cp);
        });
        return sb.toString();
    }

    @Test
    @DisplayName("⭐ 買主用（確定・第 1 版）: 明細・税・合計・伝票番号・自社の登録番号が刷られ、「請求書」「未確定」「社内」は刷られない")
    void buyerConfirmedPaper() {
        String t = text(pdf.render(new Paper(snap(content(), n("225170")), 1, AT, null, "売上明細書_見本_20261110_第1版")));

        assertThat(t).contains("売上明細書").contains("見本メタル（株）御中").contains("対象日：2026/11/10").contains("発行日：2026/11/12")
                .contains("第1版").contains("見本新断").contains("2,200.0kg").contains("31.25kg").contains("4本")
                .contains("¥50").contains("¥110,000").contains("小計（税抜）").contains("¥204,700")
                .contains("消費税（10%）").contains("¥20,470").contains("合計（税込）").contains("¥225,170")
                .contains("伝票No.100512・No.100513").contains("登録番号T0000000000000")
                .contains("御社仕切書（合計¥225,170）に基づく").contains("単価（税抜）");
        assertThat(t).doesNotContain("請求").doesNotContain("未確定").doesNotContain("社内").doesNotContain("当社の計量")
                .doesNotContain("訂正");
    }

    @Test
    @DisplayName("⭐ 確定前は角に「未確定」と時点、下に断り書き。版の番号は刷らない")
    void unconfirmedPaperSaysSo() {
        String t = text(pdf.render(new Paper(snap(content(), null), null, AT, null, "x")));

        assertThat(t).contains("売上明細書").contains("未確定（2026/11/1214:05時点）").contains("※確定前の数字です。確定すると変わることがあります。");
        assertThat(t.split("未確定", -1).length - 1).as("札と版の行の 2 か所").isEqualTo(2);
        assertThat(t).doesNotContain("第1版").doesNotContain("請求");
    }

    @Test
    @DisplayName("第 2 版からは「訂正」とその日を刷る")
    void laterVersionSaysCorrected() {
        String t = text(pdf.render(new Paper(snap(content(), null), 2, AT, null, "x")));
        assertThat(t).contains("第2版（11/12訂正）");
        assertThat(t).doesNotContain("未確定");
    }

    @Test
    @DisplayName("仕切書の合計が無い・当社の合計と違うときは「基づく」と刷らない")
    void basisOnlyWhenStatementMatches() {
        assertThat(text(pdf.render(new Paper(snap(content(), n("225170")), 1, AT, null, "x")))).contains("に基づく");
        for (BigDecimal st : new BigDecimal[]{null, n("225000")}) {
            String t = text(pdf.render(new Paper(snap(content(), st), 1, AT, null, "x")));
            assertThat(t).contains("売上明細書").doesNotContain("基づく");
        }
    }

    @Test
    @DisplayName("⭐ 社内用: 札・当社の計量・差・変えた所・確定した人・仕切書との差額・原本の枚数が下半分に出る。買主用の部分はそのまま")
    void internalPaperCarriesTheFacts() {
        String t = text(pdf.render(new Paper(snap(content(), n("225170")), 1, AT, internal(), "x")));

        assertThat(t).contains("社内用").contains("社内控え（2026/11/1214:05時点・買主へ渡さない）")
                .contains("当社の計量").contains("確定の正味").contains("2,372.25kg").contains("2,231.25kg").contains("-141.0kg")
                .contains("No.100512：見本新断の総重量5,341.0→5,200.0kg").contains("No.100513：直していない")
                .contains("admin12026/11/1109:30")
                .contains("仕切書の合計：¥225,170／当社の合計：¥225,170／差額：¥0").contains("仕切書の原本：2枚");
        assertThat(t).contains("見本メタル（株）御中").contains("合計（税込）").doesNotContain("請求");
    }

    @Test
    @DisplayName("社内用の確定前は列の名前が「いまの正味」。仕切書の合計が無ければ「未入力」、違えば差額に符号")
    void internalUnconfirmedAndStatementGap() {
        Internal none = new Internal(AT, internal().slips(), null, 0);
        String t = text(pdf.render(new Paper(snap(content(), null), null, AT, none, "x")));
        assertThat(t).contains("いまの正味").contains("仕切書の合計：未入力").contains("仕切書の原本：0枚").doesNotContain("確定の正味");

        Internal gap = new Internal(AT, internal().slips(), n("225000"), 1);
        assertThat(text(pdf.render(new Paper(snap(content(), n("225000")), 1, AT, gap, "x")))).contains("差額：-¥170");
    }

    @Test
    @DisplayName("税込と税抜の行が混ざれば行ごとに区分を書く。全部が税込（旧い内税）なら見出しに書き、率は刷らない")
    void taxModeMarks() {
        SlipPart mixed = new SlipPart(11, 100512, n("10"), n("1500"), n("16500"), List.of(
                new Line("見本A", n("100"), "kg", n("50"), false, n("5000")),
                new Line("見本B", n("100"), "kg", n("110"), true, n("11000"))));
        String t = text(pdf.render(new Paper(snap(new Content("2026-11-10", 7L, "見本メタル", List.of(mixed), n("15000"), n("1500"), n("16500")), null),
                1, AT, null, "x")));
        assertThat(t).contains("¥50（税抜）").contains("¥110（税込）").doesNotContain("単価（税");

        SlipPart old = new SlipPart(13, 48001, null, n("1000"), n("11000"), List.of(new Line("見本C", n("100"), "kg", n("110"), true, n("11000"))));
        String o = text(pdf.render(new Paper(snap(new Content("2026-10-10", 7L, "見本メタル", List.of(old), n("10000"), n("1000"), n("11000")), null),
                null, AT, null, "x")));
        assertThat(o).contains("単価（税込）").contains("金額（税込）").contains("消費税¥1,000").doesNotContain("消費税（");
    }

    @Test
    @DisplayName("透明の構造を持ち込まない（印刷で頁全体がビットマップになる）・1 頁に収まる・表題に / を入れない")
    void noTransparencyOnePage() throws Exception {
        byte[] bytes = pdf.render(new Paper(snap(content(), n("225170")), null, AT, internal(), "売上明細書_見本/買主_20261110_未確定"));
        String raw = new String(bytes, StandardCharsets.ISO_8859_1);
        assertThat(raw).startsWith("%PDF-");
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            assertThat(d.getNumberOfPages()).isEqualTo(1);
            assertThat(d.getDocumentInfo().getTitle()).isEqualTo("売上明細書_見本／買主_20261110_未確定");
            for (int i = 1; i <= d.getNumberOfPdfObjects(); i++) {
                var o = d.getPdfObject(i);
                if (o == null) continue;
                assertThat(o.toString()).as("透明の構造").doesNotContain("/SMask").doesNotContain("/ca ").doesNotContain("/CA ");
            }
        }
    }

    @Test
    @DisplayName("宛名は 16pt で 1 行（狭い列に入れない）")
    void nameIsBig() {
        byte[] bytes = pdf.render(new Paper(snap(content(), null), 1, AT, null, "x"));
        var name = PdfLayoutProbe.find(PdfLayoutProbe.read(bytes), "見本メタル");
        assertThat(name).isNotNull();
        assertThat(name.fontSize()).isGreaterThanOrEqualTo(16f);
    }
}
