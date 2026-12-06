package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単軌跡の「秘密の欄」の語の一覧を、<b>前端の写しと後端の定数で突き合わせる</b>。
 *
 * <p>前端が一次の護り、後端が二次。片方だけ語を足し引きすると、前端が通した秘密の欄を後端が
 * 捨てない（またはその逆）形になるため、字面を読んで 1 語も違えないことを固定する。
 * 作法は {@link PlateConstantsFrontEndParityTest} と同じ（ソースの字面を読む）。</p>
 */
@DisplayName("開単軌跡の秘密欄: 前端と後端の語の一覧が一致しているか")
class PcTraceSecretFieldsParityTest {

    private static final Pattern FE_SUBSTRING = Pattern.compile(
            "export const SECRET_SUBSTRING_WORDS[^=]*=\\s*\\[([^\\]]*)\\]");
    private static final Pattern FE_TOKEN = Pattern.compile(
            "export const SECRET_TOKEN_WORDS[^=]*=\\s*\\[([^\\]]*)\\]");
    private static final Pattern QUOTED = Pattern.compile("'([^']+)'");

    @Test
    @DisplayName("🔴 部分一致の語と語一致の語が、前端の一覧と 1 語も違わない")
    void 語の一覧が一致する() {
        String fe = frontendSource();
        List<String> feSub = words(FE_SUBSTRING, fe, "前端の SECRET_SUBSTRING_WORDS");
        List<String> feTok = words(FE_TOKEN, fe, "前端の SECRET_TOKEN_WORDS");

        // 母数を先に出す。0 語どうしが一致して緑になる事故を防ぐ
        assertThat(PcTraceSecretFields.SUBSTRING_WORDS).as("後端の部分一致語が空ではない").isNotEmpty();
        assertThat(PcTraceSecretFields.TOKEN_WORDS).as("後端の語一致語が空ではない").isNotEmpty();
        assertThat(feSub).as("前端の部分一致語を 1 語以上読めた").isNotEmpty();
        assertThat(feTok).as("前端の語一致語を 1 語以上読めた").isNotEmpty();

        assertThat(feSub).as("部分一致の語").containsExactlyElementsOf(PcTraceSecretFields.SUBSTRING_WORDS);
        assertThat(feTok).as("語一致の語").containsExactlyElementsOf(PcTraceSecretFields.TOKEN_WORDS);
    }

    private List<String> words(Pattern outer, String source, String what) {
        Matcher m = outer.matcher(source);
        assertThat(m.find()).as(what + " をソースから取り出せない。書き方が変わったなら、この正規表現も直すこと").isTrue();
        Matcher q = QUOTED.matcher(m.group(1));
        List<String> out = new ArrayList<>();
        while (q.find()) out.add(q.group(1));
        assertThat(m.find()).as(what + " が 2 か所以上ある").isFalse();
        return out;
    }

    private String frontendSource() {
        String rel = "../frontend/src/utils/pcTrace/pcTraceSecret.ts";
        Path path = Paths.get(rel);
        if (!Files.exists(path)) path = Paths.get("backend").resolve(rel);
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + rel).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
