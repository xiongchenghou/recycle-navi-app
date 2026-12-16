package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.element.Paragraph;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("PDF の書体: 同梱フォントは 1 回だけ読み、同時に刷っても文字が混ざらない")
class PdfFontUtilSharedProgramTest {

    @Test
    @DisplayName("🔴 2 回目からは同じ字形データを使う（毎回 33MB を伸長し直さない）。PdfFont は文書ごとに別")
    void programIsSharedButFontIsNot() {
        PdfFont a = PdfFontUtil.loadJapaneseFont(), b = PdfFontUtil.loadJapaneseFont();
        assertThat(a).isNotSameAs(b);
        assertThat(a.getFontProgram()).isSameAs(b.getFontProgram());
        assertThat(PdfFontUtil.loadJapaneseBoldFont().getFontProgram())
                .isSameAs(PdfFontUtil.loadJapaneseBoldFont().getFontProgram())
                .isNotSameAs(a.getFontProgram());
    }

    @Test
    @DisplayName("🔴 8 本同時に別々の文字を刷っても、それぞれ自分の文字だけが出る")
    void concurrentDocumentsKeepTheirOwnText() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<Callable<String>> jobs = new ArrayList<>();
            List<String> expected = new ArrayList<>();
            for (int i = 0; i < 48; i++) {
                StringBuilder text = new StringBuilder();
                for (int c = 0; c < 20; c++) text.append((char) ('一' + i * 37 + c * 3));
                expected.add(print(text.toString()));   // 1 本ずつ刷ったときの読み戻し（異体字の読み戻しの癖は両方に同じく出る）
                jobs.add(() -> print(text.toString()));
            }
            assertThat(new java.util.HashSet<>(expected)).as("刷る文字は 48 本とも違う").hasSize(48);
            List<Future<String>> out = pool.invokeAll(jobs);
            for (int i = 0; i < out.size(); i++) assertThat(out.get(i).get()).isEqualTo(expected.get(i));
        } finally {
            pool.shutdownNow();
        }
    }

    private static String print(String text) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (Document doc = new Document(new PdfDocument(new PdfWriter(out)))) {
            doc.add(new Paragraph(text).setFont(PdfFontUtil.loadJapaneseFont()));
            doc.add(new Paragraph(text).setFont(PdfFontUtil.loadJapaneseBoldFont()));
        }
        try (PdfDocument read = new PdfDocument(new PdfReader(new ByteArrayInputStream(out.toByteArray())))) {
            return PdfTextExtractor.getTextFromPage(read.getPage(1));
        }
    }
}
