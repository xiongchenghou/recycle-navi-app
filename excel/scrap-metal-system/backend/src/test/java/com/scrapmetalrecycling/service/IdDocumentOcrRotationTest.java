package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 控えの向きを読んだ向きに合わせる所（2026-09-18）。
 *
 * <p>実機で確かめた事実が出発点 —— <b>倒置のまま読ませるとモデルは別人を作る</b>。
 * だから読む前に正立させ、<b>読んだ絵と残す絵を一致させる</b>必要がある。
 * ここは後者（控えを回す所）を固定する。</p>
 */
class IdDocumentOcrRotationTest {

    private static final int W = 80;
    private static final int H = 50;

    /** 左上だけ赤く塗った絵。回ったかどうかが一目で分かる。 */
    private static byte[] cornerMarked() throws IOException {
        BufferedImage img = new BufferedImage(W, H, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(Color.BLACK);
        g.fillRect(0, 0, W, H);
        g.setColor(Color.RED);
        g.fillRect(0, 0, 16, 10);          // 左上
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpeg", out);
        return out.toByteArray();
    }

    private static boolean isReddish(byte[] jpeg, int x, int y) throws IOException {
        BufferedImage img = ImageIO.read(new ByteArrayInputStream(jpeg));
        Color c = new Color(img.getRGB(x, y));
        return c.getRed() > 120 && c.getGreen() < 90 && c.getBlue() < 90;
    }

    @Test
    @DisplayName("180 度回すと、左上の印が右下へ移る")
    void rotatesTheMarkToTheOppositeCorner() throws IOException {
        byte[] src = cornerMarked();
        assertThat(isReddish(src, 4, 3)).as("元の左上は赤い").isTrue();
        assertThat(isReddish(src, W - 5, H - 4)).as("元の右下は赤くない").isFalse();

        byte[] got = IdDocumentOcrService.rotate180(src);
        assertThat(got).isNotNull();
        assertThat(isReddish(got, W - 5, H - 4)).as("回した後は右下が赤い").isTrue();
        assertThat(isReddish(got, 4, 3)).as("回した後は左上が赤くない").isFalse();
    }

    @Test
    @DisplayName("寸法は変わらない（ID-1 の比を崩さない）")
    void keepsTheSize() throws IOException {
        BufferedImage got = ImageIO.read(new ByteArrayInputStream(
                IdDocumentOcrService.rotate180(cornerMarked())));
        assertThat(got.getWidth()).isEqualTo(W);
        assertThat(got.getHeight()).isEqualTo(H);
    }

    @Test
    @DisplayName("2 回回すと元の向きに戻る")
    void twiceIsIdentityInOrientation() throws IOException {
        byte[] twice = IdDocumentOcrService.rotate180(IdDocumentOcrService.rotate180(cornerMarked()));
        assertThat(isReddish(twice, 4, 3)).isTrue();
        assertThat(isReddish(twice, W - 5, H - 4)).isFalse();
    }

    @Test
    @DisplayName("画像として読めないバイトでは null（1 枚だけ送る形へ退がる）")
    void returnsNullForNonImage() {
        assertThat(IdDocumentOcrService.rotate180("これは画像ではない".getBytes())).isNull();
        assertThat(IdDocumentOcrService.rotate180(new byte[0])).isNull();
        assertThat(IdDocumentOcrService.rotate180(null)).isNull();
    }

    @Test
    @DisplayName("指紋は控えを書き換えたときに変わる —— 同じ規約（小文字16進64桁）")
    void fingerprintChangesWithTheBytes() throws IOException {
        byte[] src = cornerMarked();
        String a = IdDocumentOcrService.sha256Of(src);
        String b = IdDocumentOcrService.sha256Of(IdDocumentOcrService.rotate180(src));
        assertThat(a).hasSize(64).matches("[0-9a-f]{64}");
        assertThat(b).hasSize(64).matches("[0-9a-f]{64}");
        assertThat(b).isNotEqualTo(a);
    }

    @Test
    @DisplayName("陽性対照: 同じバイトなら同じ指紋")
    void fingerprintIsStable() throws IOException {
        byte[] src = cornerMarked();
        assertThat(IdDocumentOcrService.sha256Of(src)).isEqualTo(IdDocumentOcrService.sha256Of(src));
    }

    @Test
    @DisplayName("既知の値と一致する（実装を差し替えても規約が変わらない）")
    void matchesAKnownDigest() {
        // echo -n "abc" | shasum -a 256
        assertThat(IdDocumentOcrService.sha256Of("abc".getBytes()))
                .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
