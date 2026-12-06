package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>伝票の紙に地色を敷かない</b>（裁定 64-0）。
 *
 * <p>大王の言葉（2026-09-15・実物を見て再確認）:
 * 「这一行的灰色去掉、打印出来实测效果很不好、<b>污突突的</b>」。
 * 会社のプリンタはインクが薄く、地色を敷くと紙が汚れて見える。</p>
 *
 * <p>区切りは<b>太い下線</b>で、強調は<b>文字そのもの</b>（太字・濃い色・大きさ）で付ける。</p>
 *
 * <p>⚠️ この検査はソースの字面を見る。描画結果を見ないので万能ではないが、
 * 「気づかないうちに背景色が 1 行足される」形は確実に止まる —— 実際、
 * 裁定 64-0 は 2026-09-15 の日中に決まっていたのに<b>明細ヘッダーの灰色だけ残っていた</b>
 * （大王が実物を見て気づくまで、誰も見ていなかった）。</p>
 */
class PdfServiceNoBackgroundColorTest {

    private static final Path SOURCE =
            Path.of("src/main/java/com/scrapmetalrecycling/service/PdfService.java");

    @Test
    @DisplayName("🔴 伝票の描画に背景色を 1 つも使わない（裁定 64-0）")
    void noBackgroundFillOnThePaper() throws IOException {
        String src = Files.readString(SOURCE, StandardCharsets.UTF_8);

        // 母数: そもそもこのファイルを読めているか（0 文字なら検査は空回り）
        assertThat(src).as("PdfService.java を読めている").hasSizeGreaterThan(10_000);
        // 陽性対照: 探し方が効いていること（実在する呼び出しで確かめる）
        assertThat(src).as("陽性対照: setBorder は実在する").contains("setBorder(");

        // コメントは外して数える —— この repo は注意書きに禁止形そのものを書く
        String code = src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\\n]*", "");
        assertThat(code)
                .as("背景色の指定（裁定 64-0: 紙に地色を敷かない）")
                .doesNotContain("setBackgroundColor(");
    }
}
