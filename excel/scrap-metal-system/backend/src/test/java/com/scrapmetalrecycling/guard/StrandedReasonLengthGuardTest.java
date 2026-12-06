package com.scrapmetalrecycling.guard;

import com.scrapmetalrecycling.util.StrandedIntake;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 押し切りの理由書の最短長が、前端と後端で同じ数字であること。
 *
 * <p><b>なぜ守るか</b>: 同じ判断が 2 か所に在って片方だけ直る形は再発する
 * （記憶: `fix-the-shape-not-the-callsite`）。ここが食い違うと——</p>
 * <ul>
 *   <li>前端が短い → 画面は通すのに後端が黙って弾く ＝「押したのに何も起きない」</li>
 *   <li>前端が長い → 後端が受ける物を画面が拒む ＝ 出口が閉まる</li>
 * </ul>
 *
 * <p>どちらも<b>例外もテスト失敗も出ず、機能だけが起きない</b>形なので、機械で留める。</p>
 */
@DisplayName("押し切りの理由書の長さ（前端 ⇔ 後端）")
class StrandedReasonLengthGuardTest {

    private static final Pattern FRONTEND =
            Pattern.compile("FORCE_REASON_MIN_LENGTH\\s*=\\s*(\\d+)");

    @Test
    @DisplayName("🔴 前端 FORCE_REASON_MIN_LENGTH と後端 REASON_MIN_LENGTH が同値")
    void frontEndAndBackEndAgreeOnTheMinimumLength() {
        String source = readSource("../frontend/src/utils/strandedIntake.ts");

        // 母数を先に: 0 件を「一致した」と読み違えないための門
        assertThat(source).as("前端のソースが空ではない").isNotEmpty();
        Matcher m = FRONTEND.matcher(source);
        assertThat(m.find())
                .as("前端から FORCE_REASON_MIN_LENGTH を取り出せない。"
                        + "書き方が変わったなら、この正規表現も直すこと")
                .isTrue();

        int frontend = Integer.parseInt(m.group(1));
        assertThat(frontend)
                .as("前端(strandedIntake.ts) と後端(StrandedIntake.java) の理由書の最短長")
                .isEqualTo(StrandedIntake.REASON_MIN_LENGTH);
    }

    /** {@code PlateConstantsFrontEndParityTest.readSource} と同じ作法（実行位置に依存しない） */
    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) {
            path = Paths.get("backend").resolve(relativePath);
        }
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
