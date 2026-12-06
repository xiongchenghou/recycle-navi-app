package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("既定支払方法の変更口は、ログイン済みの操作員以上だけ（権限は後端で落とす）")
class CustomerDefaultPaymentMethodRoleTest {
    @Test
    void endpointRequiresAdminOrOperatorRole() throws Exception {
        Method method = Arrays.stream(CustomerController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("changeDefaultPaymentMethod")).findFirst().orElseThrow();
        RequireRole role = method.getAnnotation(RequireRole.class);
        assertThat(role).isNotNull();
        assertThat(role.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }
}
