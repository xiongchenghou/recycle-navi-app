package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * TaxReportController の権限・契約テスト（F2）
 *
 * 税理士月次レポートは経営数値の塊であるため、全エンドポイントが
 * ADMIN 限定（クラスレベル @RequireRole）であることをリフレクションで担保する。
 * （RoleAuthInterceptor はメソッド → クラスの順でアノテーションを評価する）
 * 併せて、フロントエンドと並行開発された BINDING 契約のパスが存在することを検査する。
 */
@DisplayName("TaxReportController 権限・契約テスト")
class TaxReportControllerSecurityTest {

    @Test
    @DisplayName("クラスレベルで ADMIN 限定（全エンドポイントに適用）")
    void classLevelAdminOnly() {
        RequireRole annotation = TaxReportController.class.getAnnotation(RequireRole.class);
        assertThat(annotation).as("クラスレベル @RequireRole").isNotNull();
        assertThat(annotation.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("どのハンドラーメソッドも @RequireRole を緩める上書きをしていない")
    void noMethodLevelOverride() {
        for (Method m : TaxReportController.class.getDeclaredMethods()) {
            RequireRole methodLevel = m.getAnnotation(RequireRole.class);
            if (methodLevel != null) {
                assertThat(methodLevel.value())
                        .as("メソッド %s の @RequireRole は ADMIN を含むこと", m.getName())
                        .contains("ADMIN");
            }
        }
    }

    @Test
    @DisplayName("ベースパスは /tax-reports")
    void basePath() {
        RequestMapping mapping = TaxReportController.class.getAnnotation(RequestMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/tax-reports");
    }

    @Test
    @DisplayName("BINDING契約: 既存機能とレビュー/確認APIが存在する")
    void bindingContractEndpoints() {
        assertThat(getPath("getStatus", GetMapping.class)).isEqualTo("/{year}/{month}/status");
        assertThat(getPath("preflight", PostMapping.class)).isEqualTo("/{year}/{month}/preflight");
        assertThat(getPath("generate", PostMapping.class)).isEqualTo("/{year}/{month}/generate");
        assertThat(getPath("downloadFile", GetMapping.class)).isEqualTo("/{year}/{month}/files/{fileType}");
        assertThat(getPath("review", GetMapping.class)).isEqualTo("/{year}/{month}/review");
        assertThat(getPath("reviewFile", GetMapping.class))
                .isEqualTo("/{year}/{month}/review/files/{fileType}");
        assertThat(getPath("confirmReview", PostMapping.class))
                .isEqualTo("/{year}/{month}/review-confirmations");
        assertThat(getPath("markSent", PostMapping.class)).isEqualTo("/{year}/{month}/mark-sent");
        assertThat(getPath("mailDraft", GetMapping.class)).isEqualTo("/{year}/{month}/mail-draft");
        assertThat(getPath("history", GetMapping.class)).isEqualTo("/history");
    }

    @Test
    @DisplayName("mail-draft は任意のversion/attachmentSha256を対で受け取るADMIN契約")
    void mailDraftOptionalVersionBindingContract() throws Exception {
        Method method = TaxReportController.class.getDeclaredMethod(
                "mailDraft", int.class, int.class, Integer.class, String.class);

        RequestParam version = method.getParameters()[2].getAnnotation(RequestParam.class);
        RequestParam digest = method.getParameters()[3].getAnnotation(RequestParam.class);
        assertThat(version).isNotNull();
        assertThat(version.name()).isEqualTo("version");
        assertThat(version.required()).isFalse();
        assertThat(digest).isNotNull();
        assertThat(digest.name()).isEqualTo("attachmentSha256");
        assertThat(digest.required()).isFalse();

        RequireRole classRole = TaxReportController.class.getAnnotation(RequireRole.class);
        assertThat(classRole.value()).containsExactly("ADMIN");
    }

    private String getPath(String methodName, Class<? extends java.lang.annotation.Annotation> type) {
        Method method = Arrays.stream(TaxReportController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        if (type == GetMapping.class) {
            GetMapping mapping = method.getAnnotation(GetMapping.class);
            assertThat(mapping).as("@GetMapping on " + methodName).isNotNull();
            return mapping.value()[0];
        }
        PostMapping mapping = method.getAnnotation(PostMapping.class);
        assertThat(mapping).as("@PostMapping on " + methodName).isNotNull();
        return mapping.value()[0];
    }
}
