package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * SyncHealthController の権限・契約テスト（F5）
 *
 * <p>同期健全性は現場データではなく運用監視の画面なので、クラスレベルで
 * ADMIN/OPERATOR に限定する（RoleAuthInterceptor はメソッド → クラスの順で評価する）。
 * 併せて、フロントエンドと並行開発された BINDING 契約のパスが存在することを検査する。</p>
 */
@DisplayName("SyncHealthController 権限・契約テスト（F5）")
class SyncHealthControllerSecurityTest {

    @Test
    @DisplayName("クラスレベルで ADMIN/OPERATOR 限定（全エンドポイントに適用）")
    void classLevelRoleGate() {
        RequireRole annotation = SyncHealthController.class.getAnnotation(RequireRole.class);
        assertThat(annotation).as("クラスレベル @RequireRole").isNotNull();
        assertThat(annotation.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("どのハンドラーメソッドも権限を緩める上書きをしていない")
    void noMethodLevelOverride() {
        for (Method m : SyncHealthController.class.getDeclaredMethods()) {
            RequireRole methodLevel = m.getAnnotation(RequireRole.class);
            if (methodLevel != null) {
                assertThat(methodLevel.value())
                        .as("メソッド %s の @RequireRole", m.getName())
                        .isSubsetOf("ADMIN", "OPERATOR");
            }
        }
    }

    @Test
    @DisplayName("ベースパスは /sync-health")
    void basePath() {
        RequestMapping mapping = SyncHealthController.class.getAnnotation(RequestMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/sync-health");
    }

    @Test
    @DisplayName("BINDING契約: 日次 / range / snapshot / summary が存在する")
    void bindingContractEndpoints() {
        assertThat(pathOf("getDayReport", GetMapping.class)).isEmpty();      // GET /sync-health
        assertThat(pathOf("getRange", GetMapping.class)).isEqualTo("/range");
        assertThat(pathOf("takeSnapshot", PostMapping.class)).isEqualTo("/snapshot");
        assertThat(pathOf("getSummary", GetMapping.class)).isEqualTo("/summary");
    }

    private String pathOf(String methodName, Class<? extends java.lang.annotation.Annotation> type) {
        Method method = Arrays.stream(SyncHealthController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        if (type == GetMapping.class) {
            GetMapping mapping = method.getAnnotation(GetMapping.class);
            assertThat(mapping).as("@GetMapping on " + methodName).isNotNull();
            return mapping.value().length == 0 ? "" : mapping.value()[0];
        }
        PostMapping mapping = method.getAnnotation(PostMapping.class);
        assertThat(mapping).as("@PostMapping on " + methodName).isNotNull();
        return mapping.value().length == 0 ? "" : mapping.value()[0];
    }
}
