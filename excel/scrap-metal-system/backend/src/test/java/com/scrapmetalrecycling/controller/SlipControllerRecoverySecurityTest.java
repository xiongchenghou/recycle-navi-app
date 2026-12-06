package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import jakarta.validation.Valid;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.PostMapping;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 欠番復旧エンドポイントの権限テスト（F5/B5）。
 *
 * <p>{@code POST /slips/recover} は<b>過去日付の伝票を任意の番号で作れる</b>操作である。
 * 取引日・金額を自由に指定できるため、日次統計・出納帳・税務CSVに直接効く。
 * したがって現場ロール（OPERATOR/FIELD_OPERATOR）には開けない — ADMIN 限定。</p>
 *
 * <p>クラスに {@code @RequireRole} は付けない（付けると VBA 同期エンドポイントごと
 * 落ちる）。メソッド単位で ADMIN を付ける形が唯一の正解なので、それを固定する。</p>
 */
@DisplayName("SlipController 欠番復旧の権限テスト（F5/B5）")
class SlipControllerRecoverySecurityTest {

    private Method findMethod(String name) {
        return Arrays.stream(SlipController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    @Test
    @DisplayName("POST /slips/recover は ADMIN 限定")
    void recoverIsAdminOnly() {
        Method recover = findMethod("recoverSlip");
        RequireRole role = recover.getAnnotation(RequireRole.class);
        assertThat(role).as("@RequireRole があること").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("パスは /slips/recover（POST）")
    void recoverPath() {
        PostMapping mapping = findMethod("recoverSlip").getAnnotation(PostMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/recover");
    }

    @Test
    @DisplayName("リクエストは @Valid を通す（7行上限・必須項目の検証を素通りさせない）")
    void recoverValidatesBody() {
        Method recover = findMethod("recoverSlip");
        boolean hasValid = Arrays.stream(recover.getParameterAnnotations())
                .flatMap(Arrays::stream)
                .map(Annotation::annotationType)
                .anyMatch(t -> t.equals(Valid.class));
        assertThat(hasValid).as("@Valid が付いていること").isTrue();
    }

    @Test
    @DisplayName("クラスレベルの @RequireRole は付けない（VBA同期エンドポイントを巻き添えにしない）")
    void noClassLevelRoleGate() {
        assertThat(SlipController.class.getAnnotation(RequireRole.class))
                .as("クラスレベルの制限が無いこと（/slips/vba-* は X-Vba-Key で守る）")
                .isNull();
    }
}
