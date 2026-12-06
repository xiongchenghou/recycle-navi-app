package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 公開価格と Excel 紧急入口の権限線（三層一致の API 側）。
 *
 * <p>メニュー（{@code navConfig.ts}）／ルート（{@code RequireRole}）／API（{@code @RequireRole}）を
 * 揃えるのが F6 の規則。ここでは API 側だけを固定する。</p>
 *
 * <p><b>capability は role とは別に服务端が毎回確かめる</b>ので、アノテーションだけでは
 * 発布権限を表せない。「ADMIN でないと入れない」ことをここで固定し、
 * 「ADMIN でも capability が無ければ発布できない」ことは
 * {@code CurrentActorServiceTest} と統合テストが固定する。</p>
 */
@DisplayName("公開価格 / Excel 紧急入口の権限線（API 側）")
class PublicPriceControllerSecurityTest {

    @Test
    @DisplayName("公開価格の Controller はクラスごと ADMIN 限定")
    void publicPriceControllerIsAdminOnly() {
        RequireRole annotation = PublicPriceController.class.getAnnotation(RequireRole.class);
        assertThat(annotation).as("クラスレベルの @RequireRole があること").isNotNull();
        assertThat(annotation.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("確認命令が受け取るのは previewId / reason / commandId の 3 つだけ")
    void confirmRequestCarriesNothingElse() {
        var components = PublicPriceController.ConfirmRequest.class.getRecordComponents();
        assertThat(Arrays.stream(components).map(java.lang.reflect.RecordComponent::getName))
                .as("価格本文・candidate・base・actor・revision を受け取ってはいけない（契約 §2.2）")
                .containsExactly("previewId", "reason", "commandId");
    }

    private Method findMethod(Class<?> type, String name) {
        return Arrays.stream(type.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + type.getSimpleName() + "." + name));
    }
}
