package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件の天地を Google Vision の語の枠から決める（大王 2026-09-27 朝「给我的是倒过来的…摆正」）。
 * Vision は語の 4 隅を<b>文字の読み順</b>（左上→右上→右下→左下）で返すので、券面が倒立していれば
 * 1 隅目が画像の右下側に来る。一律に 180 度回すと正しく置いた証件が逆さまになる —— だから 1 枚ずつ決める。
 */
@DisplayName("証明書の天地（Vision の語の枠から）")
class IdCardOrientationTest {

    private static final ObjectMapper OM = new ObjectMapper();

    /** 画像の座標で書いた語。upright=false なら 180 度回った券面（読み順の 1 隅目が右下） */
    private static String word(int x0, int x1, int y0, int y1, boolean upright) {
        String tl = "{\"x\":" + x0 + ",\"y\":" + y0 + "}", tr = "{\"x\":" + x1 + ",\"y\":" + y0 + "}";
        String br = "{\"x\":" + x1 + ",\"y\":" + y1 + "}", bl = "{\"x\":" + x0 + ",\"y\":" + y1 + "}";
        String v = upright ? tl + "," + tr + "," + br + "," + bl : br + "," + bl + "," + tl + "," + tr;
        return "{\"symbols\":[{\"text\":\"架\"}],\"boundingBox\":{\"vertices\":[" + v + "]}}";
    }

    private static int rotation(String... words) throws Exception {
        String json = "{\"fullTextAnnotation\":{\"pages\":[{\"blocks\":[{\"paragraphs\":[{\"words\":["
                + String.join(",", words) + "]}]}]}]}}";
        return IdCardOrientation.uprightRotationCw(OM.readTree(json));
    }

    @Test
    @DisplayName("正しく置いた証明書は回さない（0）")
    void uprightCardStays() throws Exception {
        assertThat(rotation(word(100, 300, 50, 90, true), word(320, 600, 50, 90, true), word(100, 500, 120, 160, true))).isZero();
    }

    @Test
    @DisplayName("🔴 逆さまに置いた証明書は 180 度回す")
    void upsideDownCardTurns() throws Exception {
        assertThat(rotation(word(100, 300, 50, 90, false), word(320, 600, 50, 90, false), word(100, 500, 120, 160, false)))
                .isEqualTo(180);
    }

    @Test
    @DisplayName("縦向きの枠（1 隅目→2 隅目が縦へ進む）だけなら決め手が無い＝回さない")
    void verticalBoxesOnly() throws Exception {
        String vertical = "{\"symbols\":[{\"text\":\"架\"}],\"boundingBox\":{\"vertices\":["
                + "{\"x\":50,\"y\":10},{\"x\":50,\"y\":300},{\"x\":20,\"y\":300},{\"x\":20,\"y\":10}]}}";
        assertThat(rotation(vertical, vertical, vertical)).isZero();
    }

    @Test
    @DisplayName("多数決: 1 語だけ逆向きに読めても回さない。語が無ければ回さない（分からないときは触らない）")
    void majorityAndNoEvidence() throws Exception {
        assertThat(rotation(word(100, 300, 50, 90, true), word(320, 600, 50, 90, true), word(100, 500, 120, 160, false))).isZero();
        assertThat(rotation()).isZero();
    }
}
