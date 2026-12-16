package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("紙に刷る証件の写し: 軽くするが、読めない・軽くならない物は原図のまま刷る")
class IdImageForPrintTest {

    @Test
    @DisplayName("🔴 大きい原図は長辺 1200px になり、縦横比は変わらず軽くなる")
    void largeIsShrunk() throws Exception {
        byte[] original = image(1568, 989);
        byte[] print = IdImageThumbnailer.forPrint(original);
        BufferedImage read = ImageIO.read(new ByteArrayInputStream(print));
        assertThat(read.getWidth()).isEqualTo(IdImageThumbnailer.PRINT_EDGE_PIXELS);
        assertThat(read.getHeight()).isEqualTo(757);
        assertThat(print.length).isLessThan(original.length);
    }

    @Test
    @DisplayName("読めない物と、縮めても軽くならない物は、渡された物をそのまま返す")
    void fallsBackToOriginal() throws Exception {
        byte[] junk = {1, 2, 3};
        assertThat(IdImageThumbnailer.forPrint(junk)).isSameAs(junk);
        byte[] once = IdImageThumbnailer.forPrint(image(1568, 989));
        byte[] tiny = flatPng();
        assertThat(IdImageThumbnailer.forPrint(tiny)).isSameAs(tiny);
        assertThat(IdImageThumbnailer.forPrint(once).length).isLessThanOrEqualTo(once.length);
    }

    private static byte[] image(int w, int h) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Random random = new Random(7);
        for (int x = 0; x < w; x++) for (int y = 0; y < h; y++) img.setRGB(x, y, random.nextInt(0x1000000));
        return write(img, "jpeg");
    }

    private static byte[] flatPng() throws Exception {
        return write(new BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB), "png");
    }

    private static byte[] write(BufferedImage img, String format) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, format, out);
        return out.toByteArray();
    }
}
