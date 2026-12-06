package com.scrapmetalrecycling.util;

import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Iterator;

/**
 * 画素数の予算を守って画像を展開する（取引履歴改版 2026-10-10・規格 §3.7-3 で {@code CustomerPhotoThumbService} から抜き出した）。
 *
 * <p>{@link ImageIO#read} は全部展開してから寸法が分かるので、解凍爆弾に対しては手遅れになる。
 * だから<b>ヘッダの寸法を先に読み</b>、予算を超える物は展開せずに諦める（{@code null}）。</p>
 *
 * <p>縮小が目的の呼び出し（小図）は {@code targetLongEdge} を渡す。{@link ImageReadParam#setSourceSubsampling}
 * で間引いて読むので、元が 2000px でも展開後は目標の 2 倍程度で済む（縮小の画質のために 2 倍は残す）。</p>
 *
 * <p>⚠️ 使い手は {@code CustomerPhotoThumbService}（顧客写真）と {@link IdImageThumbnailer}（証件の小図）の 2 つ。
 * {@code IdDocumentOcrService} の同名の私有メソッドは今回は寄せていない（意味が同じか未照合）。3 つ目の写しを作らないこと。</p>
 */
public final class ImageDecodeBudget {

    private ImageDecodeBudget() {}

    /** 間引かずに展開する（従来の顧客写真と同じ挙動） */
    public static BufferedImage decode(byte[] original, long maxDecodedPixels) throws IOException {
        return decode(original, maxDecodedPixels, 0);
    }

    /**
     * @param original         画像のバイト列
     * @param maxDecodedPixels ヘッダの幅×高さがこれを超えたら展開しない
     * @param targetLongEdge   0 以下なら間引かない。正なら長辺がこの 2 倍を下回らない範囲で間引いて読む
     * @return 展開した画像。読めない形式・予算超えは {@code null}
     */
    public static BufferedImage decode(byte[] original, long maxDecodedPixels, int targetLongEdge) throws IOException {
        if (original == null || original.length == 0) return null;
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(original))) {
            if (in == null) return null;
            Iterator<ImageReader> readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) return null;
            ImageReader reader = readers.next();
            try {
                reader.setInput(in);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                long pixels = (long) width * height;
                if (pixels > maxDecodedPixels) return null;
                ImageReadParam param = reader.getDefaultReadParam();
                int step = subsamplingStep(Math.max(width, height), targetLongEdge);
                if (step > 1) param.setSourceSubsampling(step, step, 0, 0);
                return reader.read(0, param);
            } finally {
                reader.dispose();
            }
        }
    }

    /** 長辺 {@code longest} を {@code target} の 2 倍以上に保てる最大の間引き幅（1 = 間引かない） */
    static int subsamplingStep(int longest, int target) {
        if (target <= 0 || longest <= 0) return 1;
        return Math.max(1, longest / (target * 2));
    }
}
