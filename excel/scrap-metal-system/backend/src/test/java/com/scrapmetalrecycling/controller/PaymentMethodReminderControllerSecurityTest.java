package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会社の支払方法の根拠は ADMIN／OPERATOR だけ（画面で隠すだけでは守りにならない —— 権限は後端で落とす）。
 * 本文中の役割検査は第二層。第一層の注釈を外しても統合テストは緑のままなので、ここで注釈そのものを固定する。
 */
@DisplayName("会社の支払方法の根拠 API は ADMIN／OPERATOR 限定")
class PaymentMethodReminderControllerSecurityTest {

    @Test
    @DisplayName("GET /customers/{id}/payment-method-reminder に @RequireRole({ADMIN, OPERATOR})")
    void readIsRoleGuarded() {
        Method m = Arrays.stream(PaymentMethodReminderController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("get"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: get"));
        assertThat(m.getAnnotation(GetMapping.class)).as("@GetMapping").isNotNull();
        assertThat(m.getAnnotation(GetMapping.class).value()).containsExactly("/{id}/payment-method-reminder");
        RequireRole role = m.getAnnotation(RequireRole.class);
        assertThat(role).as("@RequireRole があること").isNotNull();
        assertThat(role.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }
}
