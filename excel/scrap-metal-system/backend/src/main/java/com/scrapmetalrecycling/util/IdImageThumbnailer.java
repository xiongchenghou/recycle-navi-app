package com.scrapmetalrecycling.util;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.Image;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;

/**
 * 証件の写しの<b>小図</b>（取引履歴の「証件」列・規格 §3.7-3）。
 *
 * <p>原図は平均 344KB・最大 793KB（Q の本番実測）。1 頁 50 行をそのまま送ると約 17MB になるので、
 * 後端で長辺 {@value #EDGE_PIXELS}px の JPEG（品質 {@value #QUALITY}）へ縮めて送る。格子は 52×34 で、
 * 2 倍密度の画面でも 160px あれば足りる。</p>
 *
 * <p>展開は {@link ImageDecodeBudget}（予算の検査 → 間引き読み）。読めない・予算超えは {@code null} ——
 * 1 枚が壊れていても一覧は出す（小図は見分けの材料で、これが理由で履歴が見られなくなる方が困る）。</p>
 */
public final class IdImageThumbnailer {

    private IdImageThumbnailer() {}

    /** 小図の長辺 */
    public static final int EDGE_PIXELS = 160;

    /** JPEG 品質 */
    public static final float QUALITY = 0.75f;

    public static final String MIME = "image/jpeg";

    /** 縮めた結果。{@code base64} は data URL の頭を付けない裸の base64 */
    public record Thumb(String base64, int width, int height) {}

    /** 候補行の小図の長辺（開単の候補・司機の顔。枠 120×78 を 2 倍密度でも滲ませない） */
    public static final int CANDIDATE_EDGE_PIXELS = 320;

    /** 例外は投げない。作れなければ {@code null} */
    public static Thumb make(byte[] original, long maxDecodedPixels) {
        return make(original, maxDecodedPixels, EDGE_PIXELS);
    }

    /** 長辺を指定する版。例外は投げない。作れなければ {@code null} */
    public static Thumb make(byte[] original, long maxDecodedPixels, int edgePixels) {
        try {
            Jpeg small = shrink(original, maxDecodedPixels, edgePixels, QUALITY);
            return small == null ? null
                    : new Thumb(Base64.getEncoder().encodeToString(small.bytes()), small.width(), small.height());
        } catch (Exception e) {
            return null;
        }
    }

    /** 紙に刷る証件の長辺。本人確認書の枠（幅 240pt）で 360dpi あり、刷った字は原図と見分けがつかない */
    public static final int PRINT_EDGE_PIXELS = 1200;

    /** 紙に刷る証件の JPEG 品質 */
    public static final float PRINT_QUALITY = 0.85f;

    private static final long PRINT_MAX_DECODED_PIXELS = 40_000_000L;

    /**
     * 紙へ貼る大きさへ縮めた写し。保存してある原図は変えない。
     * 元から小さい・読めない・縮めても軽くならないときは<b>渡された物をそのまま返す</b>（紙を止めない）。
     */
    public static byte[] forPrint(byte[] original) {
        try {
            Jpeg small = shrink(original, PRINT_MAX_DECODED_PIXELS, PRINT_EDGE_PIXELS, PRINT_QUALITY);
            return small == null || small.bytes().length >= original.length ? original : small.bytes();
        } catch (Exception e) {
            return original;
        }
    }

    private record Jpeg(byte[] bytes, int width, int height) {}

    private static Jpeg shrink(byte[] original, long maxDecodedPixels, int edgePixels, float quality) throws IOException {
        BufferedImage source = ImageDecodeBudget.decode(original, maxDecodedPixels, edgePixels);
        if (source == null) return null;
        int longest = Math.max(source.getWidth(), source.getHeight());
        double scale = longest <= edgePixels ? 1.0 : (double) edgePixels / longest;
        int width = Math.max(1, (int) Math.round(source.getWidth() * scale));
        int height = Math.max(1, (int) Math.round(source.getHeight() * scale));

        Image scaled = source.getScaledInstance(width, height, Image.SCALE_SMOOTH);
        BufferedImage target = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = target.createGraphics();
        try {
            // 透過 PNG の抜けを黒にしない（JPEG は透過を持てない）
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, width, height);
            g.drawImage(scaled, 0, 0, null);
        } finally {
            g.dispose();
        }

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (ImageOutputStream ios = ImageIO.createImageOutputStream(out)) {
            writer.setOutput(ios);
            ImageWriteParam param = writer.getDefaultWriteParam();
            if (param.canWriteCompressed()) {
                param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                param.setCompressionQuality(quality);
            }
            writer.write(null, new IIOImage(target, null, null), param);
        } finally {
            writer.dispose();
        }
        return out.size() == 0 ? null : new Jpeg(out.toByteArray(), width, height);
    }
}
