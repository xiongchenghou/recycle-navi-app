package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単軌跡の権限。🔴 軌跡は客の資料を原样で持つので、読み出しと設定変更は ADMIN だけ。
 * 送る口（POST /events）と設定の読み出し（GET /settings）は<b>ログイン中の誰でも</b>（前端が開関を知るため）。
 */
@DisplayName("開単軌跡の権限: 読み出し・設定変更は ADMIN、送信と設定の参照は誰でも")
class PcTraceSecurityTest {

    private static Method method(String name) {
        return Arrays.stream(PcTraceController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name)).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("trace・updateSettings は @RequireRole(\"ADMIN\")")
    void adminOnly() {
        for (String name : new String[]{"trace", "updateSettings"}) {
            RequireRole role = method(name).getAnnotation(RequireRole.class);
            assertThat(role).as(name).isNotNull();
            assertThat(role.value()).as(name).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("append・settings には役割の制限を付けない（クラスにも付けない）")
    void anyLoggedInRole() {
        assertThat(method("append").getAnnotation(RequireRole.class)).isNull();
        assertThat(method("settings").getAnnotation(RequireRole.class)).isNull();
        assertThat(PcTraceController.class.getAnnotation(RequireRole.class)).isNull();
    }
}
