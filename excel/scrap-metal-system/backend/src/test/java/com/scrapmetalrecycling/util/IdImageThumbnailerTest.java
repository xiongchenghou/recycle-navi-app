package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件の小図（{@link IdImageThumbnailer}）と、展開の予算（{@link ImageDecodeBudget}）。
 */
@DisplayName("証明書の小図: 長辺 160px の JPEG・予算超えは作らない")
class IdImageThumbnailerTest {

    static byte[] image(int width, int height, String format) throws Exception {
        BufferedImage img = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, width, height);
        g.setColor(Color.BLUE);
        g.fillRect(width / 4, height / 4, width / 2, height / 2);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, format, out);
        return out.toByteArray();
    }

    @Test
    @DisplayName("横長の原図は長辺 160px へ縮み、出力は JPEG（頭が FF D8・ImageIO で読み戻せる）")
    void shrinksTheLongEdgeTo160AsJpeg() throws Exception {
        IdImageThumbnailer.Thumb t = IdImageThumbnailer.make(image(1600, 1000, "jpeg"), 20_000_000L);
        assertThat(t).isNotNull();
        assertThat(t.width()).isEqualTo(160);
        assertThat(t.height()).isEqualTo(100);
        byte[] jpeg = Base64.getDecoder().decode(t.base64());
        assertThat(jpeg[0] & 0xFF).isEqualTo(0xFF);
        assertThat(jpeg[1] & 0xFF).isEqualTo(0xD8);
        BufferedImage back = ImageIO.read(new ByteArrayInputStream(jpeg));
        assertThat(back.getWidth()).isEqualTo(160);
        assertThat(back.getHeight()).isEqualTo(100);
        // 1 枚は数 KB（原図は平均 344KB）。ここで 30KB を超えるなら品質か寸法の設定が崩れている
        assertThat(jpeg.length).isLessThan(30_000);
    }

    @Test
    @DisplayName("縦長も長辺（高さ）で縮む")
    void portraitUsesHeight() throws Exception {
        IdImageThumbnailer.Thumb t = IdImageThumbnailer.make(image(800, 1600, "png"), 20_000_000L);
        assertThat(t).isNotNull();
        assertThat(t.height()).isEqualTo(160);
        assertThat(t.width()).isEqualTo(80);
    }

    @Test
    @DisplayName("小さい原図は引き伸ばさない")
    void doesNotUpscale() throws Exception {
        IdImageThumbnailer.Thumb t = IdImageThumbnailer.make(image(120, 80, "png"), 20_000_000L);
        assertThat(t).isNotNull();
        assertThat(t.width()).isEqualTo(120);
        assertThat(t.height()).isEqualTo(80);
    }

    @Test
    @DisplayName("🔴 予算超え・壊れたバイト・空は作らずに null（例外を投げない）")
    void overBudgetOrBrokenGivesNull() throws Exception {
        assertThat(IdImageThumbnailer.make(image(1600, 1000, "jpeg"), 1_000_000L)).isNull();
        assertThat(IdImageThumbnailer.make(new byte[]{1, 2, 3, 4}, 20_000_000L)).isNull();
        assertThat(IdImageThumbnailer.make(new byte[0], 20_000_000L)).isNull();
        assertThat(IdImageThumbnailer.make(null, 20_000_000L)).isNull();
    }

    @Test
    @DisplayName("間引き幅: 目標の 2 倍を下回らない最大（2000px→6・320px 以下は間引かない）")
    void subsamplingKeepsTwiceTheTarget() throws Exception {
        assertThat(ImageDecodeBudget.subsamplingStep(2000, 160)).isEqualTo(6);
        assertThat(ImageDecodeBudget.subsamplingStep(320, 160)).isEqualTo(1);
        assertThat(ImageDecodeBudget.subsamplingStep(319, 160)).isEqualTo(1);
        assertThat(ImageDecodeBudget.subsamplingStep(2000, 0)).isEqualTo(1);
        // 実際に間引いて読むと、展開後の長辺は目標の 2 倍以上・原図より小さい
        BufferedImage decoded = ImageDecodeBudget.decode(image(2000, 1200, "jpeg"), 20_000_000L, 160);
        assertThat(decoded.getWidth()).isBetween(320, 400);
        // 間引かない呼び方は原寸のまま（顧客写真の従来の挙動）
        assertThat(ImageDecodeBudget.decode(image(2000, 1200, "jpeg"), 20_000_000L).getWidth()).isEqualTo(2000);
    }
}
