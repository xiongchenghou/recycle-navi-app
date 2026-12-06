package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 強制解放は ADMIN だけ（BOARD #41）。前端で釦を隠すだけでは足りない —— 権限は後端で落とす。
 */
@DisplayName("強制解放と占有の照会は ADMIN だけ")
class CounterForceReleaseSecurityTest {

    @Test
    @DisplayName("forceRelease / deviceOccupancy に @RequireRole(\"ADMIN\") が付いている")
    void adminOnly() {
        for (String name : new String[]{"forceRelease", "deviceOccupancy"}) {
            Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
            RequireRole role = m.getAnnotation(RequireRole.class);
            assertThat(role).as(name + " に @RequireRole が無い").isNotNull();
            assertThat(role.value()).as(name).containsExactly("ADMIN");
        }
    }
}
