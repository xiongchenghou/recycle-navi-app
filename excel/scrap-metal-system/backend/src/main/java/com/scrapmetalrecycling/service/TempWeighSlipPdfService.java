package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.colors.DeviceRgb;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.geom.Rectangle;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfPage;
import com.itextpdf.kernel.pdf.PdfViewerPreferences;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.canvas.PdfCanvas;
import com.itextpdf.layout.Canvas;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.element.Text;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.scrapmetalrecycling.dto.TempWeighSlipPayload;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * 一時計量票の紙。客に渡す「随手メモ」の定位で、朴素な単聯（A5）。
 *
 * <p>🔴 紙の内容は<b>大王が 2026-10-06 13:58 に D 窓の問答カードで選んだ「改版 第 5 版」</b>
 * （10-05 の草稿 v3.1 の「橙の斜め『仮』」「橙の見出し・免責 2 段」を更新。样張は D の artifact）:
 * 会社名（左・10pt 太）と日時（右・8pt 深灰）／太字 14pt の「一時計量票」（左）と右の「仮No.」7.5pt 灰＋番号 11pt 太黒（同じ行・下に 1.2pt の濃い線）／
 * 客先・車番は<b>1 行</b>（ラベル 8pt 灰・値 10pt・填めなかった項目は出さない）／
 * 品名・正味(kg)・単価・金額の 4 列（表頭は薄灰地・行は下辺 0.5pt の薄灰の線だけ・縦線なし・本文 10pt）／
 * <b>全行に単価がある（0 を含む）ときだけ</b>税額（9pt 灰）と合計（税込）（ラベル 9pt 太・金額 15pt 太）を右 62% に右揃え／
 * 単価が未入力の行があって合計を出さないときは、表の下に「単価が未入力の行があるため、合計は記載していません。」（8pt 灰）／
 * <b>ページ下端に固定</b>の免責 2 行（8pt 深灰・上に 0.5pt の線。<b>最後の頁</b>の下端）。
 * <b>満頁の「仮」の透かしも橙も無い（紙の色は黒と灰だけ）。</b>
 * <b>操作員・皮重・ダスト・重量引・重量計は出さない。</b>
 * 単価が空の行は単価と金額を空白で出す（0 と空は別物: 0 は「¥0」と出す）。</p>
 *
 * <p>⚠️ 「仮」の透かしを外して免責を小さくしたので、金額・客名・合計が入った紙は正式な書類に見えやすい。
 * 免責 2 行（{@link #FOOTER_1}・{@link #FOOTER_2}）は<b>外さない</b>（テストで固定）。
 * 正式伝票の版面（{@code PdfService.buildPdf}）には一切触れない。</p>
 *
 * <p>紙に出す数字は<b>冻結した内容をそのまま書く</b>（ここでは計算しない）。</p>
 */
@Service
public class TempWeighSlipPdfService {

    private static final DeviceRgb INK = new DeviceRgb(31, 41, 55);        // #1f2937 標題・罫・合計
    private static final DeviceRgb BLACK = new DeviceRgb(17, 24, 39);      // #111827 仮No. の番号・値
    private static final DeviceRgb TEXT = new DeviceRgb(55, 65, 81);       // #374151 表頭・免責
    private static final DeviceRgb SECOND = new DeviceRgb(75, 85, 99);     // #4b5563 日時・税額・注記
    private static final DeviceRgb MUTED = new DeviceRgb(107, 114, 128);   // #6b7280 ラベル
    private static final DeviceRgb RULE = new DeviceRgb(156, 163, 175);    // #9ca3af 免責の上の線
    private static final DeviceRgb LINE = new DeviceRgb(209, 213, 219);    // #d1d5db 行の下線
    private static final DeviceRgb HEAD_BG = new DeviceRgb(243, 244, 246); // #f3f4f6 表頭の地

    public static final String TITLE = "一時計量票";
    /** 大王 2026-10-06（第 5 版）。旧 2 段の免責（橙）を、この 2 行へ替えた。最後の頁の下端に固定 */
    public static final String FOOTER_1 = "※この用紙は正式な伝票・請求書・領収書ではありません。";
    public static final String FOOTER_2 = "正式な伝票をお作りする際に、この用紙をお持ちください。";
    /** 単価が空の行があって合計を出さないとき、表の下に 1 行（大王が第 5 版で選んだ新しい一句） */
    public static final String UNPRICED_NOTE = "単価が未入力の行があるため、合計は記載していません。";
    public static final String COL_NAME = "品名";
    public static final String COL_NET = "正味(kg)";
    public static final String COL_PRICE = "単価";
    public static final String COL_AMOUNT = "金額";
    public static final String TOTAL_LABEL = "合計（税込）";

    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy/M/d H:mm");
    private static final float MARGIN = 28f;
    /** 免責を置く下端の帯の高さ。本文はこの帯に入らない（どの頁も、免責の上で止まる） */
    private static final float FOOTER_ZONE = 76f;
    private static final float FOOTER_HEIGHT = 42f;

    private final CompanySettingsService companySettingsService;

    public TempWeighSlipPdfService(CompanySettingsService companySettingsService) {
        this.companySettingsService = companySettingsService;
    }

    public byte[] render(int tempNo, TempWeighSlipPayload payload, LocalDateTime issuedAt) {
        return render(tempNo, payload, issuedAt, companySettingsService.get());
    }

    byte[] render(int tempNo, TempWeighSlipPayload payload, LocalDateTime issuedAt, CompanySettings cs) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PdfDocument pdf = new PdfDocument(new PdfWriter(out));
            pdf.getDocumentInfo().setTitle(TITLE + " " + TempWeighSlipService.label(tempNo));
            // 原寸印刷（Chrome は無視するが害はない。正式伝票と同じ作法）
            pdf.getCatalog().setViewerPreferences(new PdfViewerPreferences()
                    .setPrintScaling(PdfViewerPreferences.PdfViewerPreferencesConstants.NONE));
            PageSize size = PageSize.A5;
            PdfFont font = loadFont("/fonts/NotoSansCJKjp-Regular.otf");
            PdfFont bold = loadFont("/fonts/NotoSansCJKjp-Bold.otf");
            PdfFont strong = bold == null ? font : bold;

            // 🔴 内容が 1 頁に収まらないときは<b>次の頁へ流す</b>（以前の固定枠は溢れた分を黙って捨てていた）。
            // 下端は免責の帯を空けて止める。行数の上限と字の大きさで通常は 1 頁に収める
            // 頁を後から開いて免責・頁番号を描くので、組版中に頁を書き出さない（immediateFlush=false）
            try (Document doc = new Document(pdf, size, false)) {
                doc.setMargins(MARGIN, MARGIN, FOOTER_ZONE, MARGIN);
                doc.setFont(font);
                int rows = payload.items().size();
                float rowSize = rows <= 7 ? 10f : 9f;
                float rowPad = rows <= 7 ? 4.2f : 3f;

                String company = cs == null || cs.getCompanyName() == null ? "" : cs.getCompanyName();
                // 会社名（左・10pt 太）と日時（右・8pt 深灰）
                Table head = new Table(UnitValue.createPercentArray(new float[]{60, 40})).useAllAvailableWidth();
                head.addCell(plain(new Paragraph(company).setFont(strong).setFontSize(10).setFontColor(BLACK), TextAlignment.LEFT));
                head.addCell(plain(new Paragraph(DATE_TIME.format(issuedAt)).setFontSize(8).setFontColor(SECOND), TextAlignment.RIGHT));
                doc.add(head);

                // 標題行: 左に 14pt 太の「一時計量票」、右に「仮No.」7.5pt 灰＋番号 11pt 太黒。下に 1.2pt の濃い線
                Table title = new Table(UnitValue.createPercentArray(new float[]{60, 40})).useAllAvailableWidth().setMarginTop(9);
                Cell left = plain(new Paragraph(TITLE).setFont(strong).setFontSize(14).setFontColor(INK).setCharacterSpacing(0.8f),
                        TextAlignment.LEFT);
                Paragraph no = new Paragraph().setTextAlignment(TextAlignment.RIGHT);
                no.add(new Text("仮No. ").setFontSize(7.5f).setFontColor(MUTED));
                no.add(new Text(String.format("%04d", tempNo)).setFont(strong).setFontSize(11).setFontColor(BLACK));
                Cell right = plain(no, TextAlignment.RIGHT);
                for (Cell c : new Cell[]{left, right}) {
                    c.setBorderBottom(new SolidBorder(INK, 1.2f)).setPaddingBottom(5);
                }
                title.addCell(left);
                title.addCell(right);
                doc.add(title);

                // 客先・車番は 1 行（填めた項目だけ。空欄は出さない）
                if (payload.customerName() != null || payload.plateNo() != null) {
                    Paragraph who = new Paragraph().setMarginTop(6).setMarginBottom(0);
                    if (payload.customerName() != null) {
                        who.add(new Text("客先　").setFontSize(8).setFontColor(MUTED));
                        who.add(new Text(payload.customerName()).setFontSize(10).setFontColor(BLACK));
                    }
                    if (payload.customerName() != null && payload.plateNo() != null) who.add(new Text("　　　"));
                    if (payload.plateNo() != null) {
                        who.add(new Text("車番　").setFontSize(8).setFontColor(MUTED));
                        who.add(new Text(payload.plateNo()).setFontSize(10).setFontColor(BLACK));
                    }
                    doc.add(who);
                }

                // 明細: 表頭は薄灰地・7.5pt。行は下辺 0.5pt の薄灰の線だけ（縦線なし）
                Table table = new Table(UnitValue.createPercentArray(new float[]{34, 24, 20, 22}))
                        .useAllAvailableWidth().setMarginTop(8);
                table.addHeaderCell(headCell(COL_NAME, false));
                table.addHeaderCell(headCell(COL_NET, true));
                table.addHeaderCell(headCell(COL_PRICE, true));
                table.addHeaderCell(headCell(COL_AMOUNT, true));
                DecimalFormat weight = new DecimalFormat("#,##0.0#", DecimalFormatSymbols.getInstance(Locale.JAPAN));
                for (TempWeighSlipPayload.Item it : payload.items()) {
                    table.addCell(bodyCell(it.productName(), false, rowSize, rowPad));
                    table.addCell(bodyCell(weight.format(it.netWeight()), true, rowSize, rowPad));
                    // 空の単価・金額は空白（0 は「¥0」と出る。空と 0 は別物）
                    table.addCell(bodyCell(it.unitPrice() == null ? "" : yen(it.unitPrice(), 2), true, rowSize, rowPad));
                    table.addCell(bodyCell(it.amount() == null ? "" : yen(it.amount(), 0), true, rowSize, rowPad));
                }
                doc.add(table);

                if (payload.priceComplete()) {
                    // 税額・合計は「全行に単価がある（0 を含む）」ときだけ。右 62% に右揃え
                    Table totals = new Table(UnitValue.createPercentArray(new float[]{38, 34, 28})).useAllAvailableWidth().setMarginTop(6);
                    totals.addCell(blank());
                    totals.addCell(totalCell(taxLabel(payload), false, 9f, SECOND, TextAlignment.LEFT, false));
                    totals.addCell(totalCell(yen(payload.taxAmount(), 0), false, 9f, SECOND, TextAlignment.RIGHT, false));
                    totals.addCell(blank());
                    totals.addCell(totalCell(TOTAL_LABEL, true, 9f, INK, TextAlignment.LEFT, true));
                    totals.addCell(totalCell(yen(payload.totalAmount(), 0), true, 15f, INK, TextAlignment.RIGHT, true));
                    doc.add(totals);
                } else {
                    // 合計を出さない理由（客が「なぜ合計が無いのか」と迷わない）
                    doc.add(new Paragraph(UNPRICED_NOTE).setFontSize(8).setFontColor(SECOND).setMarginTop(6).setMarginBottom(0));
                }

                // 免責 2 行は<b>どの頁も</b>下端に固定（頁だけ持ち出しても正式な伝票に見えない）。
                // 2 頁以上のときだけ、免責線の右に頁番号「1/2」（8pt 灰・単頁は印字しない）
                doc.flush(); // 本文を頁へ描き終えてから、免責・頁番号を後ろに足す（描画順は本文が先）
                int pages = pdf.getNumberOfPages();
                for (int n = 1; n <= pages; n++) {
                    PdfPage page = pdf.getPage(n);
                    Rectangle area = new Rectangle(MARGIN, MARGIN - 6, size.getWidth() - 2 * MARGIN, FOOTER_HEIGHT);
                    try (Canvas footer = new Canvas(new PdfCanvas(page), area)) {
                        footer.setFont(font);
                        footer.add(new Paragraph(FOOTER_1).setFontSize(8).setFontColor(TEXT).setMultipliedLeading(1.4f)
                                .setBorderTop(new SolidBorder(RULE, 0.5f)).setPaddingTop(4).setMarginTop(0).setMarginBottom(0));
                        footer.add(new Paragraph(FOOTER_2).setFontSize(8).setFontColor(TEXT).setMultipliedLeading(1.4f)
                                .setMarginTop(0).setMarginBottom(0));
                    }
                    if (pages > 1 && n > 1) {
                        // 続きの頁だけ上端に記録の手掛かり（頁だけ持ち出しても仮No. が分かる）
                        Rectangle topArea = new Rectangle(MARGIN, size.getHeight() - MARGIN + 6, size.getWidth() - 2 * MARGIN, 14);
                        try (Canvas top = new Canvas(new PdfCanvas(page), topArea)) {
                            top.setFont(font);
                            top.add(new Paragraph(continuationLabel(tempNo)).setFontSize(8).setFontColor(MUTED).setMargin(0));
                        }
                    }
                    if (pages > 1) {
                        Rectangle numberArea = new Rectangle(MARGIN, MARGIN - 6 + FOOTER_HEIGHT - 15,
                                size.getWidth() - 2 * MARGIN, 12);
                        try (Canvas number = new Canvas(new PdfCanvas(page), numberArea)) {
                            number.setFont(font);
                            number.add(new Paragraph(pageLabel(n, pages)).setFontSize(8).setFontColor(MUTED)
                                    .setTextAlignment(TextAlignment.RIGHT).setMargin(0));
                        }
                    }
                }
            }
            return out.toByteArray();
        } catch (Exception e) {
            throw new IllegalStateException("一時計量票の PDF を作れませんでした", e);
        }
    }

    /** 続きの頁の上端の一行（「一時計量票（続き）　仮No. 0042」） */
    static String continuationLabel(int tempNo) {
        return TITLE + "（続き）　仮No. " + String.format("%04d", tempNo);
    }

    /** 頁番号の文字列（「1/2」）。単頁では呼ばない */
    static String pageLabel(int page, int pages) {
        return page + "/" + pages;
    }

    /** 税額の見出し。仕入と販売の税込入力は「内税」、販売の税抜入力は「（税率%）」 */
    static String taxLabel(TempWeighSlipPayload p) {
        boolean inclusive = "PURCHASE".equals(p.slipType()) || "INCL".equals(p.salePriceTaxMode());
        if (inclusive) return "税額（内税）";
        return "税額（" + p.taxRate().stripTrailingZeros().toPlainString() + "%）";
    }

    /** 円。負の額は「¥-1,234」（正式伝票と同じ書き方）。小数は {@code maxFraction} 桁まで・末尾の 0 は落とす */
    static String yen(BigDecimal v, int maxFraction) {
        DecimalFormat f = new DecimalFormat("#,##0" + (maxFraction > 0 ? "." + "#".repeat(maxFraction) : ""),
                DecimalFormatSymbols.getInstance(Locale.JAPAN));
        return "¥" + f.format(v);
    }

    private static Cell plain(Paragraph p, TextAlignment align) {
        return new Cell().add(p.setTextAlignment(align)).setBorder(Border.NO_BORDER).setPadding(0);
    }

    private static Cell blank() {
        return new Cell().setBorder(Border.NO_BORDER).setPadding(0);
    }

    /** 税額・合計の 1 マス。合計の行は上に 1.2pt の濃い線（ラベルと金額の 2 マスで 1 本に見える） */
    private static Cell totalCell(String text, boolean strongText, float size, DeviceRgb color, TextAlignment align, boolean topRule) {
        Paragraph p = new Paragraph(text).setFontSize(size).setFontColor(color).setMultipliedLeading(1.0f);
        if (strongText) p.setBold();
        Cell c = new Cell().add(p).setBorder(Border.NO_BORDER).setTextAlignment(align)
                .setPaddingLeft(4).setPaddingRight(4).setPaddingTop(topRule ? 3 : 2).setPaddingBottom(topRule ? 0 : 2);
        if (topRule) c.setBorderTop(new SolidBorder(INK, 1.2f));
        // 合計の行はラベルと大きな金額の下辺をそろえる（D の指摘: ラベルが上に貼り付いていた）
        c.setVerticalAlignment(com.itextpdf.layout.properties.VerticalAlignment.BOTTOM);
        return c;
    }

    private static Cell headCell(String text, boolean right) {
        Cell c = new Cell().add(new Paragraph(text).setFontSize(7.5f).setFontColor(TEXT).setBold().setMultipliedLeading(1.0f))
                .setBorder(Border.NO_BORDER).setBorderBottom(new SolidBorder(MUTED, 0.8f))
                .setBackgroundColor(HEAD_BG).setPaddingTop(3).setPaddingBottom(3).setPaddingLeft(4).setPaddingRight(4);
        if (right) c.setTextAlignment(TextAlignment.RIGHT);
        return c;
    }

    private static Cell bodyCell(String text, boolean right, float size, float pad) {
        Cell c = new Cell().add(new Paragraph(text).setFontSize(size).setFontColor(BLACK).setMultipliedLeading(1.0f))
                .setBorder(Border.NO_BORDER).setBorderBottom(new SolidBorder(LINE, 0.5f))
                .setPaddingTop(pad).setPaddingBottom(pad).setPaddingLeft(4).setPaddingRight(4)
                // 1 行（品名の折り返しを含む）を頁の境で割らない。入らなければ行ごと次の頁へ
                .setKeepTogether(true);
        if (right) c.setTextAlignment(TextAlignment.RIGHT);
        return c;
    }

    private static PdfFont loadFont(String resource) {
        try (var in = TempWeighSlipPdfService.class.getResourceAsStream(resource)) {
            if (in == null) return null;
            return PdfFontFactory.createFont(in.readAllBytes(), "Identity-H");
        } catch (Exception e) {
            return null;
        }
    }
}
