package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PayableController の権限設定テスト（V7）
 *
 * 支払取消（金銭の逆向操作）は ADMIN 限定であることを
 * @RequireRole アノテーションのリフレクション検査で担保する。
 */
@DisplayName("PayableController 権限設定テスト")
class PayableControllerSecurityTest {

    private Method findMethod(String name) {
        return Arrays.stream(PayableController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    @Test
    @DisplayName("POST /payables/payments/{id}/void は ADMIN 限定")
    void testVoidPaymentRequiresAdmin() {
        RequireRole annotation = findMethod("voidPayment").getAnnotation(RequireRole.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.value()).contains("ADMIN");
    }

    @Test
    @DisplayName("支払記録（POST /payables/payments）は一般操作員も可能（ADMIN限定ではない）")
    void testRecordPaymentNotAdminOnly() {
        RequireRole annotation = findMethod("recordPayment").getAnnotation(RequireRole.class);
        assertThat(annotation).isNull();
    }

    @Test
    @DisplayName("銀行照合は ADMIN / OPERATOR の双方が記録できる")
    void testBankReconciliationNotAdminOnly() {
        RequireRole annotation = findMethod("reconcileBankPayment").getAnnotation(RequireRole.class);
        assertThat(annotation).isNull();
    }
}
