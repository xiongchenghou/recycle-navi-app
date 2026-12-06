package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 店舗アプリのモジュールの一覧（後端 {@link StoreAgentModule}）と、画面の写し
 * （前端 {@code utils/storeAgents.ts} の {@code STORE_MODULES}）が一字一句揃っている。
 *
 * <p>食い違うと、画面で入れた設定が後端の白名単で 400 になる（設定名が違う）か、
 * モジュールが画面に出ない（名前が違う）。前端の試験からは後端を読めないので、ここで両方を読む。</p>
 */
@DisplayName("店舗アプリのモジュール一覧: 後端と画面の写しが揃う")
class StoreAgentModuleFrontEndParityTest {

    private static final Pattern ENTRY = Pattern.compile(
            "\\{\\s*id:\\s*'([A-Z_]+)',\\s*settings:\\s*\\[([^\\]]*)],\\s*secrets:\\s*\\[([^\\]]*)]\\s*}");

    private static List<String> names(String list) {
        return Arrays.stream(list.split(",")).map(String::trim).filter(s -> !s.isEmpty())
                .map(s -> s.replace("'", "")).sorted().toList();
    }

    @Test
    void frontEndListMatchesBackEnd() throws Exception {
        String src = Files.readString(Path.of("../frontend/src/utils/storeAgents.ts"), StandardCharsets.UTF_8);
        int start = src.indexOf("export const STORE_MODULES");
        assertThat(start).as("STORE_MODULES が見つからない（読む先を間違えると全部空転する）").isGreaterThanOrEqualTo(0);
        Matcher m = ENTRY.matcher(src.substring(start));
        Map<String, List<List<String>>> front = new LinkedHashMap<>();
        while (m.find()) front.put(m.group(1), List.of(names(m.group(2)), names(m.group(3))));

        assertThat(front.keySet()).as("母数と並び").containsExactly(
                Arrays.stream(StoreAgentModule.values()).map(Enum::name).toArray(String[]::new));
        for (StoreAgentModule mod : StoreAgentModule.values()) {
            assertThat(front.get(mod.name()).get(0)).as("%s の設定名", mod).isEqualTo(mod.settings().stream().sorted().toList());
            assertThat(front.get(mod.name()).get(1)).as("%s の暗証番号名", mod).isEqualTo(mod.secrets().stream().sorted().toList());
        }
    }
}
