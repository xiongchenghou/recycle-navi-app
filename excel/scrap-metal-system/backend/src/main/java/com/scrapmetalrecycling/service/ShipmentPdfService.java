package com.scrapmetalrecycling.service;

import com.itextpdf.io.image.ImageData;
import com.itextpdf.io.image.ImageDataFactory;
import com.itextpdf.kernel.colors.DeviceRgb;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.geom.Rectangle;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.canvas.PdfCanvas;
import com.itextpdf.layout.Canvas;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.*;
import com.itextpdf.layout.properties.HorizontalAlignment;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.properties.VerticalAlignment;
import com.scrapmetalrecycling.dto.ShipmentDTO;
import com.scrapmetalrecycling.dto.ShipmentItemDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.util.PdfFontUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.format.DateTimeFormatter;
import java.util.Base64;

/**
 * 出荷伝票PDF生成サービス — A4 1ページ、3セクション固定配置（各99mm）
 *
 * 用紙仕様: A4 (210mm × 297mm), 3分割ミシン目 (各99mm)
 *   1. 出荷伝票(控) — top    0〜99mm  (出荷者用)
 *   2. 出荷伝票     — middle 99〜198mm (受取者用)
 *   3. 計量票       — bottom 198〜297mm
 *
 * 仕入伝票(PdfService)との違い:
 *   - タイトル: "出荷伝票"
 *   - 税計算: 外税（税抜小計 + 消費税 = 税込合計）
 *   - 番号形式: S-YYYYMMDD-NNN
 *   - 署名欄: 出荷者 / 受取者
 *   - 追加情報: 支払期日, 車両情報, 運賃
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class ShipmentPdfService {

    private final ShipmentService shipmentService;
    private final CompanySettingsService companySettingsService;

    private static final int TOTAL_ROWS = 7;

    // 線の太さ
    private static final float BW = 0.7f;
    private static final SolidBorder BORDER = new SolidBorder(BW);

    // フォントサイズ
    private static final float FS_TITLE     = 17f;
    private static final float FS_COMPANY   = 11f;
    private static final float FS_INFO      = 6.5f;
    private static final float FS_CUST      = 11f;
    private static final float FS_SAMA      = 9.5f;
    private static final float FS_LBL       = 8.5f;
    private static final float FS_VAL       = 9.5f;
    private static final float FS_SLIPNO    = 10.5f;
    private static final float FS_TH        = 8.5f;
    private static final float FS_TD        = 9.5f;
    private static final float FS_REMARK_LBL= 8.5f;
    private static final float FS_REMARK    = 7.5f;
    private static final float FS_WT_LBL    = 8.5f;
    private static final float FS_WT_VAL    = 11.5f;
    private static final float FS_TOTAL_LBL = 8.5f;
    private static final float FS_TOTAL_VAL = 13f;
    private static final float FS_TAX_LBL   = 7f;
    private static final float FS_TAX_VAL   = 9.5f;

    // レイアウト定数
    private static final float MM = 2.8346f;
    private static final float PAGE_W = 210 * MM;
    private static final float PAGE_H = 297 * MM;
    private static final float SECTION_H = 99 * MM;

    private static final float PAD_TOP    = 2.0f * MM;
    private static final float PAD_BOTTOM = 0.3f * MM;
    private static final float PAD_LEFT   = 6f * MM;
    private static final float PAD_RIGHT  = 5f * MM;

    private static final float CONTENT_W = PAGE_W - PAD_LEFT - PAD_RIGHT;
    private static final float ROW_HEIGHT = 11.5f;
    private static final float HEADER_ROW_HEIGHT = 11f;
    private static final float STAMP_SIZE = 58f;

    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm");
    // PDFのTitleメタデータ用。"/"はファイル名扱いされたとき困るので使わない(PdfService/伝票の規則と揃える)
    private static final DateTimeFormatter TITLE_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    public byte[] generateShipmentPdf(Long shipmentId) {
        ShipmentDTO data = shipmentService.getById(shipmentId);
        CompanySettings cs = companySettingsService.get();
        log.info("出荷伝票PDF生成: shipmentNo={}, total={}", data.getShipmentNo(), data.getTotalInclTax());
        return buildPdf(data, cs);
    }

    // package-private: ShipmentPdfServiceTransparencyGuardTest がバイト列を検査する
    byte[] buildPdf(ShipmentDTO data, CompanySettings cs) {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfWriter writer = new PdfWriter(baos);
            PdfDocument pdfDoc = new PdfDocument(writer);
            pdfDoc.setDefaultPageSize(PageSize.A4);
            // PDFのTitleメタデータ。印刷ダイアログで「PDFとして保存」した際の既定ファイル名の元になる
            // (仕入伝票と同じ理由。2026-08-24 大王の指摘で仕入伝票側を直したのに合わせて足した)
            String shipmentDate = data.getShipmentDate() != null ? data.getShipmentDate().format(TITLE_DATE_FMT) : "";
            pdfDoc.getDocumentInfo().setTitle("出荷伝票_" + data.getShipmentNo() + "_" + shipmentDate);
            Document doc = new Document(pdfDoc, PageSize.A4, false);
            doc.setMargins(0, 0, 0, 0);

            PdfFont font = loadJapaneseFont();
            PdfFont bold = loadJapaneseBoldFont();
            doc.setFont(font);

            ImageData stampData = loadStampData(cs);

            PdfCanvas pdfCanvas = new PdfCanvas(pdfDoc.addNewPage());

            // セクション1: 出荷伝票(控) — top
            renderShipmentSlip(pdfCanvas, pdfDoc, font, bold, stampData, data, cs,
                    "出荷伝票(控)", true, 2 * SECTION_H);

            // セクション2: 出荷伝票 — middle
            renderShipmentSlip(pdfCanvas, pdfDoc, font, bold, stampData, data, cs,
                    "出荷伝票", false, SECTION_H);

            // セクション3: 計量票 — bottom
            renderWeightTicket(pdfCanvas, pdfDoc, font, bold, data, cs, 0);

            doc.close();
            return baos.toByteArray();
        } catch (Exception e) {
            log.error("出荷伝票PDF生成失敗: {}", e.getMessage(), e);
            throw new RuntimeException("出荷伝票PDF生成失敗", e);
        }
    }

    // ====================================================================
    //  出荷伝票セクション
    // ====================================================================

    private void renderShipmentSlip(PdfCanvas pdfCanvas, PdfDocument pdfDoc,
                                     PdfFont font, PdfFont bold, ImageData stampData,
                                     ShipmentDTO data, CompanySettings cs,
                                     String title, boolean showSignature,
                                     float sectionBottom) {
        float x = PAD_LEFT;
        float y = sectionBottom + PAD_BOTTOM;
        float w = CONTENT_W;
        float contentH = SECTION_H - PAD_TOP - PAD_BOTTOM;

        // 印鑑背景
        drawStampBackground(pdfCanvas, stampData, sectionBottom);

        Rectangle rect = new Rectangle(x, y, w, contentH);
        Canvas canvas = new Canvas(pdfCanvas, rect);
        canvas.setFont(font);

        // 1. タイトル行 + 会社情報
        canvas.add(buildTitleRow(title, cs, font));

        // 2. 顧客名
        Paragraph custPara = new Paragraph()
                .add(new Text(nn(data.getCustomerName())).setFont(font).setFontSize(FS_CUST))
                .add(new Text("  御中").setFont(font).setFontSize(FS_SAMA))
                .setMarginTop(-3f).setMarginBottom(-2f);
        canvas.add(custPara);

        // 3. ヘッダー情報テーブル
        canvas.add(buildHeaderTable(data, font, showSignature));

        // 4. 明細テーブル
        float[] cols = {4, 22, 12, 12, 12, 12, 12, 14};
        Table tbl = new Table(UnitValue.createPercentArray(cols))
                .useAllAvailableWidth().setMarginTop(-1f).setMarginBottom(0);

        String[] headers = {"No", "品名", "当方重量", "風袋", "正味重量", "単価", "金額", "備考"};
        for (String h : headers) tbl.addHeaderCell(th(h, font));

        int cnt = data.getItems() != null ? data.getItems().size() : 0;
        for (int i = 0; i < TOTAL_ROWS; i++) {
            if (i < cnt) {
                ShipmentItemDTO it = data.getItems().get(i);
                tbl.addCell(tdCenter(String.valueOf(it.getLineNo()), font, FS_TD - 1));
                tbl.addCell(td(it.getProductName(), font, TextAlignment.LEFT).setFontSize(FS_TD));
                tbl.addCell(td(fWtKg(it.getOurWeight()), font, TextAlignment.RIGHT));
                tbl.addCell(td(fWtKg(it.getTareWeight()), font, TextAlignment.RIGHT));
                tbl.addCell(tdBold(fWtKg(it.getNetWeight()), font, bold, TextAlignment.RIGHT));
                tbl.addCell(td(fYen(it.getAgreedUnitPrice()) + (com.scrapmetalrecycling.util.PriceTaxMode.inclusive(it.getPriceTaxMode()) ? "(込)" : ""), font, TextAlignment.RIGHT));
                tbl.addCell(tdBold(fYenAmt(it.getLineAmount()), font, bold, TextAlignment.RIGHT));
                tbl.addCell(td(nn(it.getQualityNotes()), font, TextAlignment.LEFT).setFontSize(FS_TD - 1));
            } else {
                tbl.addCell(tdCenter(String.valueOf(i + 1), font, FS_TD - 1));
                for (int j = 0; j < 7; j++) tbl.addCell(td("\u00A0", font, TextAlignment.RIGHT));
            }
        }
        canvas.add(tbl);

        // 5. フッター: 備考 + 重量計 + 税込額計
        float[] fCols = {40, 28, 32};
        Table footer = new Table(UnitValue.createPercentArray(fCols))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);

        // 備考 + 運賃情報
        String remarkText = nn(data.getNotes());
        if (data.getFreightAmount() != null && data.getFreightAmount().compareTo(BigDecimal.ZERO) > 0) {
            remarkText += "\n運賃: ¥" + fAmt(data.getFreightAmount());
        }
        if (data.getPaymentDueDate() != null) {
            remarkText += "\n支払期日: " + data.getPaymentDueDate().toString();
        }
        footer.addCell(new Cell()
                .add(new Paragraph("【備考】").setFont(font).setFontSize(FS_REMARK_LBL)
                        .setMarginTop(0).setMarginBottom(0.5f))
                .add(new Paragraph(remarkText).setFont(font).setFontSize(FS_REMARK)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1.3f))
                .setBorder(BORDER).setPadding(1.5f)
                .setVerticalAlignment(VerticalAlignment.TOP));

        // 重量計
        Cell wtCell = new Cell().setBorder(BORDER).setPadding(1f);
        wtCell.add(new Paragraph("重量計").setFont(font).setFontSize(FS_WT_LBL)
                .setMarginTop(0).setMarginBottom(0).setTextAlignment(TextAlignment.LEFT));
        wtCell.add(new Paragraph(fWtKg(data.getOurTotalWeight())).setFont(font)
                .setFontSize(FS_WT_VAL).setMarginTop(0).setMarginBottom(0)
                .setTextAlignment(TextAlignment.RIGHT));
        footer.addCell(wtCell);

        // 税込額計（外税表記）
        Cell taxCell = new Cell().setBorder(BORDER).setPadding(0.5f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);

        Table taxInner = new Table(UnitValue.createPercentArray(new float[]{40, 60}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);

        // Row 1: 税抜合計
        taxInner.addCell(noBorderCell("税抜合計", font, FS_TAX_LBL, TextAlignment.LEFT));
        taxInner.addCell(noBorderCell("¥" + fAmt(data.getSubtotalExclTax()), font, FS_TAX_VAL, TextAlignment.RIGHT));

        // Row 2: 消費税10%
        taxInner.addCell(noBorderCell("消費税10%", font, FS_TAX_LBL, TextAlignment.LEFT));
        taxInner.addCell(noBorderCell("¥" + fAmt(data.getTaxAmount()), font, FS_TAX_VAL, TextAlignment.RIGHT));

        // Row 3: 税込合計
        taxInner.addCell(noBorderCell("税込合計", font, FS_TOTAL_LBL, TextAlignment.LEFT));
        taxInner.addCell(noBorderCell("¥" + fAmt(data.getTotalInclTax()), font, FS_TOTAL_VAL, TextAlignment.RIGHT));

        taxCell.add(taxInner);
        footer.addCell(taxCell);
        canvas.add(footer);

        // 6. 署名欄
        if (showSignature) {
            Table sigTable = new Table(UnitValue.createPercentArray(new float[]{50, 50}))
                    .useAllAvailableWidth().setMarginTop(1f);
            sigTable.addCell(new Cell().setBorder(BORDER).setPadding(2f).setMinHeight(20f)
                    .add(new Paragraph("出荷者:").setFont(font).setFontSize(FS_LBL)));
            sigTable.addCell(new Cell().setBorder(BORDER).setPadding(2f).setMinHeight(20f)
                    .add(new Paragraph("受取者:").setFont(font).setFontSize(FS_LBL)));
            canvas.add(sigTable);
        }

        canvas.close();
    }

    // ====================================================================
    //  計量票セクション
    // ====================================================================

    private void renderWeightTicket(PdfCanvas pdfCanvas, PdfDocument pdfDoc,
                                     PdfFont font, PdfFont bold, ShipmentDTO data, CompanySettings cs,
                                     float sectionBottom) {
        float x = PAD_LEFT;
        float y = sectionBottom + PAD_BOTTOM;
        float w = CONTENT_W;
        float contentH = SECTION_H - PAD_TOP - PAD_BOTTOM;

        Rectangle rect = new Rectangle(x, y, w, contentH);
        Canvas canvas = new Canvas(pdfCanvas, rect);
        canvas.setFont(font);

        // タイトル
        canvas.add(new Paragraph("計量票")
                .setFont(font).setFontSize(FS_TITLE)
                .setTextAlignment(TextAlignment.CENTER)
                .setMarginTop(0).setMarginBottom(2f));

        // 伝票番号 + 日時
        Table headerInfo = new Table(UnitValue.createPercentArray(new float[]{50, 50}))
                .useAllAvailableWidth().setMarginBottom(2f);
        headerInfo.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(1f)
                .add(new Paragraph("No. " + nn(data.getShipmentNo())).setFont(font).setFontSize(FS_SLIPNO)));
        String dateStr = data.getShipmentDate() != null ? data.getShipmentDate().format(DATE_FMT) : "";
        headerInfo.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(1f)
                .setTextAlignment(TextAlignment.RIGHT)
                .add(new Paragraph(dateStr).setFont(font).setFontSize(FS_VAL)));
        canvas.add(headerInfo);

        // 顧客名 + 車両情報
        canvas.add(new Paragraph(nn(data.getCustomerName()) + "  御中")
                .setFont(font).setFontSize(FS_CUST).setMarginBottom(2f));

        if (data.getVehiclePlate() != null && !data.getVehiclePlate().isEmpty()) {
            canvas.add(new Paragraph("車両: " + data.getVehiclePlate())
                    .setFont(font).setFontSize(FS_VAL).setMarginBottom(1f));
        }

        // 明細テーブル（簡易版: 品名・重量・単価・金額）
        float[] cols = {5, 30, 15, 15, 15, 20};
        Table tbl = new Table(UnitValue.createPercentArray(cols))
                .useAllAvailableWidth().setMarginTop(1f).setMarginBottom(0);

        String[] headers = {"No", "品名", "当方重量", "風袋", "正味重量", "金額"};
        for (String h : headers) tbl.addHeaderCell(th(h, font));

        int cnt = data.getItems() != null ? data.getItems().size() : 0;
        for (int i = 0; i < TOTAL_ROWS; i++) {
            if (i < cnt) {
                ShipmentItemDTO it = data.getItems().get(i);
                tbl.addCell(tdCenter(String.valueOf(it.getLineNo()), font, FS_TD - 1));
                tbl.addCell(td(it.getProductName(), font, TextAlignment.LEFT).setFontSize(FS_TD));
                tbl.addCell(td(fWtKg(it.getOurWeight()), font, TextAlignment.RIGHT));
                tbl.addCell(td(fWtKg(it.getTareWeight()), font, TextAlignment.RIGHT));
                tbl.addCell(tdBold(fWtKg(it.getNetWeight()), font, bold, TextAlignment.RIGHT));
                tbl.addCell(tdBold(fYenAmt(it.getLineAmount()), font, bold, TextAlignment.RIGHT));
            } else {
                tbl.addCell(tdCenter(String.valueOf(i + 1), font, FS_TD - 1));
                for (int j = 0; j < 5; j++) tbl.addCell(td("\u00A0", font, TextAlignment.RIGHT));
            }
        }
        canvas.add(tbl);

        // 合計行
        Table totals = new Table(UnitValue.createPercentArray(new float[]{60, 40}))
                .useAllAvailableWidth().setMarginTop(0);
        totals.addCell(new Cell().setBorder(BORDER).setPadding(2f)
                .add(new Paragraph("重量計: " + fWtKg(data.getOurTotalWeight()))
                        .setFont(font).setFontSize(FS_WT_VAL).setTextAlignment(TextAlignment.RIGHT)));
        totals.addCell(new Cell().setBorder(BORDER).setPadding(2f)
                .add(new Paragraph("税込合計: ¥" + fAmt(data.getTotalInclTax()))
                        .setFont(font).setFontSize(FS_TOTAL_VAL).setTextAlignment(TextAlignment.RIGHT)));
        canvas.add(totals);

        canvas.close();
    }

    // ====================================================================
    //  タイトル行
    // ====================================================================

    private Table buildTitleRow(String title, CompanySettings cs, PdfFont font) {
        Table row = new Table(UnitValue.createPercentArray(new float[]{55, 45}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);

        // 左: タイトル
        Cell titleCell = new Cell().setBorder(Border.NO_BORDER).setPadding(0);
        titleCell.add(new Paragraph(title).setFont(font).setFontSize(FS_TITLE)
                .setMarginTop(0).setMarginBottom(0));
        row.addCell(titleCell);

        // 右: 会社情報
        Cell companyCell = new Cell().setBorder(Border.NO_BORDER).setPadding(0)
                .setTextAlignment(TextAlignment.RIGHT);
        String companyName = cs.getCompanyName() != null ? cs.getCompanyName() : "";
        companyCell.add(new Paragraph(companyName).setFont(font).setFontSize(FS_COMPANY)
                .setMarginTop(0).setMarginBottom(0).setTextAlignment(TextAlignment.RIGHT));
        if (cs.getAddress() != null) {
            companyCell.add(new Paragraph(cs.getAddress()).setFont(font).setFontSize(FS_INFO)
                    .setMarginTop(0).setMarginBottom(0).setTextAlignment(TextAlignment.RIGHT));
        }
        if (cs.getPhone() != null) {
            companyCell.add(new Paragraph("TEL: " + cs.getPhone()).setFont(font).setFontSize(FS_INFO)
                    .setMarginTop(0).setMarginBottom(0).setTextAlignment(TextAlignment.RIGHT));
        }
        row.addCell(companyCell);

        return row;
    }

    // ====================================================================
    //  ヘッダー情報テーブル
    // ====================================================================

    private Table buildHeaderTable(ShipmentDTO data, PdfFont font, boolean showSignature) {
        float[] hCols = showSignature
                ? new float[]{12, 18, 12, 18, 12, 28}
                : new float[]{15, 20, 15, 20, 15, 15};
        Table ht = new Table(UnitValue.createPercentArray(hCols))
                .useAllAvailableWidth().setMarginTop(-1f).setMarginBottom(0);

        // Row 1: 伝票No. | 日時 | 担当者
        ht.addCell(lbl("伝票No.", font));
        ht.addCell(val(nn(data.getShipmentNo()), font).setFontSize(FS_SLIPNO));
        ht.addCell(lbl("日時", font));
        String dateStr = data.getShipmentDate() != null ? data.getShipmentDate().format(DATE_FMT) : "";
        ht.addCell(val(dateStr, font));
        ht.addCell(lbl("担当者", font));
        ht.addCell(val(nn(data.getOperatorName()), font));

        // Row 2: 車両 | 運送 | 支払期日
        ht.addCell(lbl("車両", font));
        ht.addCell(val(nn(data.getVehiclePlate()), font));
        ht.addCell(lbl("運送", font));
        ht.addCell(val(nn(data.getTransportType()), font));
        ht.addCell(lbl("支払期日", font));
        String dueDateStr = data.getPaymentDueDate() != null ? data.getPaymentDueDate().toString() : "";
        ht.addCell(val(dueDateStr, font));

        return ht;
    }

    // ====================================================================
    //  印鑑背景
    // ====================================================================

    private void drawStampBackground(PdfCanvas pdfCanvas, ImageData stampData, float sectionBottom) {
        if (stampData == null) return;
        float stampX = PAGE_W - PAD_RIGHT - STAMP_SIZE - 2 * MM;
        float stampY = sectionBottom + SECTION_H - PAD_TOP - STAMP_SIZE - 2 * MM;
        // ⚠️ ここに透明度（PdfExtGState.setFillOpacity）を再導入してはいけない。
        // PDF の透明度は印刷経路が表現できず、Chrome が**頁全体をビットマップ化**して
        // ドライバへ渡す＝全文字が矢量から位図に落ちる。伝票側は 2026-08-15 に根治したが、
        // **出荷伝票だけ 2026-08-16 まで 0.8f が生き残っていた**（守衛が PdfService しか
        // 見ていなかったため射程外）。淡さは loadStampData() が画像へ焼き込み済み。
        // ShipmentPdfServiceTransparencyGuardTest がバイト列で見張っている。
        pdfCanvas.addImageFittedIntoRectangle(stampData,
                new Rectangle(stampX, stampY, STAMP_SIZE, STAMP_SIZE), false);
    }

    // ====================================================================
    //  セルヘルパー（PdfServiceと同一パターン）
    // ====================================================================

    private Cell th(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_TH)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setTextAlignment(TextAlignment.CENTER)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(1f).setPaddingRight(1f);
    }

    private Cell td(String text, PdfFont font, TextAlignment align) {
        return new Cell()
                .add(new Paragraph(text != null ? text : "\u00A0").setFont(font).setFontSize(FS_TD)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setTextAlignment(align)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(1.5f).setPaddingRight(1.5f);
    }

    private Cell tdCenter(String text, PdfFont font, float fontSize) {
        return new Cell()
                .add(new Paragraph(text != null ? text : "\u00A0").setFont(font).setFontSize(fontSize)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setTextAlignment(TextAlignment.CENTER)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(1.5f).setPaddingRight(1.5f);
    }

    /**
     * 明細データセル（太字）。強調するのは<b>正味重量と金額</b>だけ — 紙でいちばん大事な2つ。
     *
     * <p>⚠️ <b>2026-08-22 まで、この関数は名前だけが太字で中身は {@link #td} と一字一句同じだった。</b>
     * 導入した 34b50de から一度も {@code setBold} が書かれた形跡が無く、出生時から効いていない。
     * {@link PdfService#tdBold} 等の兄弟は実Bold字体を通しており、出荷伝票だけが取り残されていた。
     * 実Bold と合成ボールドの見た目の差は全頁で画素 0.49% しかなく目視では守れないので、
     * {@code ShipmentPdfServiceBoldGuardTest} がバイト列で見張っている。</p>
     *
     * <p>⚠️ {@code boldFont} は<b>読めなければ null</b>。{@code emphasize} が合成ボールドへ落とす。
     * 実フォントに {@code setBold()} を<b>重ねない</b>（二重に太ってにじむ）。</p>
     */
    private Cell tdBold(String text, PdfFont font, PdfFont boldFont, TextAlignment align) {
        return new Cell()
                .add(PdfFontUtil.emphasize(
                                new Paragraph(text != null ? text : "\u00A0").setFont(font).setFontSize(FS_TD),
                                boldFont)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setTextAlignment(align)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(1.5f).setPaddingRight(1.5f);
    }

    private Cell lbl(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_LBL)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f)
                        .setTextAlignment(TextAlignment.CENTER))
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(2f).setPaddingRight(2f);
    }

    private Cell val(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_VAL)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f))
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(2f).setPaddingRight(2f);
    }

    private Cell noBorderCell(String text, PdfFont font, float fontSize, TextAlignment align) {
        return new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingLeft(1f).setPaddingRight(1f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph(text).setFont(font).setFontSize(fontSize)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f)
                        .setTextAlignment(align));
    }

    // ====================================================================
    //  フォーマッター
    // ====================================================================

    private String fWtKg(BigDecimal val) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        return val.stripTrailingZeros().toPlainString() + "kg";
    }

    private String fYen(BigDecimal val) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        if (val.scale() <= 0 || val.stripTrailingZeros().scale() <= 0) {
            return "¥" + val.intValue();
        }
        return "¥" + val.stripTrailingZeros().toPlainString();
    }

    private String fYenAmt(BigDecimal val) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        return "¥" + String.format("%,d", val.intValue());
    }

    private String fAmt(BigDecimal val) {
        if (val == null) return "0";
        return String.format("%,d", val.intValue());
    }

    private String nn(String s) {
        return s != null ? s : "";
    }

    // ====================================================================
    //  フォント読み込み
    // ====================================================================

    private PdfFont loadJapaneseFont() {
        return PdfFontUtil.loadJapaneseFont();
    }

    /** 太字フォント。<b>読めなければ null</b>（{@code PdfFontUtil.emphasize} が合成ボールドへ落とす）。 */
    private PdfFont loadJapaneseBoldFont() {
        return PdfFontUtil.loadJapaneseBoldFont();
    }

    private ImageData loadStampData(CompanySettings cs) {
        if (cs.getStampImage() == null || cs.getStampImage().isEmpty()) return null;
        try {
            String base64 = cs.getStampImage();
            if (base64.contains(",")) {
                base64 = base64.substring(base64.indexOf(",") + 1);
            }
            byte[] bytes = Base64.getDecoder().decode(base64);
            // 伝票側と同じ焼き込みを通す（アルファを残すと iText が SMask を書き、
            // それ自体が透明構造になって印刷がビットマップ化する）
            return ImageDataFactory.create(PdfService.flattenStamp(bytes));
        } catch (Exception e) {
            log.warn("印鑑画像の読み込みに失敗: {}", e.getMessage());
            return null;
        }
    }
}
