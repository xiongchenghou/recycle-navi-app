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
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.ShipmentItem;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.PdfFontUtil;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import com.itextpdf.io.image.ImageData;
import com.itextpdf.io.image.ImageDataFactory;
import com.itextpdf.layout.element.Image;
import com.scrapmetalrecycling.util.PdfNameBlock;
import com.scrapmetalrecycling.util.PdfPaperStyle;
import java.util.TreeMap;
import java.util.stream.Collectors;

/**
 * 請求書PDF生成サービス（流し込み。⚠️ <b>1ページに縛るコードは無い</b>）
 *
 * ⚠️ 以前ここに「A4 1ページ」と書いてあったが、明細のループに件数の上限は無く、
 *    溢れれば iText が2頁目を作る。<b>それが正しい振る舞い</b>（1枚に縛れば明細を捨てる紙になる）。
 *    記述のほうが誤りだったので直した。
 *
 * レイアウト:
 *   ヘッダー「請 求 書」/ 請求書番号・発行日・支払期日
 *   販売者ブロック: CompanySettings（会社名・住所・電話・登録番号=インボイス）
 *   顧客名「〇〇 御中」+ ご請求金額
 *   明細テーブル: 紐付く出荷（出荷日・出荷番号・品目概要・税抜金額）
 *   合計ブロック: 小計 / 消費税（実際の税率） / 合計
 *                 複数税率が混在する請求書は税率ごとに区分して記載（インボイス制度）
 *   備考
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class InvoicePdfService {

    private final InvoiceMapper invoiceMapper;
    private final ShipmentMapper shipmentMapper;
    private final ShipmentItemMapper shipmentItemMapper;
    private final SlipMapper slipMapper;
    private final CompanySettingsService companySettingsService;

    // ⚠️ 寸法・色は PdfPaperStyle（会社の紙の共通の物差し）へ寄せた。
    //    以前はこの紙だけ表頭の地色が (235,238,242) で**青みがかっていた**
    //    （伝票と支払明細書は無彩色）。2枚並べると同じ会社の紙に見えない。
    private static final SolidBorder BORDER = PdfPaperStyle.BORDER;

    private static final float FS_TITLE = PdfPaperStyle.FS_TITLE;
    private static final float FS_COMPANY = PdfPaperStyle.FS_COMPANY;
    private static final float FS_INFO = PdfPaperStyle.FS_SMALL;
    private static final float FS_LBL = PdfPaperStyle.FS_LBL;
    private static final float FS_VAL = PdfPaperStyle.FS_VAL;
    private static final float FS_TH = PdfPaperStyle.FS_TH;
    private static final float FS_TD = PdfPaperStyle.FS_TD;
    private static final float FS_TOTAL_LBL = 10f;   // この紙の合計表はラベルと値が横並びの本物の表
    private static final float FS_TOTAL_VAL = PdfPaperStyle.FS_TOTAL_VAL;
    private static final float FS_GRAND = PdfPaperStyle.FS_TOTAL_VAL + 2f;
    /** A4 から左右 40pt の余白を引いた、本文に使える幅 */
    private static final float CONTENT_W = PageSize.A4.getWidth() - 80f;

    // ⚠️ 以前はこの紙の中に日付が2書式あった（見出しは yyyy年MM月dd日、明細の出荷日だけ
    //    LocalDate.toString() の ISO 形式 2026-07-15）。会社の紙で書式を1つに揃える。
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyy/MM/dd");
    // PDFのTitleメタデータ用。"/"はファイル名扱いされたとき困るので使わない(PdfService/伝票の規則と揃える)
    private static final DateTimeFormatter TITLE_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    public byte[] generateInvoicePdf(Long invoiceId) {
        Invoice invoice = invoiceMapper.selectById(invoiceId);
        if (invoice == null) {
            throw new ResourceNotFoundException("請求書が見つかりません: " + invoiceId);
        }

        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.eq(Shipment::getInvoiceId, invoiceId).orderByAsc(Shipment::getShipmentDate);
        List<Shipment> shipments = shipmentMapper.selectList(qw);

        CompanySettings cs = companySettingsService.get();
        log.info("請求書PDF生成: invoiceNo={}, shipments={}, total={}",
                invoice.getInvoiceNo(), shipments.size(), invoice.getTotalAmount());
        return buildPdf(invoice, shipments, cs);
    }

    // package-private: 版面の守衛と見本生成が DB を経由せず直接呼ぶため
    byte[] buildPdf(Invoice invoice, List<Shipment> shipments, CompanySettings cs) {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfWriter writer = new PdfWriter(baos);
            PdfDocument pdfDoc = new PdfDocument(writer);
            pdfDoc.setDefaultPageSize(PageSize.A4);
            // PDFのTitleメタデータ。印刷ダイアログで「PDFとして保存」した際の既定ファイル名の元になる
            // (伝票と同じ理由。2026-08-24 大王の指摘で伝票側を直したのに合わせて足した)
            String invoiceIssueDate = invoice.getIssueDate() != null ? invoice.getIssueDate().format(TITLE_DATE_FMT) : "";
            pdfDoc.getDocumentInfo().setTitle(
                    "請求書_" + (invoice.getInvoiceNo() != null ? invoice.getInvoiceNo() : invoice.getId())
                            + "_" + invoiceIssueDate);
            Document doc = new Document(pdfDoc, PageSize.A4);
            doc.setMargins(40, 40, 40, 40);

            PdfFont font = PdfFontUtil.loadJapaneseFont();
            PdfFont bold = PdfFontUtil.loadJapaneseBoldFont();
            doc.setFont(font);

            // 1. タイトル
            doc.add(new Paragraph("請　求　書")
                    .setFont(font).setFontSize(FS_TITLE)
                    .setFontColor(PdfPaperStyle.GRAY_TEXT)
                    .setTextAlignment(TextAlignment.CENTER)
                    .setMarginBottom(6f));

            // ---- 宛名（相手の会社名）----
            // ⚠️ 以前は下の headRow の 55% 列（約283pt）に 13pt で入れており、
            //    長い会社名が**折り返して2行**になっていた。A4 全幅なら最長級の実顧客名でも
            //    16pt のまま 1 行に入る（実測 約484pt < 515pt）。
            doc.add(PdfNameBlock.build(font, invoice.getCustomerName(), CONTENT_W));

            // 2. 請求書番号・発行日・支払期日（右） + 販売者ブロック（右下）は後段、
            //    左に顧客名ブロック
            Table headRow = new Table(UnitValue.createPercentArray(new float[]{55, 45}))
                    .useAllAvailableWidth().setMarginBottom(4f);

            // 左: 顧客名 御中 + ご請求金額
            Cell left = new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingRight(12f);
            left.add(new Paragraph("下記の通りご請求申し上げます。")
                    .setFont(font).setFontSize(FS_VAL)
                    .setFontColor(PdfPaperStyle.GRAY_TEXT).setMarginBottom(6f));

            Table grandTbl = new Table(UnitValue.createPercentArray(new float[]{40, 60}))
                    .useAllAvailableWidth();
            grandTbl.addCell(new Cell().setBorder(BORDER)
                    .setPadding(PdfPaperStyle.CELL_PAD_Y).setVerticalAlignment(VerticalAlignment.MIDDLE)
                    .add(new Paragraph("ご請求金額").setFont(font).setFontSize(FS_TOTAL_LBL)
                            .setFontColor(PdfPaperStyle.LABEL_TEXT)
                            .setTextAlignment(TextAlignment.CENTER)));
            // ⚠️ 太字はこの紙で「いくら請求するか」だけに使う（伝票の規律に合わせる）
            grandTbl.addCell(new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                    .setVerticalAlignment(VerticalAlignment.MIDDLE)
                    .add(PdfFontUtil.emphasize(
                            new Paragraph("¥" + fAmt(invoice.getTotalAmount()) + " （税込）")
                                    .setFont(font).setFontSize(FS_GRAND)
                                    .setFontColor(PdfPaperStyle.GRAY_TEXT)
                                    .setTextAlignment(TextAlignment.RIGHT), bold)));
            left.add(grandTbl);
            headRow.addCell(left);

            // 右: 請求書情報 + 販売者ブロック
            Cell right = new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingLeft(12f);
            right.add(infoLine("請求書番号", nn(invoice.getInvoiceNo()), font));
            right.add(infoLine("発行日", fDate(invoice.getIssueDate()), font));
            if (invoice.getClosingDate() != null) {
                right.add(infoLine("締日", fDate(invoice.getClosingDate()), font));
            }
            right.add(infoLine("お支払期日", fDate(invoice.getDueDate()), font));

            right.add(new Paragraph(nn(cs.getCompanyName()))
                    .setFont(font).setFontSize(FS_COMPANY).setFontColor(PdfPaperStyle.GRAY_TEXT)
                    .setMarginTop(10f).setMarginBottom(0));
            if (cs.getPostalCode() != null && !cs.getPostalCode().isEmpty()) {
                // ⚠️ 本番の company_settings.postal_code は「〒243-0023」と〒込みで入っている。
                //    無条件に "〒" を足すと紙に**〒〒**と刷られる（見本で発覚）。
                //    伝票側（PdfService.buildCompanyInfoParagraph）は最初からこの守りを持っていた。
                String pc = cs.getPostalCode();
                right.add(companyLine(pc.startsWith("〒") ? pc : "〒" + pc, font));
            }
            if (cs.getAddress() != null) {
                right.add(companyLine(cs.getAddress(), font));
            }
            if (cs.getPhone() != null) {
                right.add(companyLine("TEL: " + cs.getPhone(), font));
            }
            if (cs.getFax() != null && !cs.getFax().isEmpty()) {
                right.add(companyLine("FAX: " + cs.getFax(), font));
            }
            if (cs.getRegistrationNumber() != null && !cs.getRegistrationNumber().isEmpty()) {
                right.add(companyLine("登録番号: " + cs.getRegistrationNumber(), font));
            }
            // ---- 会社印（大王裁定 2026-08-18）----
            // ⚠️ 絶対座標を使わない・flattenStamp を必ず通す・setOpacity は書かない。
            //    支払明細書と同じ作法（透明構造が1つ入ると印刷で頁ごとビットマップ化する）。
            ImageData stamp = loadStampData(cs);
            if (stamp != null) {
                right.add(new Paragraph()
                        .add(new Image(stamp).scaleToFit(PdfPaperStyle.STAMP_SIZE, PdfPaperStyle.STAMP_SIZE))
                        .setTextAlignment(TextAlignment.RIGHT)
                        .setMarginTop(3f).setMarginBottom(0));
            }
            headRow.addCell(right);
            doc.add(headRow);

            // 3. 明細テーブル（紐付く出荷）
            Table tbl = new Table(UnitValue.createPercentArray(ITEM_COLS))
                    .useAllAvailableWidth().setMarginTop(6f);
            for (String h : new String[]{"出荷日", "出荷番号", "品目概要", "税抜金額"}) {
                tbl.addHeaderCell(th(h, font));
            }
            for (Shipment s : shipments) {
                // ⚠️ 以前はここだけ LocalDate.toString() の ISO 形式（2026-07-15）で、
                //    同じ紙の見出し（yyyy年MM月dd日）と**2書式が混在**していた。
                String dateStr = s.getShipmentDate() != null
                        ? fDate(s.getShipmentDate().toLocalDate()) : "";
                tbl.addCell(td(dateStr, font, TextAlignment.CENTER));
                tbl.addCell(td(nn(s.getShipmentNo()), font, TextAlignment.CENTER));
                tbl.addCell(td(summarizeItems(s.getId()), font, TextAlignment.LEFT));
                tbl.addCell(td("¥" + fAmt(s.getSubtotalExclTax()), font, TextAlignment.RIGHT));
            }
            doc.add(tbl);

            // 4. 合計ブロック（右寄せ）
            List<TaxGroup> taxGroups = buildTaxGroups(shipments, invoice);

            Table totalsRow = new Table(UnitValue.createPercentArray(new float[]{
                    TOTALS_LEFT_PCT, 100f - TOTALS_LEFT_PCT}))
                    .useAllAvailableWidth().setMarginTop(8f);
            totalsRow.addCell(new Cell().setBorder(Border.NO_BORDER));
            Table totals = new Table(UnitValue.createPercentArray(new float[]{
                    totalsDividerPct(), 100f - totalsDividerPct()}))
                    .useAllAvailableWidth();
            totals.addCell(totalLbl("小計（税抜）", font));
            totals.addCell(totalVal("¥" + fAmt(invoice.getSubtotal()), font, FS_TOTAL_VAL - 1));
            if (taxGroups.size() > 1) {
                // インボイス制度: 税率が混在する請求書は「税率ごとの税抜額と税額」を区分記載する
                for (TaxGroup g : taxGroups) {
                    totals.addCell(totalLbl(fRate(g.rate()) + "%対象（税抜）", font));
                    totals.addCell(totalVal("¥" + fAmt(g.subtotal()), font, FS_TOTAL_VAL - 1));
                    totals.addCell(totalLbl("　消費税（" + fRate(g.rate()) + "%）", font));
                    totals.addCell(totalVal("¥" + fAmt(g.taxAmount()), font, FS_TOTAL_VAL - 1));
                }
                totals.addCell(totalLbl("消費税合計", font));
                totals.addCell(totalVal("¥" + fAmt(invoice.getTaxAmount()), font, FS_TOTAL_VAL - 1));
            } else {
                // 単一税率（ほぼ全ての請求書）は従来通り1行。税率だけ実データで出す
                BigDecimal rate = taxGroups.isEmpty()
                        ? SlipTaxCalculator.DEFAULT_TAX_RATE
                        : taxGroups.get(0).rate();
                totals.addCell(totalLbl("消費税（" + fRate(rate) + "%）", font));
                totals.addCell(totalVal("¥" + fAmt(invoice.getTaxAmount()), font, FS_TOTAL_VAL - 1));
            }
            totals.addCell(totalLbl("合計（税込）", font));
            totals.addCell(totalValBold("¥" + fAmt(invoice.getTotalAmount()), font, bold, FS_TOTAL_VAL));
            Cell totalsCell = new Cell().setBorder(Border.NO_BORDER).setPadding(0);
            totalsCell.add(totals);
            totalsRow.addCell(totalsCell);
            doc.add(totalsRow);

            // 5. 備考
            if (invoice.getNotes() != null && !invoice.getNotes().isEmpty()) {
                doc.add(new Paragraph("【備考】").setFont(font).setFontSize(FS_LBL)
                        .setMarginTop(10f).setMarginBottom(1f));
                doc.add(new Paragraph(invoice.getNotes()).setFont(font).setFontSize(FS_INFO));
            }

            doc.close();
            return baos.toByteArray();
        } catch (ResourceNotFoundException e) {
            throw e;
        } catch (Exception e) {
            log.error("請求書PDF生成失敗: {}", e.getMessage(), e);
            throw new RuntimeException("請求書PDF生成失敗", e);
        }
    }

    // ---------- 税率ごとの区分集計（インボイス制度） ----------

    /** 税率ごとの区分（税率% / 税抜額 / 税額）。降順（10% → 8%）に並ぶ */
    private record TaxGroup(BigDecimal rate, BigDecimal subtotal, BigDecimal taxAmount) {
    }

    /**
     * 請求対象の出荷を消費税率ごとにまとめる。
     *
     * <p><b>税率の出どころ</b>: 出荷の派生元 SALE 伝票の {@code slips.tax_rate}（記帳時点の
     * スナップショット）。NULL（V25 以前の伝票）と手動作成の出荷は
     * {@link SlipTaxCalculator#displayRate} により 10% として表示する。
     * NULL を既定値で埋めて金額を再計算することはしない — 過去の請求額が遡って動くため。</p>
     *
     * <p><b>丸めは税率ごとに 1 回</b>: 税抜額を税率ごとに合算してから
     * {@link SlipTaxCalculator#externalTax} を通す。出荷ごとに丸めた税額を足し上げると、
     * 出荷の枚数だけ誤差が積もる。</p>
     *
     * <p><b>ただし内訳は必ず合計と一致させる</b>: 実際に請求する税額は
     * {@code invoice.tax_amount}（＝出荷の税額の単純和。売掛金・入金消込もこれを見る）。
     * 税率ごとに丸め直した和がそれとずれる場合は、内訳側を保存値（出荷の税額の和）に
     * 落として整合を優先する — 内訳が合計と合わない請求書を出すわけにいかない。</p>
     */
    private List<TaxGroup> buildTaxGroups(List<Shipment> shipments, Invoice invoice) {
        if (shipments == null || shipments.isEmpty()) {
            return List.of();
        }
        Map<Long, BigDecimal> slipRates = loadSlipTaxRates(shipments);

        // 税率降順（10% → 8%）。TreeMap は compareTo で突き合わせるので 10.00 と 10.0 は同一キー
        Map<BigDecimal, BigDecimal> subtotalByRate = new TreeMap<>(Comparator.reverseOrder());
        Map<BigDecimal, BigDecimal> storedTaxByRate = new TreeMap<>(Comparator.reverseOrder());
        for (Shipment s : shipments) {
            BigDecimal rate = SlipTaxCalculator.displayRate(
                    s.getSlipId() != null ? slipRates.get(s.getSlipId()) : null);
            subtotalByRate.merge(rate, nvl(s.getSubtotalExclTax()), BigDecimal::add);
            storedTaxByRate.merge(rate, nvl(s.getTaxAmount()), BigDecimal::add);
        }

        BigDecimal recomputedSum = BigDecimal.ZERO;
        for (Map.Entry<BigDecimal, BigDecimal> e : subtotalByRate.entrySet()) {
            recomputedSum = recomputedSum.add(SlipTaxCalculator.externalTax(e.getValue(), e.getKey()));
        }
        BigDecimal invoiceTax = nvl(invoice.getTaxAmount());
        boolean useRecomputed = recomputedSum.compareTo(invoiceTax) == 0;
        if (!useRecomputed && subtotalByRate.size() > 1) {
            log.warn("請求書の税率別内訳が保存済み税額と一致しないため保存値を採用: invoiceNo={}, 再計算={}, 保存={}",
                    invoice.getInvoiceNo(), recomputedSum, invoiceTax);
        }

        List<TaxGroup> groups = new ArrayList<>(subtotalByRate.size());
        for (Map.Entry<BigDecimal, BigDecimal> e : subtotalByRate.entrySet()) {
            BigDecimal tax = useRecomputed
                    ? SlipTaxCalculator.externalTax(e.getValue(), e.getKey())
                    : nvl(storedTaxByRate.get(e.getKey()));
            groups.add(new TaxGroup(e.getKey(), e.getValue(), tax));
        }
        return groups;
    }

    /** 出荷の派生元 SALE 伝票から税率を引く。税率が NULL の伝票は結果に載せない（＝既定10%扱い） */
    private Map<Long, BigDecimal> loadSlipTaxRates(List<Shipment> shipments) {
        List<Long> slipIds = shipments.stream()
                .map(Shipment::getSlipId)
                .filter(Objects::nonNull)
                .distinct()
                .collect(Collectors.toList());
        if (slipIds.isEmpty()) {
            return Map.of();
        }
        try {
            Map<Long, BigDecimal> rates = new HashMap<>();
            for (Slip slip : slipMapper.selectBatchIds(slipIds)) {
                if (slip != null && slip.getId() != null && slip.getTaxRate() != null) {
                    rates.put(slip.getId(), slip.getTaxRate());
                }
            }
            return rates;
        } catch (Exception e) {
            log.warn("伝票の税率取得に失敗（既定10%として表示）: slipIds={}, error={}", slipIds, e.getMessage());
            return Map.of();
        }
    }

    /** 出荷の品目概要: 明細の品名を「、」区切りで連結（長すぎる場合は省略） */
    private String summarizeItems(Long shipmentId) {
        try {
            List<ShipmentItem> items = shipmentItemMapper.findByShipmentId(shipmentId);
            if (items == null || items.isEmpty()) return "";
            String joined = items.stream()
                    .map(ShipmentItem::getProductName)
                    .filter(n -> n != null && !n.isEmpty())
                    .distinct()
                    .collect(Collectors.joining("、"));
            return joined.length() > 40 ? joined.substring(0, 39) + "…" : joined;
        } catch (Exception e) {
            log.warn("品目概要の取得に失敗: shipmentId={}, error={}", shipmentId, e.getMessage());
            return "";
        }
    }

    // ---------- セルヘルパー（ShipmentPdfService と同一パターン） ----------

    private Paragraph infoLine(String label, String value, PdfFont font) {
        return new Paragraph(label + "： " + value)
                .setFont(font).setFontSize(FS_VAL)
                .setMarginTop(0).setMarginBottom(1f);
    }

    private Paragraph companyLine(String text, PdfFont font) {
        return new Paragraph(text).setFont(font).setFontSize(FS_INFO)
                .setMarginTop(0).setMarginBottom(0);
    }

    /** 明細の列幅（%）。累積 = 16 / 34 / 80 / 100 がこの紙の縦線の位置。 */
    private static final float[] ITEM_COLS = {16, 18, 46, 20};

    /** 合計ブロックの左端（紙全体に対する%）。右へ寄せた独立のブロック。 */
    private static final float TOTALS_LEFT_PCT = 55f;

    /**
     * 合計表の中の区切りを「明細の縦線」の上へ置くための比率（%）。
     *
     * <p>⚠️ <b>ここに数字を直接書かない。</b> 大王裁定 2026-09-15（68-5）＝
     * 線が紙の下まで通らない帳票は素人くさく見える。改修前はここが 45% で、
     * 紙の上では 75.3% の位置に立っており、<b>明細のどの縦線にも乗っていなかった</b>
     * （最寄りの 80% から 24.3pt = 8.6mm ずれ。実測）。</p>
     *
     * <p>明細の 3 本目の縦線（16+18+46 = 80%）へ合わせる。合計ブロックは紙の
     * {@link #TOTALS_LEFT_PCT}%〜100% に在るので、<b>その中での</b>比率は
     * (80 − 55) ÷ 45 になる。明細の列幅を変えたらこの値も自動で追従する。</p>
     *
     * <p>守衛は {@code InvoicePdfServiceTest} の
     * {@code PdfInkProbe.assertLowerTableAlignsWithUpper}。</p>
     */
    private static float totalsDividerPct() {
        float thirdRule = ITEM_COLS[0] + ITEM_COLS[1] + ITEM_COLS[2];   // 明細の 3 本目の縦線（80%）
        return (thirdRule - TOTALS_LEFT_PCT) / (100f - TOTALS_LEFT_PCT) * 100f;
    }

    private Cell th(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_TH)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setTextAlignment(TextAlignment.CENTER)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setBorderBottom(PdfPaperStyle.BORDER_HEADER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X);
    }

    private Cell td(String text, PdfFont font, TextAlignment align) {
        return new Cell()
                .add(new Paragraph(text != null ? text : " ").setFont(font).setFontSize(FS_TD)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1.1f))
                .setTextAlignment(align)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X);
    }

    private Cell totalLbl(String text, PdfFont font) {
        return new Cell().setBorder(BORDER)
                .setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph(text).setFont(font).setFontSize(FS_TOTAL_LBL)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT)
                        .setMarginTop(0).setMarginBottom(0));
    }

    private Cell totalVal(String text, PdfFont font, float fontSize) {
        return new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph(text).setFont(font).setFontSize(fontSize)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setMarginTop(0).setMarginBottom(0)
                        .setTextAlignment(TextAlignment.RIGHT));
    }

    /** 合計欄の「合計（税込）」だけ太字にする版 */
    private Cell totalValBold(String text, PdfFont font, PdfFont bold, float fontSize) {
        return new Cell().setBorder(BORDER).setPadding(PdfPaperStyle.CELL_PAD_Y)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(PdfFontUtil.emphasize(new Paragraph(text).setFont(font).setFontSize(fontSize)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT)
                        .setMarginTop(0).setMarginBottom(0)
                        .setTextAlignment(TextAlignment.RIGHT), bold));
    }

    /**
     * 会社印を読み、透明度を焼き込んだ不透明画像にする。
     * ⚠️ {@code PdfService.flattenStamp} を必ず通す（/SMask を作らせない唯一の関門）。自前実装は絶対にしない。
     */
    private ImageData loadStampData(CompanySettings cs) {
        if (cs == null || cs.getStampImage() == null || cs.getStampImage().isBlank()) return null;
        try {
            String b64 = cs.getStampImage().contains(",")
                    ? cs.getStampImage().substring(cs.getStampImage().indexOf(",") + 1)
                    : cs.getStampImage();
            return ImageDataFactory.create(PdfService.flattenStamp(java.util.Base64.getDecoder().decode(b64)));
        } catch (Exception e) {
            log.warn("会社印の読み込みに失敗したので印無しで出す: {}", e.getMessage());
            return null;
        }
    }

    // ---------- フォーマッター ----------

    private String fAmt(BigDecimal val) {
        if (val == null) return "0";
        return String.format("%,d", val.longValue());
    }

    /** 税率の表示: 整数なら小数点を出さない（10.00 →「10」、9.50 →「9.5」） */
    private String fRate(BigDecimal rate) {
        BigDecimal r = SlipTaxCalculator.displayRate(rate).stripTrailingZeros();
        return r.scale() > 0 ? r.toPlainString() : r.setScale(0).toPlainString();
    }

    private static BigDecimal nvl(BigDecimal val) {
        return val != null ? val : BigDecimal.ZERO;
    }

    private String fDate(LocalDate d) {
        return d != null ? d.format(DATE_FMT) : "";
    }

    private String nn(String s) {
        return s != null ? s : "";
    }
}
