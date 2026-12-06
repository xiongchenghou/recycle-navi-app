package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.entity.Slip;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

/**
 * 伝票PDFのダウンロード・印刷ファイル名。唯一の出どころ（大王の裁定 2026-08-21）。
 *
 * <p>以前は {@code NotificationController}/{@code PrintController}/前端3箇所が
 * それぞれ {@code "slip-" + id} や {@code "伝票_" + slipNo} などバラバラに組み立てており、
 * 日付も買い/売りの区別も付かず、しかも {@code id}(内部主キー) と {@code slipNo}(伝票番号) が
 * 混在していた。ここへ一本化し、前端の {@code <a download>} 側もこの形式に合わせる。</p>
 */
public final class PdfFilenameUtil {

    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyyMMdd");

    private PdfFilenameUtil() {
    }

    /** 通常の伝票PDF・印刷PDFのファイル名。伝票番号が未採番なら内部IDで代える */
    public static String slipFilename(Slip slip) {
        return slipFilename(slip, false);
    }

    public static String slipFilename(Slip slip, boolean reprint) {
        // 呼び出し側は PDF 本体を生成し終えた後にファイル名用にもう一度 selectById する
        // （PDF 生成そのものは別サービスが担うため、ここで初めて null に触れうる）。
        // 極小の競合窓（生成後に伝票が消える）で落ちるくらいなら、素っ気ない既定名で返す方がよい。
        if (slip == null) {
            return "伝票" + (reprint ? "_reprint" : "") + ".pdf";
        }
        String no = slip.getSlipNo() != null ? String.valueOf(slip.getSlipNo()) : String.valueOf(slip.getId());
        String suffix = reprint ? "_reprint" : "";
        return documentTitle(slip.getSlipType(), no, slip.getTransactionDate()) + suffix + ".pdf";
    }

    /**
     * PDF内部メタデータ(Title)用。拡張子なし。
     *
     * <p>ブラウザの印刷ダイアログで「PDFとして保存」を選んだときの既定ファイル名は、
     * blob URL(ファイル名を持たない)の場合ここへ落ちる — {@code slipFilename} で
     * ダウンロードボタン側は直したが({@code 72999d2}、2026-08-21)、印刷(iframe +
     * {@code window.print()})側は PDF 自体にタイトルが無く直っていなかった
     * （大王の指摘 2026-08-24）。ダウンロードと同じ規則に揃える。</p>
     */
    public static String documentTitle(String slipType, Integer slipNo, LocalDateTime transactionDate) {
        return documentTitle(slipType, slipNo != null ? String.valueOf(slipNo) : "", transactionDate);
    }

    private static String documentTitle(String slipType, String no, LocalDateTime transactionDate) {
        String typeLabel = SlipTaxCalculator.isSale(slipType) ? "売り" : "買い";
        String date = transactionDate != null ? transactionDate.format(DATE) : "";
        return typeLabel + "伝票_" + no + "_" + date;
    }
}
