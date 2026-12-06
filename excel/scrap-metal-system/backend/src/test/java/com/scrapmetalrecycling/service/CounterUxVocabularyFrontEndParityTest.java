package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * OCR 平板の使用統計の語彙が、<b>前端と後端で同じ列挙</b>かを突き合わせる（#930 審査）。
 *
 * <p>ずれると、前端が送った名前を後端が黙って捨てる（統計に穴が開くが誰も気づかない）か、
 * 後端だけが広く受ける。作法は {@code PlateConstantsFrontEndParityTest} に倣い、前端の<b>ソースの字面</b>を読む。</p>
 */
@DisplayName("OCR 使用統計の語彙: 前端と後端の列挙が一致しているか")
class CounterUxVocabularyFrontEndParityTest {

    private static final String FRONTEND = "../frontend/src/utils/counterUxVocabulary.ts";

    @Test
    @DisplayName("頁名の列挙が一致する")
    void pages() {
        Set<String> fe = frontendArray("UX_PAGES");
        assertThat(fe).hasSizeGreaterThanOrEqualTo(25).contains("p03", "p09", "p18", "idle");
        assertThat(new TreeSet<>(CounterUxVocabulary.PAGES)).isEqualTo(fe);
    }

    @Test
    @DisplayName("控件名の列挙が一致する（前端が束ねた鍵盤の名前を含む）")
    void controls() {
        Set<String> fe = frontendArray("UX_CONTROLS");
        assertThat(fe).hasSizeGreaterThanOrEqualTo(200).contains("profile-ok", "phone-key", "phone");
        assertThat(new TreeSet<>(CounterUxVocabulary.CONTROLS)).isEqualTo(fe);
    }

    @Test
    @DisplayName("声の句・言語・結果の列挙が一致する（VOICE の控件名はこの 3 つの掛け合わせ）")
    void voice() {
        Set<String> cues = frontendArray("UX_VOICE_CUES");
        assertThat(cues).hasSize(60).contains("p03", "p10_noid", "p05_third", "p07_again", "p17", "take_back", "forget", "p_press_here", "slot_start", "slot_miss_perk", "slot_details", "split_next");
        assertThat(new TreeSet<>(CounterUxVocabulary.VOICE_CUES)).isEqualTo(cues);
        assertThat(new TreeSet<>(CounterUxVocabulary.VOICE_LANGS)).isEqualTo(frontendArray("UX_VOICE_LANGS"));
        assertThat(new TreeSet<>(CounterUxVocabulary.VOICE_OUTCOMES)).isEqualTo(frontendArray("UX_VOICE_OUTCOMES"));
        assertThat(CounterUxVocabulary.VOICE_CONTROLS).hasSize(60 * 2 * 9).contains("p17.ja.cut")
                .allSatisfy(c -> assertThat(CounterUxEventService.isMachineWord(c)).as(c).isTrue());
    }

    @Test
    @DisplayName("接口の名前（事象 API・無感監視 第 4 歩）の列挙が一致し、控件名は全部機械の語")
    void apiEndpoints() {
        Set<String> fe = frontendArray("UX_API_ENDPOINTS");
        assertThat(fe).hasSizeGreaterThanOrEqualTo(30).contains("confirm", "registration/select", "postal/code")
                .doesNotContain("poll", "session", "ux-events", "screen");
        assertThat(new TreeSet<>(CounterUxVocabulary.API_ENDPOINTS)).isEqualTo(fe);
        assertThat(CounterUxVocabulary.API_CONTROLS).hasSize(fe.size()).contains("api:registration.select")
                .allSatisfy(c -> assertThat(CounterUxEventService.isMachineWord(c)).as(c).isTrue());
    }

    @Test
    @DisplayName("束ねる接頭は全部控件名として受ける（前端が束ねた名前を後端が捨てない）")
    void prefixesAreAccepted() {
        assertThat(frontendArray("UX_CONTROL_PREFIXES")).hasSizeGreaterThanOrEqualTo(10)
                .allSatisfy(p -> assertThat(CounterUxVocabulary.CONTROLS).contains(p));
    }

    private Set<String> frontendArray(String name) {
        String src = readSource(FRONTEND);
        Matcher block = Pattern.compile("export const " + name + " = \\[(.*?)\\] as const;", Pattern.DOTALL).matcher(src);
        assertThat(block.find()).as("前端に " + name + " が見つかりません").isTrue();
        Set<String> out = new TreeSet<>();
        Matcher m = Pattern.compile("'([^']+)'").matcher(block.group(1));
        while (m.find()) out.add(m.group(1));
        return out;
    }

    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) {
            path = Paths.get("backend").resolve(relativePath);   // リポジトリ直下から実行された場合
        }
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
