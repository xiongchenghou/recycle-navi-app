package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.colors.Color;
import com.itextpdf.kernel.geom.Point;
import com.itextpdf.kernel.geom.Subpath;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.EventType;
import com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor;
import com.itextpdf.kernel.pdf.canvas.parser.data.IEventData;
import com.itextpdf.kernel.pdf.canvas.parser.data.PathRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * 生成した PDF から<b>塗りつぶし（ベタ面）</b>を読む測定具。
 *
 * <p><b>なぜ要るか。</b> 大王裁定 2026-09-15（64-0）＝「紙に地色を使わない」。
 * 現場のプリンタはインクの質が悪く、ベタ面は汚れて出る。ところが地色の有無は
 * <b>画面では良く見えるほう</b>なので、善意で戻されやすい。文字を読む
 * {@link PdfLayoutProbe} では塗りは見えないため、塗り操作そのものを数える。</p>
 *
 * <p>⚠️ <b>罫線（stroke）と塗り（fill）を混同しないこと。</b> 表の罫線も収入印紙枠の
 * 破線も PDF では STROKE であり、ここには出てこない。出てくるのは
 * {@code setBackgroundColor} のようにベタで面を塗る操作だけ。</p>
 */
final class PdfInkProbe {

    /** 1つの塗りつぶし操作。色は RGB 0..1 の配列そのまま。 */
    record Fill(float[] rgb, float left, float bottom, float right, float top) {
        float width()  { return right - left; }
        float height() { return top - bottom; }
        /** 白（紙の色）そのものか。白の塗りはインクを載せないので汚れの原因にならない。 */
        boolean isWhite() {
            for (float c : rgb) if (c < 0.999f) return false;
            return rgb.length > 0;
        }
        String describe() {
            StringBuilder sb = new StringBuilder("rgb(");
            for (int i = 0; i < rgb.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(Math.round(rgb[i] * 255));
            }
            return sb.append(") ").append(String.format("%.1f×%.1fpt at (%.1f,%.1f)",
                    width(), height(), left, bottom)).toString();
        }
    }

    private PdfInkProbe() {}

    static List<Fill> readFills(byte[] pdf) {
        List<Fill> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(new IEventListener() {
                    @Override public void eventOccurred(IEventData data, EventType type) {
                        if (type != EventType.RENDER_PATH) return;
                        PathRenderInfo info = (PathRenderInfo) data;
                        if ((info.getOperation() & PathRenderInfo.FILL) == 0) return;
                        float minX = Float.MAX_VALUE, minY = Float.MAX_VALUE;
                        float maxX = -Float.MAX_VALUE, maxY = -Float.MAX_VALUE;
                        boolean any = false;
                        for (Subpath sp : info.getPath().getSubpaths()) {
                            for (Point pt : sp.getPiecewiseLinearApproximation()) {
                                // 座標は変換行列を掛けて紙の座標へ直す
                                var m = info.getCtm();
                                float x = (float) (pt.getX() * m.get(0) + pt.getY() * m.get(3) + m.get(6));
                                float y = (float) (pt.getX() * m.get(1) + pt.getY() * m.get(4) + m.get(7));
                                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
                                any = true;
                            }
                        }
                        if (!any) return;
                        Color c = info.getFillColor();
                        out.add(new Fill(c == null ? new float[0] : c.getColorValue(),
                                minX, minY, maxX, maxY));
                    }
                    @Override public Set<EventType> getSupportedEvents() {
                        return Set.of(EventType.RENDER_PATH);
                    }
                }).processPageContent(doc.getPage(p));
            }
        } catch (Exception e) {
            throw new IllegalStateException("PDF の塗りつぶしの読み取りに失敗", e);
        }
        return out;
    }

    /** 紙にインクを載せるベタ面（＝白以外の塗り）だけ。 */
    static List<Fill> inkedFills(byte[] pdf) {
        return readFills(pdf).stream().filter(f -> !f.isWhite()).toList();
    }

    /**
     * この紙にベタ面が 1 つも無いことを確かめる（大王裁定 2026-09-15・64-0）。
     *
     * <p>4 帳票（伝票・支払明細書・請求書・改価リスト）で同じことを確かめるので、
     * 落とし方をここへ一本化する。<b>在ったら中身を全部並べて落とす</b> ——
     * 「何枚あるか」だけだと、直す人がどのセルか探すところからやり直しになる。</p>
     */
    static void assertNoInkedFill(byte[] pdf, String paperName) {
        List<Fill> inked = inkedFills(pdf);
        if (!inked.isEmpty()) {
            throw new AssertionError(paperName + " の紙にベタ面が " + inked.size()
                    + " 枚ある（大王裁定 2026-09-15: 現場のプリンタではインクが汚れて出る）: "
                    + inked.stream().map(Fill::describe).collect(java.util.stream.Collectors.joining(" / ")));
        }
    }

    /**
     * 上下に並ぶ表で、<b>下の表の区切りが上の表の縦線に乗っている</b>ことを確かめる。
     *
     * <p>線が紙の下まで通らない帳票は必ず素人くさく見える（大王裁定 2026-09-15・68-5）。
     * 伝票のフッターで実際に起きていた欠陥で、幅の比率を勘で決めると再発する。</p>
     *
     * <p><b>群の分け方</b>: iText は表ごとに罫線を描くので、線分は下端の y でまとまる。
     * 下から 2 群を「下の表」「上の表」として比べる。1 枚もので上下に 2 つ表が在る紙
     * （支払明細書・請求書）はそのまま合計表と明細表になり、表が 1 つだけの紙
     * （改価リスト）は<b>見出し行と本体</b>になる —— どちらも「列の境目が揃っているか」
     * を見ているので意味は同じ。</p>
     *
     * <p>⚠️ <b>3 連伝票には使わない。</b> あれは 1 枚に区画が 3 つ積まれており、
     * 下から 2 群は最下段（計量票）の中だけになる。伝票は
     * {@code PdfServicePaperInkGuardTest} が区画を限定して自前で見ている。</p>
     */
    static void assertLowerTableAlignsWithUpper(byte[] pdf, String paperName) {
        List<VLine> lines = readVerticalLines(pdf);
        if (lines.isEmpty()) {
            throw new AssertionError(paperName + ": 縦罫線が 1 本も読めない"
                    + "（検査が空振りしている。紙の作りが変わっていないか確かめること）");
        }
        // 下端 2pt 以内を同じ表とみなして束ねる（外枠と内側の罫線で 1pt ずれる）。
        java.util.TreeMap<Float, java.util.TreeSet<Float>> bands = new java.util.TreeMap<>();
        for (VLine line : lines) {
            Float key = bands.keySet().stream()
                    .filter(k -> Math.abs(k - line.bottom()) <= 2f).findFirst().orElse(line.bottom());
            bands.computeIfAbsent(key, k -> new java.util.TreeSet<>()).add(line.x());
        }
        if (bands.size() < 2) {
            throw new AssertionError(paperName + ": 比べる表が 1 つしか無い"
                    + "（この検査は上下に並ぶ 2 つの表を前提にしている）");
        }
        var iterator = bands.entrySet().iterator();
        var lower = iterator.next();
        var upper = iterator.next();
        // 左右の端は除いて、<b>内側の区切りだけ</b>を見る（伝票の守衛と同じ規律）。
        // 右に寄せて置いた独立のブロックは、その左端が上の表の線に乗らないのが普通で、
        // そこまで要求すると「線を通す」ではなく「表を全幅にする」を強いてしまう。
        List<Float> dividers = new ArrayList<>(lower.getValue());
        if (dividers.size() >= 2) {
            dividers = dividers.subList(1, dividers.size() - 1);
        }
        for (float divider : dividers) {
            boolean found = upper.getValue().stream().anyMatch(x -> Math.abs(x - divider) < 0.5f);
            if (!found) {
                float nearest = upper.getValue().stream()
                        .min(java.util.Comparator.comparingDouble(x -> Math.abs(x - divider)))
                        .orElse(Float.NaN);
                throw new AssertionError(String.format(
                        "%s: 下の表の区切り x=%.2f が上の表のどの縦線にも乗っていない"
                        + "（最寄り %.2f から %.1fpt = %.1fmm ずれ）。線が紙の下まで通らない。"
                        + " 上の表の縦線: %s",
                        paperName, divider, nearest, Math.abs(nearest - divider),
                        Math.abs(nearest - divider) / 2.8346f, upper.getValue()));
            }
        }
    }

    /** 検査したそのバイトを target/paper-ink-guard/ へ残す（紙を目で見たい人のため）。 */
    static void keep(byte[] pdf, String fileName) {
        try {
            java.nio.file.Path out = java.nio.file.Path.of("target", "paper-ink-guard", fileName);
            java.nio.file.Files.createDirectories(out.getParent());
            java.nio.file.Files.write(out, pdf);
        } catch (java.io.IOException failure) {
            throw new IllegalStateException("検査した PDF を残せない: " + fileName, failure);
        }
    }

    /** 1本の縦罫線（紙の座標）。表の縦線が下まで通っているかを測るため。 */
    record VLine(float x, float bottom, float top) {
        float length() { return top - bottom; }
    }

    /**
     * 縦罫線を読む。iText は各セルの罫線を個別の stroke として描くので、
     * 同じ x に短い線が積み重なる。ここでは1本ずつそのまま返す。
     */
    static List<VLine> readVerticalLines(byte[] pdf) {
        List<VLine> out = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int p = 1; p <= doc.getNumberOfPages(); p++) {
                new PdfCanvasProcessor(new IEventListener() {
                    @Override public void eventOccurred(IEventData data, EventType type) {
                        if (type != EventType.RENDER_PATH) return;
                        PathRenderInfo info = (PathRenderInfo) data;
                        if (info.getOperation() != PathRenderInfo.STROKE
                                && (info.getOperation() & PathRenderInfo.STROKE) == 0) return;
                        var m = info.getCtm();
                        for (Subpath sp : info.getPath().getSubpaths()) {
                            List<Point> pts = (List<Point>) sp.getPiecewiseLinearApproximation();
                            for (int i = 0; i + 1 < pts.size(); i++) {
                                Point a = pts.get(i), b = pts.get(i + 1);
                                float ax = (float) (a.getX() * m.get(0) + a.getY() * m.get(3) + m.get(6));
                                float ay = (float) (a.getX() * m.get(1) + a.getY() * m.get(4) + m.get(7));
                                float bx = (float) (b.getX() * m.get(0) + b.getY() * m.get(3) + m.get(6));
                                float by = (float) (b.getX() * m.get(1) + b.getY() * m.get(4) + m.get(7));
                                if (Math.abs(ax - bx) < 0.05f && Math.abs(ay - by) > 0.5f) {
                                    out.add(new VLine((ax + bx) / 2f, Math.min(ay, by), Math.max(ay, by)));
                                }
                            }
                        }
                    }
                    @Override public Set<EventType> getSupportedEvents() {
                        return Set.of(EventType.RENDER_PATH);
                    }
                }).processPageContent(doc.getPage(p));
            }
        } catch (Exception e) {
            throw new IllegalStateException("PDF の縦罫線の読み取りに失敗", e);
        }
        return out;
    }
}
