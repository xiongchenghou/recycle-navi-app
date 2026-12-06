package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.DeleteMapping;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 受付端末を消す口は ADMIN だけ（画面で釦を隠すだけでは守りにならない —— 権限は後端で落とす）。
 */
@DisplayName("受付端末の削除は ADMIN 限定")
class CounterDeviceDeleteSecurityTest {

    private Method findMethod(String name) {
        return Arrays.stream(CounterController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    @Test
    @DisplayName("DELETE /counter/devices/{deviceId} に @RequireRole(\"ADMIN\")")
    void deleteDeviceIsAdminOnly() {
        Method m = findMethod("deleteDevice");
        assertThat(m.getAnnotation(DeleteMapping.class)).as("@DeleteMapping").isNotNull();
        assertThat(m.getAnnotation(DeleteMapping.class).value()).containsExactly("/devices/{deviceId}");
        RequireRole role = m.getAnnotation(RequireRole.class);
        assertThat(role).as("@RequireRole があること").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
    }
}
