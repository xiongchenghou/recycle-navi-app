package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.utils.PdfMerger;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;

/**
 * 複数の PDF を 1 つにつなぐ（順番どおり・全頁）。
 *
 * <p>🔴 続き伝票（BOARD #34）の束を<b>1 回の印刷</b>で出すため（2026-09-27 本番・JW-100109）。
 * 前端が 1 枚ずつ {@code window.print()} を呼んでいたが、Chrome は 1 枚目の印刷画面が開いている間の
 * 2 回目を黙って捨てるので、<b>2/2 が刷られなかった</b>。1 つの PDF にすれば印刷画面は 1 回で全部出る。</p>
 */
public final class PdfConcat {

    private PdfConcat() {}

    public static byte[] concat(List<byte[]> pdfs) {
        if (pdfs.isEmpty()) throw new IllegalArgumentException("つなぐ PDF がありません");
        if (pdfs.size() == 1) return pdfs.getFirst();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (PdfDocument merged = new PdfDocument(new PdfWriter(out))) {
            PdfMerger merger = new PdfMerger(merged);
            for (byte[] pdf : pdfs) {
                try (PdfDocument src = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
                    merger.merge(src, 1, src.getNumberOfPages());
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException("PDF をつなげませんでした", e);
        }
        return out.toByteArray();
    }
}
