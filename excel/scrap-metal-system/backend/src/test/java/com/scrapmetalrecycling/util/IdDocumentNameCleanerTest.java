package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("証件 OCR の氏名から枠線と同じ行の生年月日を外す（2026-10-27 車号 2618）")
class IdDocumentNameCleanerTest {

    @Test
    @DisplayName("本番の形: 先頭の縦棒＋末尾の「平成…日生」→ 氏名だけ")
    void productionShape() {
        assertThat(IdDocumentNameCleaner.clean("|SAMPLE TARO NAME 平成07年02月01日生")).isEqualTo("SAMPLE TARO NAME");
    }

    @ParameterizedTest(name = "[{index}] {0} → {1}")
    @CsvSource(delimiter = '#', value = {
            "山田 太郎 昭和50年01月01日生#山田 太郎",
            "｜山田太郎｜#山田太郎",
            "山田太郎 令和元年5月1日生#山田太郎",
            "山田太郎 1995年2月1日#山田太郎",
            "山田太郎 H7年2月1日生#山田太郎",
            "【山田 太郎】#山田 太郎",
            "SAMPLE TARO 平成07年 1月15日生)#SAMPLE TARO",
            "SAMPLE A. 平成7年1月 5日生）#SAMPLE A.",
            // A 審 #1167: Java の \s は全角空白 U+3000 を含まない —— 末尾に見えない字を残さない
            "山田　太郎　平成10年1月2日生#山田　太郎",
            "　｜山田　太郎　#山田　太郎",
            "山田太郎　平成10年　1月　2日生#山田太郎",
            "山田太郎　｜#山田太郎",
            "｜　山田太郎#山田太郎",
            "【　山田太郎　】#山田太郎",
    })
    void strips(String raw, String expected) {
        assertThat(IdDocumentNameCleaner.clean(raw)).isEqualTo(expected);
    }

    @Test
    @DisplayName("氏名そのものは変えない（中の空白・異体字・ローマ字・中点）")
    void keepsTheName() {
        assertThat(IdDocumentNameCleaner.clean("髙橋 𠮷男")).isEqualTo("髙橋 𠮷男");
        assertThat(IdDocumentNameCleaner.clean("SMITH JOHN")).isEqualTo("SMITH JOHN");
        assertThat(IdDocumentNameCleaner.clean("スミス・ジョン")).isEqualTo("スミス・ジョン");
        // 日付の途中までしか無い物は日付と見なさない
        assertThat(IdDocumentNameCleaner.clean("山田 年男")).isEqualTo("山田 年男");
    }

    @Test
    @DisplayName("記号だけ・空・null は null（読めなかった扱い）")
    void emptyIsNull() {
        assertThat(IdDocumentNameCleaner.clean(null)).isNull();
        assertThat(IdDocumentNameCleaner.clean(" | ")).isNull();
        assertThat(IdDocumentNameCleaner.clean("平成07年02月01日生")).isNull();
    }

    @Test
    @DisplayName("保存済み ocr_json の読み口でも掃除される（既に壊れて保存された写しにも効く）")
    void appliedWhenReadingStoredJson() {
        assertThat(IdDocumentOcrJson.read("{\"name\":\"|SAMPLE TARO 平成07年02月01日生\"}").name())
                .isEqualTo("SAMPLE TARO");
    }
}
