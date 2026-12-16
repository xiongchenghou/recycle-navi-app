package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.pdf.PdfDictionary;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfName;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfStream;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.element.Paragraph;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("PDF の書体を詰め直す: 軽くなり、書体の中身と文字は変わらない")
class PdfFontStreamPackerTest {

    private static final String TEXT = "本人確認記録 兼 取引記録 架空太郎 神奈川県架空市 髙﨑 12345 kg ¥";

    @Test
    @DisplayName("🔴 実物の書体で 3 分の 1 以下になり、展開すると元の書体と同じ・文字も同じ")
    void smallerButIdentical() throws Exception {
        byte[] before = document();
        byte[] after = PdfFontStreamPacker.pack(before);

        assertThat(after.length).isLessThan(before.length / 3);
        assertThat(text(after)).isEqualTo(text(before)).contains("架空太郎");
        List<byte[]> a = fonts(before), b = fonts(after);
        assertThat(a).hasSize(2);
        assertThat(b).hasSize(2);
        for (int i = 0; i < a.size(); i++) {
            assertThat(b.get(i).length - a.get(i).length).isBetween(0, PdfFontStreamPacker.COLUMNS - 1);
            assertThat(Arrays.copyOf(b.get(i), a.get(i).length)).isEqualTo(a.get(i));
        }
    }

    @Test
    @DisplayName("PDF でない物は、そのまま返す（例外を投げない）")
    void unreadableIsReturnedAsIs() {
        byte[] junk = "not a pdf".getBytes();
        assertThat(PdfFontStreamPacker.pack(junk)).isSameAs(junk);
    }

    private static byte[] document() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (Document doc = new Document(new PdfDocument(new PdfWriter(out)))) {
            doc.add(new Paragraph(TEXT).setFont(PdfFontUtil.loadJapaneseFont()));
            doc.add(new Paragraph(TEXT).setFont(PdfFontUtil.loadJapaneseBoldFont()));
        }
        return out.toByteArray();
    }

    private static String text(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            return PdfTextExtractor.getTextFromPage(doc.getPage(1));
        }
    }

    private static List<byte[]> fonts(byte[] pdf) throws Exception {
        List<byte[]> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            PdfDictionary fonts = doc.getPage(1).getResources().getResource(PdfName.Font);
            for (PdfName name : new java.util.TreeSet<>(fonts.keySet())) {
                PdfStream file = fonts.getAsDictionary(name).getAsArray(PdfName.DescendantFonts).getAsDictionary(0)
                        .getAsDictionary(PdfName.FontDescriptor).getAsStream(PdfName.FontFile3);
                out.add(file.getBytes());
            }
        }
        return out;
    }
}
