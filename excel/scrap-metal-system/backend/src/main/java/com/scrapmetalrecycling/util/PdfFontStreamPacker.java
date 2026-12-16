package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.pdf.PdfDictionary;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfName;
import com.itextpdf.kernel.pdf.PdfNumber;
import com.itextpdf.kernel.pdf.PdfObject;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfStream;
import com.itextpdf.kernel.pdf.PdfWriter;
import lombok.extern.slf4j.Slf4j;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;

/**
 * 埋め込んだ書体を詰め直して PDF を軽くする。<b>書体の中身は変えない</b>（展開すれば元と同じ。
 * 最後の行を満たす 0 が末尾に最大 5 バイト付くだけ）。
 *
 * <p>iText が切り出す日本語書体には約 6.5 万字ぶんの連番の表（2 バイトと 3 バイトの刻み）が残り、普通の圧縮では
 * 縮まない。1 枚の PDF で書体 2 つが約 460KB を占めていた。前の行との差を取ってから圧縮すると（PDF 標準の
 * PNG 予測子）連番は同じ値の並びになり、約 90KB まで落ちる。</p>
 */
@Slf4j
public final class PdfFontStreamPacker {

    /** 1 行の長さ。2 と 3 の公倍数なので、どちらの表でも差が揃う */
    static final int COLUMNS = 6;

    /** 差の種類がこれ以下の行だけ差で持つ（連番の表）。それ以外（字形の本体）はそのまま */
    private static final int MAX_DISTINCT = 3;

    private PdfFontStreamPacker() {}

    /** 詰め直した PDF。できない・軽くならないときは<b>渡された物をそのまま返す</b>（紙を止めない） */
    public static byte[] pack(byte[] pdf) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream(pdf.length);
            try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)), new PdfWriter(out))) {
                for (int i = 1; i < doc.getNumberOfPdfObjects(); i++) {
                    PdfObject o = doc.getPdfObject(i);
                    if (!(o instanceof PdfDictionary d) || !PdfName.FontDescriptor.equals(d.getAsName(PdfName.Type))) continue;
                    PdfStream font = d.getAsStream(PdfName.FontFile3);
                    if (font != null) repack(font);
                }
            }
            return out.size() < pdf.length ? out.toByteArray() : pdf;
        } catch (Exception e) {
            log.warn("PDF の書体を詰め直せないので、そのまま渡す", e);
            return pdf;
        }
    }

    private static void repack(PdfStream font) throws IOException {
        byte[] body = font.getBytes();
        byte[] packed = deflate(predict(body));
        if (packed.length >= font.getBytes(false).length) return;
        PdfDictionary parms = new PdfDictionary();
        parms.put(PdfName.Predictor, new PdfNumber(15));
        parms.put(PdfName.Columns, new PdfNumber(COLUMNS));
        font.setData(packed);
        font.setCompressionLevel(Deflater.NO_COMPRESSION);   // もう圧縮してある（iText に二重に掛けさせない）
        font.put(PdfName.Filter, PdfName.FlateDecode);
        font.put(PdfName.DecodeParms, parms);
    }

    /**
     * 行頭に予測子の番号（0 = そのまま・2 = 上の行との差）を付ける。
     * 端数の行は 0 で満たす —— 満たない行を捨てる読み手があり、捨てられると字形の末尾が欠ける。
     */
    static byte[] predict(byte[] body) {
        byte[] full = Arrays.copyOf(body, (body.length + COLUMNS - 1) / COLUMNS * COLUMNS);
        ByteArrayOutputStream out = new ByteArrayOutputStream(full.length + full.length / COLUMNS);
        byte[] diff = new byte[COLUMNS];
        for (int at = 0; at < full.length; at += COLUMNS) {
            for (int i = 0; i < COLUMNS; i++) diff[i] = (byte) (full[at + i] - (at == 0 ? 0 : full[at + i - COLUMNS]));
            boolean table = distinct(diff) <= MAX_DISTINCT;
            out.write(table ? 2 : 0);
            out.write(table ? diff : full, table ? 0 : at, COLUMNS);
        }
        return out.toByteArray();
    }

    private static int distinct(byte[] row) {
        int kinds = 0;
        for (int i = 0; i < row.length; i++) {
            boolean seen = false;
            for (int k = 0; k < i && !seen; k++) seen = row[k] == row[i];
            if (!seen) kinds++;
        }
        return kinds;
    }

    private static byte[] deflate(byte[] data) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Deflater deflater = new Deflater(Deflater.BEST_COMPRESSION);
        try (DeflaterOutputStream z = new DeflaterOutputStream(out, deflater)) {
            z.write(data);
        } finally {
            deflater.end();
        }
        return out.toByteArray();
    }
}
