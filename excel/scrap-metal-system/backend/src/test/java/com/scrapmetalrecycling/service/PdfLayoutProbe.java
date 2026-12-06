package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.geom.Matrix;
import com.itextpdf.kernel.geom.Rectangle;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor;
import com.itextpdf.kernel.pdf.canvas.parser.EventType;
import com.itextpdf.kernel.pdf.canvas.parser.data.IEventData;
import com.itextpdf.kernel.pdf.canvas.parser.data.ImageRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.data.PathRenderInfo;
import com.itextpdf.kernel.geom.Subpath;
import com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener;

import java.io.ByteArrayInputStream;
import java.text.Normalizer;
import java.util.*;

/**
 * 生成した PDF から<b>文字の実座標</b>を読む測定具。
 *
 * <p><b>なぜ要るか。</b> この紙の版面を守っているテストは実質 1 本
 * （{@code PdfServiceFooterNoteSurvivalTest} の「会社情報が朱印に潜らないこと」）だけで、
 * <b>字号も縦位置も行間も機械は一切見ていなかった</b>。だから字を大きくしても位置を動かしても
 * テストは全部緑のまま、紙に出して初めて分かる — という状態が続いていた。</p>
 *
 * <p>既存テストが使う {@code PdfTextExtractor} は<b>本文しか返さず座標を持たない</b>。
 * ここでは {@code PdfCanvasProcessor} に自前の listener を掛けて、
 * 各文字列のベースライン y と左右端 x を pt で取り出す。</p>
 *
 * <p>⚠️ <b>照合の前に必ず NFKC 正規化する。</b> Noto CJK の ToUnicode は
 * 「金・入・車・力・日」等を<b>康熙部首の碼位</b>で返す（実測: 金 → ⾦ U+2FA6）。
 * 見た目が同じでも {@code contains} が永久に外れる。</p>
 */
final class PdfLayoutProbe {

    /** 1つの描画済みテキスト片 */
    record Piece(String text, float baselineY, float left, float right, float fontSize) {
        float width() { return right - left; }
    }

    private PdfLayoutProbe() {}

    static List<Piece> read(byte[] pdf) {
        List<Piece> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(new IEventListener() {
                    @Override public void eventOccurred(IEventData data, EventType type) {
                        if (type != EventType.RENDER_TEXT) return;
                        TextRenderInfo t = (TextRenderInfo) data;
                        String s = Normalizer.normalize(t.getText(), Normalizer.Form.NFKC);
                        if (s.isBlank()) return;
                        Rectangle r = t.getBaseline().getBoundingRectangle();
                        out.add(new Piece(s, r.getY(), r.getX(), r.getX() + r.getWidth(),
                                t.getFontSize()));
                    }
                    @Override public Set<EventType> getSupportedEvents() {
                        return Set.of(EventType.RENDER_TEXT);
                    }
                }).processPageContent(doc.getPage(p));
            }
        } catch (Exception e) {
            throw new IllegalStateException("PDF の座標読み取りに失敗", e);
        }
        return out;
    }

    /** 文字列を含む最初の片。無ければ null */
    static Piece find(List<Piece> pieces, String needle) {
        String n = Normalizer.normalize(needle, Normalizer.Form.NFKC);
        return pieces.stream().filter(p -> p.text().contains(n)).findFirst().orElse(null);
    }

    /** 区画（上=2、中=1、下=0）に属する片だけ。区画高さ 99mm = 280.63pt */
    static List<Piece> inSection(List<Piece> pieces, int sectionIndex) {
        float mm = 2.8346f, h = 99 * mm;
        float lo = sectionIndex * h, hi = lo + h;
        return pieces.stream().filter(p -> p.baselineY() >= lo && p.baselineY() < hi).toList();
    }

    /** 描画済みの画像1つ（印影の位置を測るため） */
    record Img(float left, float bottom, float width, float height) {
        float right() { return left + width; }
        float top() { return bottom + height; }
    }

    /**
     * PDF に描かれた画像の矩形を読む。印影が文字を潰していないかの検査に使う。
     * ⚠️ 座標は変換行列から取る（I31/I32 が左下、I11/I22 が幅・高さ）。
     */
    static List<Img> readImages(byte[] pdf) {
        List<Img> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(new IEventListener() {
                    @Override public void eventOccurred(IEventData data, EventType type) {
                        if (type != EventType.RENDER_IMAGE) return;
                        var m = ((ImageRenderInfo) data).getImageCtm();
                        out.add(new Img(m.get(Matrix.I31), m.get(Matrix.I32),
                                m.get(Matrix.I11), m.get(Matrix.I22)));
                    }
                    @Override public Set<EventType> getSupportedEvents() {
                        return Set.of(EventType.RENDER_IMAGE);
                    }
                }).processPageContent(doc.getPage(p));
            }
        } catch (Exception e) {
            throw new IllegalStateException("PDF の画像座標の読み取りに失敗", e);
        }
        return out;
    }

    /** 描画済みの水平な線分1本（罫線の位置を測るため） */
    record HLine(float y, float left, float right) {
        float length() { return right - left; }
    }

    /**
     * PDF に描かれた<b>水平な罫線</b>を読む。
     *
     * <p><b>なぜ要るか</b>（2026-09-17）: この紙は朱印を<b>絶対座標</b>で描き、表は
     * <b>流し込み</b>で積み上がる。両者を結ぶものがコードに無いので、上部の高さを少し
     * 変えただけで表が朱印の下へ潜る。実際 2026-09-17 の便で 2.06mm 食い込ませて本番へ出した。
     * そのとき**気づけなかった理由は、罫線の位置を読む手段がテストに無かったこと**
     * —— 採寸は PDF を SVG へ変換して外部ツールでやるしかなかった。
     * {@link #readImages} と突き合わせれば「朱印の下端 vs 罫線」を機械が見張れる。</p>
     *
     * <p>⚠️ iText は罫線を<b>細長い塗り潰し矩形</b>として出すことがある（セル境界は
     * 線幅ぶんの太さを持つ）。ここでは subpath の外接矩形を取り、<b>高さが {@code maxThickness}
     * 以下で幅が {@code minLength} 以上</b>のものを水平線とみなす。y は外接矩形の中心。</p>
     *
     * @param minLength    これより短い線分は無視（セルの装飾や文字の一部を拾わないため）
     * @param maxThickness これより太い矩形は「線」ではなく面とみなす
     */
    static List<HLine> readHorizontalLines(byte[] pdf, float minLength, float maxThickness) {
        List<HLine> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(new IEventListener() {
                    @Override public void eventOccurred(IEventData data, EventType type) {
                        if (type != EventType.RENDER_PATH) return;
                        PathRenderInfo info = (PathRenderInfo) data;
                        if (info.getOperation() == PathRenderInfo.NO_OP) return;
                        var ctm = info.getCtm();
                        for (Subpath sp : info.getPath().getSubpaths()) {
                            var pts = sp.getPiecewiseLinearApproximation();
                            if (pts.isEmpty()) continue;
                            float minX = Float.MAX_VALUE, maxX = -Float.MAX_VALUE;
                            float minY = Float.MAX_VALUE, maxY = -Float.MAX_VALUE;
                            for (var pt : pts) {
                                // 点を CTM で紙の座標へ移す（x' = x*a + y*c + e など）
                                float x = (float) pt.getX(), y = (float) pt.getY();
                                float gx = x * ctm.get(Matrix.I11) + y * ctm.get(Matrix.I21)
                                        + ctm.get(Matrix.I31);
                                float gy = x * ctm.get(Matrix.I12) + y * ctm.get(Matrix.I22)
                                        + ctm.get(Matrix.I32);
                                minX = Math.min(minX, gx); maxX = Math.max(maxX, gx);
                                minY = Math.min(minY, gy); maxY = Math.max(maxY, gy);
                            }
                            if (maxY - minY <= maxThickness && maxX - minX >= minLength) {
                                out.add(new HLine((minY + maxY) / 2f, minX, maxX));
                            }
                        }
                    }
                    @Override public Set<EventType> getSupportedEvents() {
                        return Set.of(EventType.RENDER_PATH);
                    }
                }).processPageContent(doc.getPage(p));
            }
        } catch (Exception e) {
            throw new IllegalStateException("PDF の罫線座標の読み取りに失敗", e);
        }
        return out;
    }
}
