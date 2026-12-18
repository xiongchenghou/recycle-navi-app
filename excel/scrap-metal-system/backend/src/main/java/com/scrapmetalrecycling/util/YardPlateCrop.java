package com.scrapmetalrecycling.util;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Iterator;
import java.util.List;
import java.util.Optional;

/**
 * 来場カメラの 1 コマから、ナンバーの小さな切り抜きだけを作る。
 *
 * <p>大王の裁定（2026-11-10 問答卡「只留车牌小图 14 天」）: 原図は読み終えたら残さない。
 * 残すのは、操作員が「カメラは何と読んだか」を見比べるための<b>ナンバーの小図だけ</b>。</p>
 *
 * <p>だからここは<b>切り抜けなければ何も返さない</b>。全景を縮めて代わりに返すと、
 * 人や他の車が写った絵が「小図」の名前で 7 日残ることになる。枠が画面の大半を占める
 * （＝切り抜きが全景と変わらない）ときも同じ理由で返さない。</p>
 */
public final class YardPlateCrop {

    /** {@code yard_vehicle_event_frames.thumb_bytes} の CHECK と同じ（V80）。 */
    public static final int MAX_BYTES = 24_576;
    /** 小図の横幅の上限。見比べるのに足り、全景の代わりにはならない大きさ。 */
    public static final int MAX_WIDTH = 480;

    /** 枠が画面に占めてよい面積の上限。これを超える枠は「ナンバーの枠」として信用しない。 */
    static final double MAX_BOX_AREA = 0.25;
    /** 枠の最小の幅・高さ（画面に対する割合）。これより小さい枠は読み違い。 */
    static final double MIN_BOX_WIDTH = 0.01;
    static final double MIN_BOX_HEIGHT = 0.005;
    /** 枠のまわりに足す余白（枠の幅・高さに対する割合）。モデルの枠は数 % ずれる。 */
    static final double PAD_X = 0.25;
    static final double PAD_Y = 0.40;
    /** 展開してよい画素数。8K（3,300 万画素）まで。 */
    static final long MAX_PIXELS = 40_000_000L;
    private static final int MIN_WIDTH = 120;

    private YardPlateCrop() {}

    /**
     * @param left   枠の左端（画面の左端を 0・右端を 1 とする割合）
     * @param top    枠の上端（上端を 0・下端を 1）
     * @return 切り抜いた JPEG（{@link #MAX_BYTES} 以内）。作れなければ空
     */
    public static Optional<byte[]> crop(byte[] image, Double left, Double top, Double right, Double bottom) {
        if (image == null || image.length == 0) return Optional.empty();
        if (!usable(left) || !usable(top) || !usable(right) || !usable(bottom)) return Optional.empty();
        double l = clamp(left), t = clamp(top), r = clamp(right), b = clamp(bottom);
        double boxW = r - l, boxH = b - t;
        if (boxW < MIN_BOX_WIDTH || boxH < MIN_BOX_HEIGHT) return Optional.empty();
        if (boxW * boxH > MAX_BOX_AREA) return Optional.empty();
        try {
            BufferedImage source = decodeWithinBudget(image);
            if (source == null) return Optional.empty();
            int w = source.getWidth(), h = source.getHeight();
            int x0 = (int) Math.floor(clamp(l - boxW * PAD_X) * w);
            int y0 = (int) Math.floor(clamp(t - boxH * PAD_Y) * h);
            int x1 = (int) Math.ceil(clamp(r + boxW * PAD_X) * w);
            int y1 = (int) Math.ceil(clamp(b + boxH * PAD_Y) * h);
            int cw = x1 - x0, ch = y1 - y0;
            if (cw < 16 || ch < 8) return Optional.empty();
            BufferedImage cut = source.getSubimage(x0, y0, cw, ch);

            int width = Math.min(cw, MAX_WIDTH);
            while (true) {
                BufferedImage scaled = scaleTo(cut, width);
                for (float quality = 0.85f; quality >= 0.44f; quality -= 0.1f) {
                    byte[] bytes = encodeJpeg(scaled, quality);
                    if (bytes != null && bytes.length <= MAX_BYTES) return Optional.of(bytes);
                }
                // 収まらなければ縮めて焼き直す。拡大はしない
                if (width <= MIN_WIDTH) return Optional.empty();
                width = Math.max(MIN_WIDTH, (int) (width * 0.75));
            }
        } catch (Exception e) {
            // 壊れた画像・読めない形式。切り抜きが無いだけで、読み取りの結果には影響させない
            return Optional.empty();
        }
    }

    /** 読み直し用の切り抜きの余白（枠の幅・高さに対する割合）。車はほぼ止まっているが、枠は数 % ずれる */
    static final double FOCUS_PAD_X = 0.8;
    static final double FOCUS_PAD_Y = 1.5;
    /** 読み直し用の切り抜きの横幅の上限（画素）。これより広いなら縮めずに渡せない＝作らない */
    static final int FOCUS_MAX_WIDTH = 1600;

    /**
     * 「看车牌」の読み直し用（大王 2026-12-04「主要是让系统能看得清楚车牌」）。
     * 全景を AI に渡すと<b>縮められて</b>ナンバーの字が潰れる（本番 12-03: 横 3,840 画素の絵が入力トークンから見て約半分に縮み、
     * 763 枚中「全部見えた」は 69 枚）。枠のまわりだけを<b>原寸のまま</b>切って読み直す。
     *
     * <p>🔴 メモリの中で AI へ渡すだけ。保存しない（保存してよい小図は {@link #crop} だけ）。</p>
     *
     * @return 原寸の切り抜き JPEG。枠が使えない・広すぎる・全景と変わらないなら空
     */
    public static Optional<byte[]> focus(byte[] image, Double left, Double top, Double right, Double bottom) {
        if (image == null || image.length == 0) return Optional.empty();
        if (!usable(left) || !usable(top) || !usable(right) || !usable(bottom)) return Optional.empty();
        double l = clamp(left), t = clamp(top), r = clamp(right), b = clamp(bottom);
        double boxW = r - l, boxH = b - t;
        if (boxW < MIN_BOX_WIDTH || boxH < MIN_BOX_HEIGHT) return Optional.empty();
        if (boxW * boxH > MAX_BOX_AREA) return Optional.empty();
        try {
            BufferedImage source = decodeWithinBudget(image);
            if (source == null) return Optional.empty();
            int w = source.getWidth(), h = source.getHeight();
            int x0 = (int) Math.floor(clamp(l - boxW * FOCUS_PAD_X) * w);
            int y0 = (int) Math.floor(clamp(t - boxH * FOCUS_PAD_Y) * h);
            int x1 = (int) Math.ceil(clamp(r + boxW * FOCUS_PAD_X) * w);
            int y1 = (int) Math.ceil(clamp(b + boxH * FOCUS_PAD_Y) * h);
            int cw = x1 - x0, ch = y1 - y0;
            if (cw < 16 || ch < 8 || cw > FOCUS_MAX_WIDTH) return Optional.empty();
            // 全景の半分を超える切り抜きは、同じ絵をもう一度払って読むのと変わらない
            if ((double) cw * ch > (double) w * h * 0.5) return Optional.empty();
            BufferedImage cut = new BufferedImage(cw, ch, BufferedImage.TYPE_INT_RGB);
            Graphics2D g = cut.createGraphics();
            g.drawImage(source.getSubimage(x0, y0, cw, ch), 0, 0, null);
            g.dispose();
            return Optional.ofNullable(encodeJpeg(cut, 0.9f));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    /**
     * 分块读み用の区画（左・上・右・下の割合）。縦横 2×2・各 60%・隣と 20% 重なる。
     * 大王 2026-12-04「车大小、牌高低、停的位置每次都不同」—— 場所は決め打ちしない。
     * 画面の横幅の 20% までのナンバーは、どこに在っても<b>どれか 1 枚に丸ごと</b>入る。
     * 並びは下の段から（ナンバーは車の下のほうに在ることが多いので、先に見つかりやすい）
     */
    public static final List<double[]> TILES = List.of(
            new double[] {0.0, 0.4, 0.6, 1.0},
            new double[] {0.4, 0.4, 1.0, 1.0},
            new double[] {0.0, 0.0, 0.6, 0.6},
            new double[] {0.4, 0.0, 1.0, 0.6});

    /**
     * 全景の 1 区画を<b>原寸のまま</b>切る（分块读み用）。全景を丸ごと AI へ渡すと縮められて、小さいナンバーは
     * 「写っていない」と答えられる。区画ごとに渡せば縮み方が小さくなる。
     * 🔴 メモリの中で AI へ渡すだけ。保存しない
     */
    public static Optional<byte[]> tile(byte[] image, double[] area) {
        if (image == null || image.length == 0 || area == null || area.length != 4) return Optional.empty();
        try {
            BufferedImage source = decodeWithinBudget(image);
            if (source == null) return Optional.empty();
            int w = source.getWidth(), h = source.getHeight();
            int x0 = (int) Math.floor(clamp(area[0]) * w), y0 = (int) Math.floor(clamp(area[1]) * h);
            int x1 = (int) Math.ceil(clamp(area[2]) * w), y1 = (int) Math.ceil(clamp(area[3]) * h);
            int cw = x1 - x0, ch = y1 - y0;
            if (cw < 16 || ch < 8) return Optional.empty();
            BufferedImage cut = new BufferedImage(cw, ch, BufferedImage.TYPE_INT_RGB);
            Graphics2D g = cut.createGraphics();
            g.drawImage(source.getSubimage(x0, y0, cw, ch), 0, 0, null);
            g.dispose();
            return Optional.ofNullable(encodeJpeg(cut, 0.9f));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    /** 区画の中の枠（区画に対する割合）を、全景に対する割合へ直す */
    public static double[] toWhole(double[] area, double[] box) {
        double aw = area[2] - area[0], ah = area[3] - area[1];
        return new double[] {
                area[0] + clamp(box[0]) * aw, area[1] + clamp(box[1]) * ah,
                area[0] + clamp(box[2]) * aw, area[1] + clamp(box[3]) * ah};
    }

    private static boolean usable(Double v) {
        // 少しのはみ出しはモデルの誤差として丸める。大きく外れた値は枠ごと信用しない
        return v != null && !v.isNaN() && !v.isInfinite() && v >= -0.05 && v <= 1.05;
    }

    private static double clamp(double v) {
        return Math.max(0.0, Math.min(1.0, v));
    }

    private static BufferedImage decodeWithinBudget(byte[] bytes) throws java.io.IOException {
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            if (in == null) return null;
            Iterator<ImageReader> readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) return null;
            ImageReader reader = readers.next();
            try {
                reader.setInput(in);
                long pixels = (long) reader.getWidth(0) * reader.getHeight(0);
                if (pixels <= 0 || pixels > MAX_PIXELS) return null;
                return reader.read(0);
            } finally {
                reader.dispose();
            }
        }
    }

    private static BufferedImage scaleTo(BufferedImage cut, int width) {
        int height = Math.max(1, (int) Math.round((double) cut.getHeight() * width / cut.getWidth()));
        BufferedImage out = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g.drawImage(cut, 0, 0, width, height, null);
        g.dispose();
        return out;
    }

    private static byte[] encodeJpeg(BufferedImage image, float quality) throws java.io.IOException {
        Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) return null;
        ImageWriter writer = writers.next();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (MemoryCacheImageOutputStream stream = new MemoryCacheImageOutputStream(out)) {
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(quality);
            writer.setOutput(stream);
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return out.size() == 0 ? null : out.toByteArray();
    }
}
