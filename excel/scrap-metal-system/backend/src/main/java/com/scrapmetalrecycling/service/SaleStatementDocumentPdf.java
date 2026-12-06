package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.properties.VerticalAlignment;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Content;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Issuer;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Line;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.SlipPart;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Snapshot;
import com.scrapmetalrecycling.util.PdfFontUtil;
import com.scrapmetalrecycling.util.PdfNameBlock;
import com.scrapmetalrecycling.util.PdfPaperStyle;
import com.scrapmetalrecycling.util.SaleCorrectionSentences;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Objects;

/**
 * 売上明細書の版面（売鉄記録 第 3 便 A・草稿 9DNZzCg4mJ3kcT26gh5TJy の紙）。
 *
 * <p>ここは<b>並べるだけ</b>。何を刷るか（確定か・第何版か・中身）は {@link SaleStatementDocumentService} が決めて
 * {@link Paper} で渡す。DB もログインも読まない —— 版面の守衛と見本がそのまま呼べる。</p>
 *
 * <ul>
 *   <li>🔴 紙のどこにも「請求書」と書かない（裁定 261: 請求書を作らない）。会社印も押さない（押すと請求の紙に見える）。</li>
 *   <li>🔴 透明度を持ち込まない（{@code setOpacity} を書かない）・絶対座標を使わない（{@link PdfPaperStyle} の javadoc）。
 *       「未確定」「社内用」の札は罫線の箱で刷る（透かしにしない）。</li>
 *   <li>宛名は A4 全幅で {@link PdfNameBlock}（狭い列に入れない）。太字は合計だけ。</li>
 * </ul>
 */
@Component
public class SaleStatementDocumentPdf {

    static final float CONTENT_W = PageSize.A4.getWidth() - 80f;
    private static final SolidBorder BORDER = PdfPaperStyle.BORDER;
    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("yyyy/MM/dd");
    private static final DateTimeFormatter MD = DateTimeFormatter.ofPattern("MM/dd");
    private static final DateTimeFormatter DT = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm");

    /** hasBaseline＝当社の計量の写しが在る（＝一度は直した）。無ければ ourKg は今の正味と同じで、差は「—」。changes は {@link SaleCorrectionSentences#ja} の文 */
    public record InternalSlip(Integer slipNo, BigDecimal ourKg, BigDecimal nowKg, boolean hasBaseline,
                               List<String> changes, String checkedBy, LocalDateTime checkedAt) {}

    /** 社内用の下半分。刷った時点の事実で、版には写さない */
    public record Internal(LocalDateTime asOf, List<InternalSlip> slips, BigDecimal statementTotal, int originalCount) {}

    /**
     * 刷る 1 枚。version が null＝確定前（角に「未確定」）。issuedAt＝版を作った時刻（確定前は刷った時刻）。
     * internal が null＝買主用。title は PDF の表題（「PDF として保存」の既定のファイル名の元・"/" を入れない）。
     */
    public record Paper(Snapshot snapshot, Integer version, LocalDateTime issuedAt, Internal internal, String title) {}

    public byte[] render(Paper p) {
        Content c = p.snapshot().content();
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfDocument pdfDoc = new PdfDocument(new PdfWriter(baos));
            pdfDoc.setDefaultPageSize(PageSize.A4);
            pdfDoc.getDocumentInfo().setTitle(p.title() == null ? "売上明細書" : p.title().replace("/", "／"));
            Document doc = new Document(pdfDoc, PageSize.A4);
            doc.setMargins(40, 40, 40, 40);
            PdfFont font = PdfFontUtil.loadJapaneseFont();
            PdfFont bold = PdfFontUtil.loadJapaneseBoldFont();
            doc.setFont(font);

            doc.add(titleRow(font, p));
            doc.add(PdfNameBlock.build(font, c.customerName(), CONTENT_W));
            doc.add(head(font, bold, p));
            doc.add(lines(font, c));
            doc.add(sums(font, bold, c));
            for (String note : notes(c, p.version() == null)) {
                doc.add(new Paragraph(note).setFont(font).setFontSize(8).setFontColor(PdfPaperStyle.GRAY_TEXT).setMarginTop(2f).setMarginBottom(0));
            }
            if (p.internal() != null) internal(doc, font, p, c);

            doc.close();
            return baos.toByteArray();
        } catch (Exception e) {
            throw new IllegalStateException("売上明細書PDFの生成に失敗しました: " + e.getMessage(), e);
        }
    }

    // ---- 表題（左: 社内用の札／中: 表題／右: 未確定の札） ----

    private Table titleRow(PdfFont font, Paper p) {
        Table t = new Table(UnitValue.createPercentArray(new float[]{22, 56, 22})).useAllAvailableWidth().setMarginBottom(10f);
        t.addCell(tagCell(font, p.internal() != null ? "社内用" : null, TextAlignment.LEFT));
        t.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0).setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph("売　上　明　細　書").setFont(font).setFontSize(PdfPaperStyle.FS_TITLE)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(TextAlignment.CENTER)));
        t.addCell(tagCell(font, p.version() == null ? "未確定" : null, TextAlignment.RIGHT));
        return t;
    }

    /** 札: 罫線の箱に入れた語（透かし・塗りは使わない）。語が無ければ空の枠なしセル（表題が動かない） */
    private Cell tagCell(PdfFont font, String word, TextAlignment align) {
        Cell outer = new Cell().setBorder(Border.NO_BORDER).setPadding(0).setVerticalAlignment(VerticalAlignment.MIDDLE);
        if (word == null) return outer;
        Table box = new Table(1).setHorizontalAlignment(align == TextAlignment.RIGHT
                ? com.itextpdf.layout.properties.HorizontalAlignment.RIGHT : com.itextpdf.layout.properties.HorizontalAlignment.LEFT);
        box.addCell(new Cell().setBorder(PdfPaperStyle.BORDER_OUTER).setPadding(3f).setPaddingLeft(10f).setPaddingRight(10f)
                .add(new Paragraph(word).setFont(font).setFontSize(PdfPaperStyle.FS_COMPANY).setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setTextAlignment(TextAlignment.CENTER)));
        return outer.add(box);
    }

    // ---- 左: 対象日・根拠・合計／右: 発行日・版・自社 ----

    private Table head(PdfFont font, PdfFont bold, Paper p) {
        Content c = p.snapshot().content();
        Table head = new Table(UnitValue.createPercentArray(new float[]{55, 45})).useAllAvailableWidth().setMarginBottom(10f);

        Cell left = new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingRight(12f);
        left.add(new Paragraph("対象日： " + LocalDate.parse(c.date()).format(D)).setFont(font).setFontSize(PdfPaperStyle.FS_VAL)
                .setFontColor(PdfPaperStyle.GRAY_TEXT).setMarginBottom(2f));
        // 仕切書の合計を打ってあり、当社の合計と同じ時だけ「基づく」と書く（合っていない紙に根拠を名乗らせない）
        BigDecimal st = p.snapshot().statementTotal();
        String basis = st != null && st.compareTo(c.total()) == 0
                ? "御社仕切書（合計 " + yen(st) + "）に基づく" : "下記の通りご確認ください。";
        left.add(new Paragraph(basis).setFont(font).setFontSize(PdfPaperStyle.FS_VAL)
                .setFontColor(PdfPaperStyle.GRAY_TEXT).setMarginBottom(6f));
        Table amt = new Table(UnitValue.createPercentArray(new float[]{40, 60})).useAllAvailableWidth();
        amt.addCell(new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph("合計（税込）").setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.CENTER)));
        amt.addCell(new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(PdfFontUtil.emphasize(new Paragraph(yen(c.total())).setFont(font)
                        .setFontSize(PdfPaperStyle.FS_TOTAL_VAL + 2f).setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setTextAlignment(TextAlignment.RIGHT), bold)));
        left.add(amt);
        head.addCell(left);

        Cell right = new Cell().setBorder(Border.NO_BORDER).setPadding(0);
        right.add(rightLine(font, "発行日： " + p.issuedAt().format(D)));
        right.add(rightLine(font, versionLine(p)));
        right.add(new Paragraph(" ").setFont(font).setFontSize(6));
        Issuer is = p.snapshot().issuer();
        if (is != null) {
            if (is.name() != null) {
                right.add(new Paragraph(is.name()).setFont(font).setFontSize(PdfPaperStyle.FS_COMPANY)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f));
            }
            if (is.address() != null) right.add(small(font, is.address()));
            if (is.phone() != null) right.add(small(font, "TEL " + is.phone()));
            if (is.registration() != null) right.add(small(font, "登録番号 " + is.registration()));
        }
        head.addCell(right);
        return head;
    }

    static String versionLine(Paper p) {
        if (p.version() == null) return "未確定（" + p.issuedAt().format(DT) + " 時点）";
        return p.version() <= 1 ? "第 1 版" : "第 " + p.version() + " 版（" + p.issuedAt().format(MD) + " 訂正）";
    }

    // ---- 明細 ----

    private Table lines(PdfFont font, Content c) {
        Boolean uniform = uniformTaxMode(c);
        String mark = uniform == null ? "" : uniform ? "（税込）" : "（税抜）";
        Table t = new Table(UnitValue.createPercentArray(new float[]{46, 18, 16, 20}))
                .useAllAvailableWidth().setMarginBottom(8f).setBorder(PdfPaperStyle.BORDER_OUTER);
        for (String h : new String[]{"品名", "正味", "単価" + mark, "金額" + mark}) {
            t.addHeaderCell(new Cell().setBorder(BORDER).setBorderBottom(PdfPaperStyle.BORDER_HEADER)
                    .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                    .add(new Paragraph(h).setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                            .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.CENTER)));
        }
        for (SlipPart s : c.slips()) {
            for (Line l : s.lines()) {
                boolean amountOnly = l.quantity().signum() == 0 && l.unitPrice().signum() == 0 && l.amount().signum() != 0;
                t.addCell(td(font, l.name().isEmpty() ? "—" : l.name(), TextAlignment.LEFT));
                t.addCell(td(font, amountOnly ? "—" : quantity(l), TextAlignment.RIGHT));
                t.addCell(td(font, amountOnly ? "—" : "¥" + SaleCorrectionSentences.price(l.unitPrice())
                        + (uniform == null ? (l.taxIncluded() ? "（税込）" : "（税抜）") : ""), TextAlignment.RIGHT));
                t.addCell(td(font, yen(l.amount()), TextAlignment.RIGHT));
            }
        }
        return t;
    }

    /** 全部の行が同じ税区分なら true（税込）／false（税抜）。混ざっていれば null（行ごとに書く） */
    static Boolean uniformTaxMode(Content c) {
        Boolean seen = null;
        for (SlipPart s : c.slips()) {
            for (Line l : s.lines()) {
                if (seen == null) seen = l.taxIncluded();
                else if (seen != l.taxIncluded()) return null;
            }
        }
        return seen == null ? Boolean.FALSE : seen;
    }

    static String quantity(Line l) {
        return "kg".equals(l.unit()) ? SaleCorrectionSentences.kg(l.quantity()) + " kg"
                : SaleCorrectionSentences.price(l.quantity()) + " " + l.unit();
    }

    private Table sums(PdfFont font, PdfFont bold, Content c) {
        Table sum = new Table(UnitValue.createPercentArray(new float[]{70, 30}))
                .useAllAvailableWidth().setMarginBottom(6f).setBorder(PdfPaperStyle.BORDER_OUTER);
        sum.addCell(sumLbl(font, "小計（税抜）"));
        sum.addCell(sumVal(font, null, yen(c.subtotal()), 10));
        sum.addCell(sumLbl(font, taxLabel(c)));
        sum.addCell(sumVal(font, null, yen(c.tax()), 10));
        sum.addCell(sumLbl(font, "合計（税込）"));
        sum.addCell(sumVal(font, bold, yen(c.total()), PdfPaperStyle.FS_TOTAL_VAL));
        return sum;
    }

    /** 全部の伝票が同じ税率を持つときだけ率を書く（旧い内税の伝票は率を持たない） */
    static String taxLabel(Content c) {
        BigDecimal rate = null;
        for (SlipPart s : c.slips()) {
            if (s.taxRate() == null) return "消費税";
            if (rate == null) rate = s.taxRate();
            else if (rate.compareTo(s.taxRate()) != 0) return "消費税";
        }
        return rate == null ? "消費税" : "消費税（" + rate.stripTrailingZeros().toPlainString() + "%）";
    }

    static List<String> notes(Content c, boolean unconfirmed) {
        List<String> out = new java.util.ArrayList<>();
        out.add("伝票 " + String.join("・", c.slips().stream().map(s -> "No." + (s.slipNo() == null ? "—" : s.slipNo())).toList()));
        if (unconfirmed) out.add("※ 確定前の数字です。確定すると変わることがあります。");
        return out;
    }

    // ---- 社内用の下半分 ----

    private void internal(Document doc, PdfFont font, Paper p, Content c) {
        Internal in = p.internal();
        // 買主用の部分と切り離す 1 本の線（切って渡す人が居ても、どこから下が社内かが分かる）
        doc.add(new Table(1).useAllAvailableWidth().setMarginTop(12f).setMarginBottom(4f)
                .addCell(new Cell().setBorder(Border.NO_BORDER).setBorderTop(PdfPaperStyle.BORDER_OUTER).setPadding(0).setMinHeight(0.2f)));
        doc.add(new Paragraph("社内控え（" + in.asOf().format(DT) + " 時点・買主へ渡さない）").setFont(font)
                .setFontSize(PdfPaperStyle.FS_TH).setFontColor(PdfPaperStyle.GRAY_TEXT).setMarginBottom(4f));

        Table t = new Table(UnitValue.createPercentArray(new float[]{16, 19, 19, 16, 30}))
                .useAllAvailableWidth().setMarginBottom(6f).setBorder(PdfPaperStyle.BORDER_OUTER);
        for (String h : new String[]{"伝票No.", "当社の計量", p.version() == null ? "いまの正味" : "確定の正味", "差", "確定（人・日時）"}) {
            t.addHeaderCell(new Cell().setBorder(BORDER).setBorderBottom(PdfPaperStyle.BORDER_HEADER)
                    .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                    .add(new Paragraph(h).setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                            .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.CENTER)));
        }
        for (InternalSlip s : in.slips()) {
            t.addCell(td(font, s.slipNo() == null ? "—" : String.valueOf(s.slipNo()), TextAlignment.CENTER));
            t.addCell(td(font, SaleCorrectionSentences.kg(s.ourKg()) + " kg", TextAlignment.RIGHT));
            t.addCell(td(font, SaleCorrectionSentences.kg(s.nowKg()) + " kg", TextAlignment.RIGHT));
            t.addCell(td(font, s.hasBaseline() ? signedKg(s.nowKg().subtract(s.ourKg())) : "—", TextAlignment.RIGHT));
            t.addCell(td(font, s.checkedAt() == null ? "—"
                    : (s.checkedBy() == null || s.checkedBy().isBlank() ? "" : s.checkedBy() + "  ") + s.checkedAt().format(DT), TextAlignment.CENTER));
        }
        doc.add(t);

        doc.add(new Paragraph("変更の記録（当社の計量から）").setFont(font).setFontSize(PdfPaperStyle.FS_SMALL)
                .setFontColor(PdfPaperStyle.LABEL_TEXT).setMarginBottom(1f));
        for (InternalSlip s : in.slips()) {
            String no = "No." + (s.slipNo() == null ? "—" : s.slipNo()) + "： ";
            if (!s.hasBaseline()) doc.add(note(font, no + "直していない"));
            else if (s.changes().isEmpty()) doc.add(note(font, no + "直したが、いまは当社の計量と同じ"));
            else for (String sentence : s.changes()) doc.add(note(font, no + sentence));
        }

        BigDecimal st = in.statementTotal();
        String sums = st == null
                ? "仕切書の合計： 未入力 ／ 当社の合計： " + yen(c.total())
                : "仕切書の合計： " + yen(st) + " ／ 当社の合計： " + yen(c.total()) + " ／ 差額： " + signedYen(st.subtract(c.total()));
        doc.add(new Paragraph(sums).setFont(font).setFontSize(PdfPaperStyle.FS_SMALL).setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setMarginTop(5f).setMarginBottom(1f));
        doc.add(note(font, "仕切書の原本： " + in.originalCount() + " 枚"));
    }

    // ---- 小物 ----

    static String yen(BigDecimal v) {
        long n = v == null ? 0 : v.longValue();
        return (n < 0 ? "-¥" : "¥") + String.format("%,d", Math.abs(n));
    }

    static String signedYen(BigDecimal v) {
        return v.signum() == 0 ? "¥0" : (v.signum() > 0 ? "+" : "") + yen(v);
    }

    static String signedKg(BigDecimal v) {
        return (v.signum() > 0 ? "+" : "") + SaleCorrectionSentences.kg(v) + " kg";
    }

    private Paragraph rightLine(PdfFont f, String text) {
        return new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_VAL).setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f);
    }

    private Paragraph small(PdfFont f, String text) {
        return new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_SMALL).setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f);
    }

    private Paragraph note(PdfFont f, String text) {
        return new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_SMALL).setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setMarginTop(0).setMarginBottom(1f);
    }

    private Cell td(PdfFont f, String text, TextAlignment align) {
        return new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(new Paragraph(Objects.requireNonNullElse(text, "")).setFont(f).setFontSize(PdfPaperStyle.FS_TD)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(align));
    }

    private Cell sumLbl(PdfFont f, String text) {
        return new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_TH)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.RIGHT));
    }

    /** bold を渡した時だけ太字（この紙の太字は合計だけ） */
    private Cell sumVal(PdfFont f, PdfFont bold, String text, float size) {
        Paragraph para = new Paragraph(text).setFont(f).setFontSize(size)
                .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(TextAlignment.RIGHT);
        return new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(bold == null ? para : PdfFontUtil.emphasize(para, bold));
    }
}
