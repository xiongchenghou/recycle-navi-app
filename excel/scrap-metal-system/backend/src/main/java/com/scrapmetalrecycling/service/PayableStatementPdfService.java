package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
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
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.itextpdf.io.image.ImageData;
import com.itextpdf.io.image.ImageDataFactory;
import com.itextpdf.layout.element.Div;
import com.itextpdf.layout.element.Image;
import com.scrapmetalrecycling.util.PdfFontUtil;
import com.scrapmetalrecycling.util.PdfNameBlock;
import com.scrapmetalrecycling.util.PdfPaperStyle;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * 支払明細書 PDF — 月結の取引先へ「今回いくら振り込むか」を示す一枚。
 *
 * <p><b>請求書（InvoicePdfService）との違い</b>: あちらは<b>こちらが受け取る</b>売掛金の請求。
 * こちらは<b>こちらが支払う</b>買掛金の明細で、向きが逆。相手から見れば
 * 「あなたに払う分の内訳」なので、金額の根拠になった伝票を1枚ずつ並べる。</p>
 *
 * <p>オーナー運用（2026-08-02 確認）:
 * <ul>
 *   <li>締めは月末、支払は<b>翌月1日に一括</b></li>
 *   <li>支払は<b>銀行振込</b>。振込手数料は<b>当方負担</b>なので、
 *       相手に渡すこの明細の金額＝実際に着金する金額になる</li>
 *   <li>一部だけ払う運用は無い（必ず全額）</li>
 * </ul>
 * したがってこの明細に「一部支払」の欄は作らない。もし支払済が混ざっていたら
 * 想定外なので、金額欄に残高を出しつつ請求額との差を明示する。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class PayableStatementPdfService {

    private final PurchasePayableMapper payableMapper;
    private final SlipMapper slipMapper;
    private final CustomerMapper customerMapper;
    private final CompanySettingsService companySettingsService;

    // ⚠️ 寸法・色は PdfPaperStyle（会社の紙の共通の物差し）へ寄せた。
    //    以前はこの紙だけ線 0.7・表頭の灰色 238 で、伝票(0.4 / 240)とも請求書(0.7 / 235,238,242)とも
    //    違っていた。2枚並べると同じ会社の紙に見えない状態だった。
    private static final SolidBorder BORDER = PdfPaperStyle.BORDER;
    /** A4 から左右 40pt の余白を引いた、本文に使える幅 */
    private static final float CONTENT_W = PageSize.A4.getWidth() - 80f;
    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("yyyy/MM/dd");
    // PDFのTitleメタデータ用。"/"はファイル名扱いされたとき困るので使わない(PdfService/伝票の規則と揃える)
    private static final DateTimeFormatter TITLE_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    /** 一覧に出す1行（伝票1枚） */
    public record StatementLine(Integer slipNo, LocalDate slipDate, BigDecimal amount,
                                BigDecimal paid, BigDecimal remaining) {}

    /** 明細書1枚ぶんの中身（PDF に落とす前の状態。テストはここを見る） */
    public record Statement(String customerName, String invoiceRegistration,
                            LocalDate dueDate, List<StatementLine> lines) {
        public BigDecimal total() { return sum(StatementLine::amount); }
        public BigDecimal paidTotal() { return sum(StatementLine::paid); }
        /** 実際に振り込む額 */
        public BigDecimal payTotal() { return total().subtract(paidTotal()); }
        private BigDecimal sum(java.util.function.Function<StatementLine, BigDecimal> f) {
            return lines.stream().map(f).reduce(BigDecimal.ZERO, BigDecimal::add);
        }
    }

    /**
     * 取引先 × 支払期日 の支払明細書を作る。
     *
     * @param customerId 取引先
     * @param dueDate    支払期日（この期日ぶんだけを載せる。月ごとの締めが混ざらないため）
     */
    public byte[] generate(Long customerId, LocalDate dueDate) {
        Statement st = collect(customerId, dueDate);
        return buildPdf(st.customerName(), st.invoiceRegistration(), st.dueDate(), st.lines(), companySettingsService.get());
    }

    /**
     * 紙に載せる中身を集める。PDF 化と分けてあるのは、
     * 「何を載せ、何を落としたか」がこの紙の本体だから。
     */
    public Statement collect(Long customerId, LocalDate dueDate) {
        LambdaQueryWrapper<PurchasePayable> qw = new LambdaQueryWrapper<PurchasePayable>()
                .eq(PurchasePayable::getCustomerId, customerId)
                .eq(PurchasePayable::getDueDate, dueDate)
                .ne(PurchasePayable::getStatus, "CANCELLED");
        List<PurchasePayable> payables = payableMapper.selectList(qw);
        if (payables.isEmpty()) {
            throw new com.scrapmetalrecycling.config.ResourceNotFoundException(
                    "この取引先・支払期日の買掛金がありません（顧客ID " + customerId + " / 期日 " + dueDate + "）");
        }

        // 伝票日を出すために元伝票を引く。作廃済みは明細から落とす —
        // 相手に渡す紙に「取り消した取引」を載せると、そのまま請求されかねない。
        List<Long> slipIds = payables.stream()
                .map(PurchasePayable::getSlipId).filter(java.util.Objects::nonNull).distinct().toList();
        Map<Long, Slip> slips = slipIds.isEmpty() ? Map.of()
                : slipMapper.selectBatchIds(slipIds).stream()
                        .collect(Collectors.toMap(Slip::getId, s -> s));

        List<StatementLine> lines = new ArrayList<>();
        for (PurchasePayable p : payables) {
            Slip s = p.getSlipId() != null ? slips.get(p.getSlipId()) : null;
            if (s != null && "VOID".equals(s.getStatus())) {
                log.warn("支払明細書: 作廃済み伝票 No.{} を明細から除外しました（顧客ID {}）",
                        s.getSlipNo(), customerId);
                continue;
            }
            BigDecimal paid = p.getPaidAmount() != null ? p.getPaidAmount() : BigDecimal.ZERO;
            lines.add(new StatementLine(
                    s != null ? s.getSlipNo() : null,
                    s != null && s.getTransactionDate() != null ? s.getTransactionDate().toLocalDate() : null,
                    nz(p.getAmount()), paid, nz(p.getAmount()).subtract(paid)));
        }
        lines.sort(Comparator.comparing(l -> l.slipNo() == null ? Integer.MAX_VALUE : l.slipNo()));

        Customer customer = customerMapper.selectById(customerId);
        String customerName = customer != null ? customer.getName()
                : payables.get(0).getCustomerName();
        // インボイス制度では、買手が作る仕入明細書に<b>売手の登録番号</b>の記載が要る。
        // 以前は番号が顧客名の一部として書かれていて偶然印字されていた（V35 で列へ移した）。
        // 🔴 国税庁で登録が無いと確かめた番号（VERIFIED_NOT_FOUND）は刷らない（伝票の宛名と同じ・大王 2026-10-23）
        // 個人事業主（明示の区分）は国税庁に無くても刷る（裁定 158〔仮番〕）
        String registration = customer == null
                || InvoiceRegistrationNormalizer.notFoundApplies(customer.getInvoiceRegistrationStatus(), customer.getCustomerKind())
                ? null : customer.getInvoiceRegistration();
        return new Statement(customerName, registration, dueDate, lines);
    }

    // package-private: 版面の守衛と見本生成が DB を経由せず直接呼ぶため
    // （ShipmentPdfService.buildPdf も同じ理由で package-private）
    byte[] buildPdf(String customerName, String invoiceRegistration, LocalDate dueDate,
                    List<StatementLine> lines, CompanySettings cs) {
        BigDecimal total = lines.stream().map(StatementLine::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal paidTotal = lines.stream().map(StatementLine::paid)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal payTotal = total.subtract(paidTotal);

        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfDocument pdfDoc = new PdfDocument(new PdfWriter(baos));
            pdfDoc.setDefaultPageSize(PageSize.A4);
            // PDFのTitleメタデータ。印刷ダイアログで「PDFとして保存」した際の既定ファイル名の元になる
            // (仕入伝票と同じ理由。2026-08-24 大王の指摘で仕入伝票側を直したのに合わせて足した)
            pdfDoc.getDocumentInfo().setTitle("支払明細書_" + customerName + "_" + dueDate.format(TITLE_DATE_FMT));
            Document doc = new Document(pdfDoc, PageSize.A4);
            doc.setMargins(40, 40, 40, 40);
            PdfFont font = PdfFontUtil.loadJapaneseFont();
            PdfFont bold = PdfFontUtil.loadJapaneseBoldFont();
            doc.setFont(font);

            doc.add(new Paragraph("支　払　明　細　書").setFont(font).setFontSize(PdfPaperStyle.FS_TITLE)
                    .setFontColor(PdfPaperStyle.GRAY_TEXT)
                    .setTextAlignment(TextAlignment.CENTER).setMarginBottom(10f));

            // ---- 宛名（相手の会社名）----
            // ⚠️ 以前は下の head 表の 55% 列（約283pt）の中に 13pt で入れていたので、
            //    長い会社名が**折り返して2行**になっていた。大王が伝票で指摘した
            //    「名前が小さい・表に貼り付く」と同じ症状がこの紙にも残っていた。
            //    A4 全幅なら最長級の実顧客名でも 16pt のまま 1 行に入る（実測 約484pt < 515pt）。
            doc.add(PdfNameBlock.build(font, customerName, CONTENT_W));
            // ⚠️ 登録番号は宛名のすぐ下に置く — インボイス制度上、仕入明細書は
            //    売手（相手）を特定できる必要があるため、名前から離してはいけない。
            if (invoiceRegistration != null && !invoiceRegistration.isBlank()) {
                doc.add(new Paragraph("登録番号：" + invoiceRegistration).setFont(font)
                        .setFontSize(PdfPaperStyle.FS_SMALL).setFontColor(PdfPaperStyle.LABEL_TEXT)
                        .setMarginTop(0).setMarginBottom(8f));
            }

            // 相手・当方・金額
            Table head = new Table(UnitValue.createPercentArray(new float[]{55, 45}))
                    .useAllAvailableWidth().setMarginBottom(10f);

            // 右の発行者ブロックと突き当たらないよう、左の柱に余白を持たせる
            Cell left = new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingRight(12f);
            left.add(new Paragraph("下記の通りお支払いいたします。").setFont(font)
                    .setFontSize(PdfPaperStyle.FS_VAL).setFontColor(PdfPaperStyle.GRAY_TEXT)
                    .setMarginBottom(6f));
            Table amt = new Table(UnitValue.createPercentArray(new float[]{40, 60})).useAllAvailableWidth();
            amt.addCell(new Cell().setBorder(BORDER)
                    .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                    .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                    .setVerticalAlignment(VerticalAlignment.MIDDLE)
                    .add(new Paragraph("お支払金額").setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                            .setFontColor(PdfPaperStyle.LABEL_TEXT)
                            .setTextAlignment(TextAlignment.CENTER)));
            // ⚠️ 太字はこの紙で「いくら払うか」だけに使う。伝票も40要素中5つだけに絞っており、
            //    増やすと太字が意味を失う。実フォントが無ければ合成ボールドへ降格する
            amt.addCell(new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                    .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                    .setVerticalAlignment(VerticalAlignment.MIDDLE)
                    .add(PdfFontUtil.emphasize(
                            new Paragraph("¥" + fAmt(payTotal) + " （税込）").setFont(font)
                                    .setFontSize(PdfPaperStyle.FS_TOTAL_VAL + 2f)
                                    .setFontColor(PdfPaperStyle.GRAY_TEXT)
                                    .setTextAlignment(TextAlignment.RIGHT), bold)));
            left.add(amt);
            head.addCell(left);

            Cell right = new Cell().setBorder(Border.NO_BORDER).setPadding(0);
            right.add(line(font, "支払期日", dueDate != null ? dueDate.format(D) : "-"));
            right.add(line(font, "発行日", LocalDate.now().format(D)));
            right.add(new Paragraph(" ").setFont(font).setFontSize(6));
            if (cs != null) {
                // ⚠️ この行だけ寄せの指定が無く**左寄せ**だった（同じ枠の他の行は全部右寄せ）。
                //    左の「お支払金額」の箱と隣り合って隙間ゼロに見えていた（見本で発覚）。
                right.add(new Paragraph(nn(cs.getCompanyName())).setFont(font)
                        .setFontSize(PdfPaperStyle.FS_COMPANY).setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f));
                if (notBlank(cs.getAddress())) right.add(small(font, nn(cs.getAddress())));
                if (notBlank(cs.getPhone())) right.add(small(font, "TEL " + nn(cs.getPhone())));
                if (notBlank(cs.getRegistrationNumber()))
                    right.add(small(font, "登録番号 " + nn(cs.getRegistrationNumber())));
            }
            // ---- 会社印 ----
            // ⚠️ 4枚の紙のうち、この1枚だけ印が無かった（大王裁定 2026-08-18「要加」）。
            //    供給業者へ「あなたにいくら払う」と渡す紙なので押印が要る。
            // ⚠️ **絶対座標を使わない**。伝票は 99mm 区画に座標で押しているが、この紙は流し込みで
            //    会社情報の行数が変われば位置が動く。座標で打つと文字の上に重なる
            //    （伝票が実際に踏んだ事故）。発行者ブロックの直下へ普通の要素として流す。
            // ⚠️ **透明度を持ち込まない**。setOpacity は書かない（/ExtGState が出る）。
            //    loadStampData が PdfService.flattenStamp を通してアルファを白へ焼くので /SMask も出ない。
            //    これを破ると印刷時に頁全体がビットマップ化する（4年来の事故の原因）。
            ImageData stamp = loadStampData(cs);
            if (stamp != null) {
                right.add(new Paragraph()
                        .add(new Image(stamp).scaleToFit(PdfPaperStyle.STAMP_SIZE, PdfPaperStyle.STAMP_SIZE))
                        .setTextAlignment(TextAlignment.RIGHT)
                        .setMarginTop(3f).setMarginBottom(0));
            }
            head.addCell(right);
            doc.add(head);

            // 明細
            Table t = new Table(UnitValue.createPercentArray(new float[]{18, 22, 30, 30}))
                    .useAllAvailableWidth().setMarginBottom(8f).setBorder(PdfPaperStyle.BORDER_OUTER);
            for (String h : new String[]{"No.", "伝票番号", "取引日", "金額（税込）"}) {
                t.addHeaderCell(new Cell().setBorder(BORDER).setBorderBottom(PdfPaperStyle.BORDER_HEADER)
                        .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                        .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                        .add(new Paragraph(h).setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                                .setFontColor(PdfPaperStyle.LABEL_TEXT)
                                .setTextAlignment(TextAlignment.CENTER)));
            }
            int i = 1;
            for (StatementLine l : lines) {
                t.addCell(td(font, String.valueOf(i++), TextAlignment.CENTER));
                t.addCell(td(font, l.slipNo() != null ? String.valueOf(l.slipNo()) : "-", TextAlignment.CENTER));
                t.addCell(td(font, l.slipDate() != null ? l.slipDate().format(D) : "-", TextAlignment.CENTER));
                t.addCell(td(font, "¥" + fAmt(l.amount()), TextAlignment.RIGHT));
            }
            doc.add(t);

            // 合計
            Table sum = new Table(UnitValue.createPercentArray(new float[]{70, 30}))
                    .useAllAvailableWidth().setMarginBottom(10f).setBorder(PdfPaperStyle.BORDER_OUTER);
            sum.addCell(sumLbl(font, "件数"));
            sum.addCell(sumVal(font, lines.size() + " 件", 10));
            sum.addCell(sumLbl(font, "合計金額"));
            sum.addCell(sumVal(font, "¥" + fAmt(total), 10));
            // 通常は 0。0 でないときだけ出す — 「一部だけ払う運用は無い」ため、
            // 出ていること自体が確認の合図になる
            if (paidTotal.signum() != 0) {
                sum.addCell(sumLbl(font, "支払済"));
                sum.addCell(sumVal(font, "-¥" + fAmt(paidTotal), 10));
            }
            sum.addCell(sumLbl(font, "お支払金額"));
            sum.addCell(sumValBold(font, bold, "¥" + fAmt(payTotal), PdfPaperStyle.FS_TOTAL_VAL));
            doc.add(sum);

            doc.add(new Paragraph("※ お振込手数料は当方が負担いたします。")
                    .setFont(font).setFontSize(8).setMarginTop(4f));
            doc.add(new Paragraph("※ 内容にご不明な点がございましたら、お手数ですがご連絡ください。")
                    .setFont(font).setFontSize(8));

            doc.close();
            return baos.toByteArray();
        } catch (Exception e) {
            throw new IllegalStateException("支払明細書PDFの生成に失敗しました: " + e.getMessage(), e);
        }
    }

    // ---- 小物 ----
    private static BigDecimal nz(BigDecimal v) { return v != null ? v : BigDecimal.ZERO; }
    private static String nn(String v) { return v != null ? v : ""; }
    private static boolean notBlank(String v) { return v != null && !v.isBlank(); }
    private static String fAmt(BigDecimal v) { return String.format("%,d", nz(v).longValue()); }

    private Paragraph line(PdfFont f, String label, String value) {
        return new Paragraph(label + "： " + value).setFont(f).setFontSize(PdfPaperStyle.FS_VAL)
                .setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f);
    }
    private Paragraph small(PdfFont f, String text) {
        // ⚠️ 伝票の 6.5pt は写さない。あちらは 99mm に押し込むための限界値で、
        //    PdfService 自身が「5.5pt は印刷の可読限界を割っていた」と書いている。
        //    縦の余裕がある紙でわざわざ読みにくくする理由が無い。
        return new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_SMALL)
                .setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setTextAlignment(TextAlignment.RIGHT).setMarginBottom(1f);
    }
    private Cell td(PdfFont f, String text, TextAlignment align) {
        return new Cell().setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_TD)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(align));
    }
    private Cell sumLbl(PdfFont f, String text) {
        return new Cell().setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(new Paragraph(text).setFont(f).setFontSize(PdfPaperStyle.FS_TH)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.RIGHT));
    }
    private Cell sumVal(PdfFont f, String text, float size) {
        return new Cell().setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(new Paragraph(text).setFont(f).setFontSize(size)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT).setTextAlignment(TextAlignment.RIGHT));
    }
    /** 合計欄の「お支払金額」だけ太字にする版 */
    private Cell sumValBold(PdfFont f, PdfFont bold, String text, float size) {
        return new Cell().setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y).setPaddingLeft(PdfPaperStyle.CELL_PAD_X)
                .setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .add(PdfFontUtil.emphasize(new Paragraph(text).setFont(f).setFontSize(size)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setTextAlignment(TextAlignment.RIGHT), bold));
    }

    /**
     * 会社印を読み、透明度を焼き込んだ不透明画像にする。
     *
     * <p>⚠️ <b>{@code PdfService.flattenStamp} を必ず通す。</b> あれが PNG のアルファを白へ焼き、
     * PDF に {@code /SMask} を作らせない唯一の関門。透明構造が1つでも入ると
     * Chrome が印刷時に<b>頁全体をビットマップ化</b>し、文字までぼやける
     * （4年間「Web の印刷はぼやける」と言われ続けた原因）。<b>自前実装は絶対にしない。</b></p>
     */
    private ImageData loadStampData(CompanySettings cs) {
        if (cs == null || cs.getStampImage() == null || cs.getStampImage().isBlank()) return null;
        try {
            String base64 = cs.getStampImage().contains(",")
                    ? cs.getStampImage().substring(cs.getStampImage().indexOf(",") + 1)
                    : cs.getStampImage();
            return ImageDataFactory.create(PdfService.flattenStamp(java.util.Base64.getDecoder().decode(base64)));
        } catch (Exception e) {
            log.warn("会社印の読み込みに失敗したので印無しで出す: {}", e.getMessage());
            return null;
        }
    }
}
