package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Optional;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 来場カメラの 1 コマから、ナンバーの小さな切り抜きだけを作る。
 *
 * <p>大王の裁定（2026-11-10）: <b>原図は読み終えたら残さない。残すのはナンバーの小図だけ</b>。
 * だからここは「切り抜けなければ何も返さない」—— 全景を縮めて代わりに返すことはしない。</p>
 */
class YardPlateCropTest {

    /** 暗い地に、白い「ナンバー」を 1 枚置いた 1920×1080 のコマ。 */
    private static byte[] frameWithPlate(int x, int y, int w, int h) throws Exception {
        BufferedImage img = new BufferedImage(1920, 1080, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(30, 30, 30));
        g.fillRect(0, 0, 1920, 1080);
        g.setColor(Color.WHITE);
        g.fillRect(x, y, w, h);
        g.dispose();
        return jpeg(img);
    }

    private static byte[] jpeg(BufferedImage img) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpeg", out);
        return out.toByteArray();
    }

    private static BufferedImage decode(byte[] bytes) throws Exception {
        return ImageIO.read(new ByteArrayInputStream(bytes));
    }

    @Test
    void 枠のまわりだけを切り抜く() throws Exception {
        // ナンバーは画面の右上寄り (1400,300) に 240×60（4:1）。
        // 🔴 真ん中に置かないこと —— 全景を縮めただけでも「真ん中は白・角は暗い」が成り立ってしまい、
        //    切り抜きを外す変異がこの試験を通り抜けた（2026-11-10 の変異 M11）
        byte[] frame = frameWithPlate(1400, 300, 240, 60);
        Optional<byte[]> crop = YardPlateCrop.crop(frame,
                1400.0 / 1920, 300.0 / 1080, 1640.0 / 1920, 360.0 / 1080);

        assertThat(crop).isPresent();
        assertThat(crop.get().length).isLessThanOrEqualTo(YardPlateCrop.MAX_BYTES);
        BufferedImage out = decode(crop.get());
        assertThat(out.getWidth()).isLessThanOrEqualTo(YardPlateCrop.MAX_WIDTH);
        // 余白つきの枠は 360×108（3.3:1）。全景を縮めただけなら 16:9（1.78:1）のまま
        assertThat((double) out.getWidth() / out.getHeight()).isBetween(2.9, 3.8);
        // 真ん中は白いナンバー、角は暗い地
        int center = out.getRGB(out.getWidth() / 2, out.getHeight() / 2) & 0xFF;
        int corner = out.getRGB(2, 2) & 0xFF;
        assertThat(center).isGreaterThan(200);
        assertThat(corner).isLessThan(80);
        // 白いナンバーが絵の 3 割以上を占める（全景なら 1% に満たない）
        long white = 0;
        for (int y = 0; y < out.getHeight(); y++) {
            for (int x = 0; x < out.getWidth(); x++) {
                if ((out.getRGB(x, y) & 0xFF) > 200) white++;
            }
        }
        assertThat((double) white / (out.getWidth() * out.getHeight())).isGreaterThan(0.3);
    }

    @Test
    void 枠が無い_壊れている_逆さまなら何も返さない() throws Exception {
        byte[] frame = frameWithPlate(960, 540, 192, 96);
        assertThat(YardPlateCrop.crop(frame, null, 0.5, 0.6, 0.6)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, 0.6, 0.5, 0.5, 0.6)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, 0.5, 0.6, 0.6, 0.5)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, Double.NaN, 0.5, 0.6, 0.6)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, 0.5, 0.5, 0.5001, 0.5001)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, 5.0, 5.0, 6.0, 6.0)).isEmpty();
    }

    @Test
    void 枠が画面の大半なら_全景を残すことになるので返さない() throws Exception {
        byte[] frame = frameWithPlate(960, 540, 192, 96);
        assertThat(YardPlateCrop.crop(frame, 0.0, 0.0, 1.0, 1.0)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, 0.1, 0.1, 0.8, 0.8)).isEmpty();
    }

    @Test
    void 画像でないバイトなら何も返さない() {
        assertThat(YardPlateCrop.crop(new byte[] {1, 2, 3, 4}, 0.4, 0.4, 0.6, 0.5)).isEmpty();
        assertThat(YardPlateCrop.crop(null, 0.4, 0.4, 0.6, 0.5)).isEmpty();
    }

    @Test
    void 圧縮しにくい絵でも上限のバイト数に収める() throws Exception {
        BufferedImage img = new BufferedImage(3840, 2160, BufferedImage.TYPE_INT_RGB);
        Random random = new Random(7);
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                img.setRGB(x, y, random.nextInt(0xFFFFFF));
            }
        }
        Optional<byte[]> crop = YardPlateCrop.crop(jpeg(img), 0.3, 0.3, 0.7, 0.6);
        assertThat(crop).isPresent();
        assertThat(crop.get().length).isLessThanOrEqualTo(YardPlateCrop.MAX_BYTES);
        assertThat(decode(crop.get())).isNotNull();
    }

    // ── 2026-11-18 手で変異を入れて「壊しても緑のまま」だった所（どれも 1 度赤を見てから足した） ──

    @Test
    void 大きく切り抜いても_幅は上限まで縮める() throws Exception {
        // 余白つきで 576px になる枠（既存の試験の枠は 360px で、上限 480px に届いていなかった）
        byte[] frame = frameWithPlate(800, 400, 384, 96);
        Optional<byte[]> crop = YardPlateCrop.crop(frame, 800.0 / 1920, 400.0 / 1080, 1184.0 / 1920, 496.0 / 1080);
        assertThat(crop).isPresent();
        assertThat(decode(crop.get()).getWidth()).isEqualTo(YardPlateCrop.MAX_WIDTH);
    }

    @Test
    void 枠が細すぎれば_大きな絵でも返さない() throws Exception {
        BufferedImage img = new BufferedImage(4000, 3000, BufferedImage.TYPE_INT_RGB);
        // 幅 0.008（< 0.01）。4000px なら余白つきで 48px あり、画素の下限には掛からない
        assertThat(YardPlateCrop.crop(jpeg(img), 0.5, 0.5, 0.508, 0.51)).isEmpty();
    }

    @Test
    void 切り抜きが16画素に満たなければ返さない() throws Exception {
        BufferedImage img = new BufferedImage(100, 100, BufferedImage.TYPE_INT_RGB);
        assertThat(YardPlateCrop.crop(jpeg(img), 0.4, 0.4, 0.45, 0.5)).isEmpty();
    }

    @Test
    void 画面から大きくはみ出した座標は丸めずに捨てる() throws Exception {
        byte[] frame = frameWithPlate(0, 0, 192, 96);
        assertThat(YardPlateCrop.crop(frame, -0.1, 0.0, 0.1, 0.09)).isEmpty();
        assertThat(YardPlateCrop.crop(frame, -0.04, 0.0, 0.1, 0.09)).isPresent();   // 少しのはみ出しは丸める
    }

    @Test
    void 画素数の上限を超える絵は読まない() throws Exception {
        // 7000×6000＝4,200 万画素（上限 4,000 万）。1 ビットの PNG なので試験の記憶は小さい
        BufferedImage img = new BufferedImage(7000, 6000, BufferedImage.TYPE_BYTE_BINARY);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        assertThat(YardPlateCrop.crop(out.toByteArray(), 0.4, 0.4, 0.5, 0.45)).isEmpty();
    }
    // ───── 読み直し用（原寸・保存しない） ─────

    @Test
    void 読み直し用は枠のまわりを原寸のまま切る_縮めない() throws Exception {
        // 右上寄り (1400,300) に 240×60。余白は横 0.8 倍・縦 1.5 倍 → 1208〜1832 × 210〜450
        byte[] frame = frameWithPlate(1400, 300, 240, 60);
        BufferedImage out = decode(YardPlateCrop.focus(frame,
                1400.0 / 1920, 300.0 / 1080, 1640.0 / 1920, 360.0 / 1080).orElseThrow());
        assertThat(out.getWidth()).isBetween(622, 626);
        assertThat(out.getHeight()).isBetween(238, 242);
        // 真ん中（ナンバー）は白・左上の角（余白）は暗い＝切った場所が合っている
        assertThat(new Color(out.getRGB(out.getWidth() / 2, out.getHeight() / 2)).getRed()).isGreaterThan(200);
        assertThat(new Color(out.getRGB(3, 3)).getRed()).isLessThan(80);
    }

    @Test
    void 読み直し用も_枠が無い_大きすぎる_全景と変わらないなら作らない() throws Exception {
        byte[] frame = frameWithPlate(1400, 300, 240, 60);
        assertThat(YardPlateCrop.focus(frame, null, 0.3, 0.8, 0.4)).isEmpty();
        assertThat(YardPlateCrop.focus(frame, 0.8, 0.3, 0.7, 0.4)).as("逆さま").isEmpty();
        assertThat(YardPlateCrop.focus(frame, 0.1, 0.1, 0.6, 0.6)).as("枠が画面の 1/4 超").isEmpty();
        assertThat(YardPlateCrop.focus(frame, 0.3, 0.3, 0.7, 0.45))
                .as("余白込みで横 1,600 画素を超える＝縮めずに渡せない").isEmpty();
        assertThat(YardPlateCrop.focus(new byte[] {1, 2, 3}, 0.4, 0.4, 0.5, 0.5)).as("壊れた絵").isEmpty();
    }

    // ───── 分块読み（大王 2026-12-04「车大小、牌高低、停的位置每次都不同」）─────

    @org.junit.jupiter.api.Test
    void 横幅と高さが画面の20パーセントまでの枠は_どこに在ってもどれか1区画に丸ごと入る() {
        int checked = 0;
        for (double w = 0.02; w <= 0.2001; w += 0.03) {
            for (double h = 0.01; h <= 0.2001; h += 0.03) {
                for (double l = 0; l + w <= 1.0001; l += 0.01) {
                    for (double t = 0; t + h <= 1.0001; t += 0.01) {
                        double r = l + w, b = t + h;
                        final double fl = l, ft = t;
                        boolean inside = YardPlateCrop.TILES.stream().anyMatch(a ->
                                fl >= a[0] - 1e-9 && ft >= a[1] - 1e-9 && r <= a[2] + 1e-9 && b <= a[3] + 1e-9);
                        org.assertj.core.api.Assertions.assertThat(inside)
                                .as("枠 %.2f,%.2f 幅 %.2f 高 %.2f", l, t, w, h).isTrue();
                        checked++;
                    }
                }
            }
        }
        org.assertj.core.api.Assertions.assertThat(checked).as("母数").isGreaterThan(10_000);
        org.assertj.core.api.Assertions.assertThat(YardPlateCrop.TILES).hasSize(4);
    }

    @org.junit.jupiter.api.Test
    void 区画は原寸で切り_区画の中の枠を全景の割合へ直せる() throws Exception {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(1000, 500, java.awt.image.BufferedImage.TYPE_INT_RGB), "jpg", out);
        byte[] cut = YardPlateCrop.tile(out.toByteArray(), YardPlateCrop.TILES.get(1)).orElseThrow();
        java.awt.image.BufferedImage img = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(cut));
        org.assertj.core.api.Assertions.assertThat(img.getWidth()).isEqualTo(600);
        org.assertj.core.api.Assertions.assertThat(img.getHeight()).isEqualTo(300);
        double[] whole = YardPlateCrop.toWhole(new double[] {0.4, 0.4, 1.0, 1.0}, new double[] {0.5, 0.25, 0.75, 0.5});
        org.assertj.core.api.Assertions.assertThat(whole).containsExactly(
                new double[] {0.7, 0.55, 0.85, 0.7}, org.assertj.core.api.Assertions.within(1e-9));
        org.assertj.core.api.Assertions.assertThat(YardPlateCrop.tile(null, YardPlateCrop.TILES.get(0))).isEmpty();
        org.assertj.core.api.Assertions.assertThat(YardPlateCrop.tile("壊れた".getBytes(), YardPlateCrop.TILES.get(0))).isEmpty();
    }
}
