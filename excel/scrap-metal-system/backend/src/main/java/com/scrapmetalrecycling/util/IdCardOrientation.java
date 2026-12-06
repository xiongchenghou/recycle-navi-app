package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 証件の天地を Google Vision の応答から決める<b>唯一の</b>判断（大王 2026-09-27 朝「给我的是倒过来的…摆正」）。
 *
 * <p>Vision は語（word）の 4 隅を<b>文字の読み順</b>（左上→右上→右下→左下）で返す。券面が倒立していると、
 * 読み順の 1 隅目→2 隅目が画像の上で<b>右から左</b>へ向く。語ごとに向きを見て多数決で決める
 * （1 語だけ崩れて読めても回さない）。</p>
 *
 * <p>🔴 一律に 180 度回さない —— 客がどう置いたかで正立も倒立もある（正しく置いた証件を逆さまにしてしまう）。
 * 90 度の向き（縦）は iPad 側の切り抜きで長辺を横へ揃えてあるので扱わない。</p>
 *
 * <p>決めた角度は控えの画像そのものへ焼き込まれる（{@code IdDocumentOcrService}）ので、
 * 受付条の小さな写し・拡大・本人確認書の PDF は同じ 1 枚を同じ向きで見る。</p>
 */
public final class IdCardOrientation {

    private IdCardOrientation() {}

    /**
     * @param response {@code responses[0]}（{@code fullTextAnnotation} を持つ節）
     * @return 時計回りに何度回せば正立するか。0 か 180。決め手が無ければ 0（触らない）
     */
    public static int uprightRotationCw(JsonNode response) {
        int upright = 0;
        int inverted = 0;
        for (JsonNode page : response.path("fullTextAnnotation").path("pages")) {
            for (JsonNode block : page.path("blocks")) {
                for (JsonNode paragraph : block.path("paragraphs")) {
                    for (JsonNode word : paragraph.path("words")) {
                        JsonNode v = word.path("boundingBox").path("vertices");
                        if (!v.isArray() || v.size() < 2) continue;
                        int dx = v.get(1).path("x").asInt(0) - v.get(0).path("x").asInt(0);
                        int dy = v.get(1).path("y").asInt(0) - v.get(0).path("y").asInt(0);
                        if (Math.abs(dx) <= Math.abs(dy)) continue;   // 縦向き・潰れた枠は数えない
                        if (dx > 0) upright++;
                        else inverted++;
                    }
                }
            }
        }
        return inverted > upright ? 180 : 0;
    }
}
