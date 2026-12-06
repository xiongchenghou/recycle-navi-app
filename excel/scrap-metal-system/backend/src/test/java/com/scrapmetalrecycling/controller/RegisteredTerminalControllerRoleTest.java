package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 固定端末の登録の権限（大王 2026-10-19: 登録・作廃・鍵の作り直しは ADMIN だけ／操作員は一覧と今日だけ）。
 * 口が増えたら<b>この表に載せない限り落ちる</b>（黙って誰でも叩ける口を作らせない）。
 */
@DisplayName("固定端末の登録: 口ごとの権限")
class RegisteredTerminalControllerRoleTest {

    private static final Map<String, String> EXPECTED = new TreeMap<>(Map.ofEntries(
            Map.entry("overview", "ADMIN,OPERATOR"),
            Map.entry("ocrStatus", "ADMIN,OPERATOR"),
            Map.entry("fieldStatus", "ADMIN,OPERATOR"),
            Map.entry("dismissFieldBanner", "ADMIN,OPERATOR"),
            Map.entry("registerCode", "ADMIN"),
            Map.entry("todayCode", "ADMIN,OPERATOR"),
            Map.entry("rekeyCode", "ADMIN"),
            Map.entry("cancelCode", "ADMIN,OPERATOR"),
            Map.entry("rename", "ADMIN"),
            Map.entry("revoke", "ADMIN"),
            Map.entry("cutToday", "ADMIN,OPERATOR"),
            Map.entry("settings", "ADMIN")));

    @Test
    @DisplayName("全ての口に @RequireRole があり、ADMIN だけの口に操作員が入っていない")
    void everyEndpointHasExpectedRoles() {
        Map<String, String> actual = new TreeMap<>();
        for (Method m : RegisteredTerminalController.class.getDeclaredMethods()) {
            boolean endpoint = m.isAnnotationPresent(GetMapping.class) || m.isAnnotationPresent(PostMapping.class)
                    || m.isAnnotationPresent(PutMapping.class);
            if (!endpoint) continue;
            RequireRole r = m.getAnnotation(RequireRole.class);
            actual.put(m.getName(), r == null ? "（なし）" : String.join(",", Arrays.stream(r.value()).sorted().toList()));
        }
        assertThat(actual).isEqualTo(EXPECTED);
    }

    @Test
    @DisplayName("クラスに @RequireRole を置いて口ごとの指定を上書きしていない")
    void noClassLevelOverride() {
        assertThat(RegisteredTerminalController.class.getAnnotation(RequireRole.class)).isNull();
    }
}
