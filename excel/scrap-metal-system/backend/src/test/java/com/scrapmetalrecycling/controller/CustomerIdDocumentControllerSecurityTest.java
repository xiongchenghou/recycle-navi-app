package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 2026-09-05 裁定: 両ロールの監査付き閲覧、ADMIN だけ削除。 */
@DisplayName("身分証写し 権限設定（V74）")
class CustomerIdDocumentControllerSecurityTest {

    private Method findMethod(Class<?> type, String name) {
        return Arrays.stream(type.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    private List<Method> endpoints(Class<?> type) {
        return Arrays.stream(type.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(GetMapping.class)
                        || m.isAnnotationPresent(PostMapping.class)
                        || m.isAnnotationPresent(PutMapping.class)
                        || m.isAnnotationPresent(DeleteMapping.class))
                .toList();
    }

    @Test
    @DisplayName("顧客・預かりとも閲覧は両ロール、削除はADMINだけ")
    void readsAndDeletionHaveSeparateRoleContracts() {
        for (Class<?> controller : List.of(CustomerIdDocumentController.class, CustomerIdDocumentIntakeController.class)) {
            assertThat(findMethod(controller, "image").getAnnotation(RequireRole.class).value())
                    .containsExactly("ADMIN", "OPERATOR");
            String delete = controller == CustomerIdDocumentController.class ? "deleteImage" : "delete";
            assertThat(findMethod(controller, delete).getAnnotation(RequireRole.class).value()).containsExactly("ADMIN");
            if (controller == CustomerIdDocumentIntakeController.class) {
                // 現在の受付の文字コピーは監査対象の操作員操作。本人確認や主档への反映とは別。
                for (String method : List.of("ocr", "retryOcr")) {
                    assertThat(findMethod(controller, method).getAnnotation(RequireRole.class).value())
                            .containsExactly("ADMIN", "OPERATOR");
                }
                for (String method : List.of("stranded", "handOverStranded", "bulkDelete", "sweep")) {
                    assertThat(findMethod(controller, method).getAnnotation(RequireRole.class).value())
                            .containsExactly("ADMIN");
                }
            }

            // 🔴 ここは**列挙**であって「含む」ではない —— ADMIN の端点を足すたびに
            //    赤くなり、足した人が「これは意図した昇格だ」と明示することになる。
            //    緩めて「少なくともこれらを含む」にしないこと（守りがそこで死ぬ）。
            List<String> guardedEndpoints = controller == CustomerIdDocumentController.class
                    ? List.of("image", delete)
                    // 拾い直し（2026-09-18・V110）。**法定記録を作る操作**なので ADMIN:
                    //   stranded          = 宙に浮いた写しの一覧（どの客の写しがどこに在るかが見える）
                    //   handOverStranded  = 顧客へ渡し直す。押すと写しが正式な控えになり、
                    //                       その伝票の法定台帳に書類種別・有効期限・年齢が載る
                    //   bulkDelete        = まとめて消す（2026-09-19）。1 件ずつの delete と<b>同じ重み</b>——
                    //                       むしろ一度に消える数が多いぶん危ない。画面は消す中身を
                    //                       並べてから聞く（IdDocumentIntakePanel の護りが釘付け）
                    //   sweep             = 夜の整理を今すぐ（2026-10-30）。写しを客へ挂ける・消すので delete と同じ ADMIN。
                    //                       /triage（一覧）は役割の注釈なし＝ログインした誰でも（行に画像も証件番号も無い）
                    : List.of("image", delete, "stranded", "handOverStranded", "bulkDelete", "ocr", "retryOcr", "sweep");
            assertThat(endpoints(controller).stream().filter(m -> m.isAnnotationPresent(RequireRole.class)).map(Method::getName))
                    .containsExactlyInAnyOrderElementsOf(guardedEndpoints);
        }
    }

    @Test
    @DisplayName("クラスレベルの一括制限は掛けない（状態と標記は現場が使う）")
    void noClassLevelRestriction() {
        assertThat(CustomerIdDocumentController.class.getAnnotation(RequireRole.class))
                .as("丸ごと ADMIN にすると、伝票を切る操作員が写しを登録できない")
                .isNull();
        assertThat(ScannerAgentController.class.getAnnotation(RequireRole.class))
                .as("エージェントはロールを持たない（共有鍵の別系統）")
                .isNull();
    }

    @Test
    @DisplayName("閲覧と削除はそれぞれDBの現在の操作員を確認する")
    void adminEndpointsAlsoRecheckTheDatabase() throws Exception {
        String source = java.nio.file.Files.readString(java.nio.file.Paths.get(
                "src/main/java/com/scrapmetalrecycling/controller/CustomerIdDocumentController.java"),
                java.nio.charset.StandardCharsets.UTF_8);
        for (String method : List.of("image", "deleteImage")) {
            int at = source.indexOf(" " + method + "(");
            assertThat(at).as(method + " が見つかること").isGreaterThan(0);
            String body = source.substring(at, source.indexOf("\n    }", at));
            assertThat(body)
                    .as(method + " は DB の現行身元を再確認する")
                    .contains(method.equals("image") ? "requireActor" : "requireAdmin");
        }
    }

    @Test
    @DisplayName("契約どおりのパスに割り当てられている（前端・代理と共有の口径）")
    void pathsMatchTheContract() {
        assertThat(CustomerIdDocumentController.class.getAnnotation(RequestMapping.class).value())
                .containsExactly("/customers/{customerId}/id-document");
        assertThat(ScannerAgentController.class.getAnnotation(RequestMapping.class).value())
                .containsExactly("/scanner-agent");

        assertThat(findMethod(CustomerIdDocumentController.class, "image")
                .getAnnotation(GetMapping.class).value()).containsExactly("/{side}/image");
        assertThat(findMethod(CustomerIdDocumentController.class, "deleteImage")
                .getAnnotation(DeleteMapping.class).value()).containsExactly("/{side}");
        assertThat(findMethod(CustomerIdDocumentController.class, "mark")
                .getAnnotation(PutMapping.class).value()).containsExactly("/mark");
        assertThat(findMethod(ScannerAgentController.class, "poll")
                .getAnnotation(PostMapping.class).value()).containsExactly("/poll");
        assertThat(findMethod(ScannerAgentController.class, "result")
                .getAnnotation(PostMapping.class).value()).containsExactly("/jobs/{jobId}/result");
        assertThat(findMethod(CustomerIdDocumentIntakeController.class, "ocr")
                .getAnnotation(GetMapping.class).value()).containsExactly("/{intakeId}/ocr");
        assertThat(findMethod(CustomerIdDocumentIntakeController.class, "retryOcr")
                .getAnnotation(PostMapping.class).value()).containsExactly("/{intakeId}/ocr/retry");
    }

    @Test
    @DisplayName("エージェント通路の端点はすべて /jobs/ 配下か /poll（前方一致の外に漏れない）")
    void agentEndpointsStayInsideTheKeyedPrefixes() {
        for (Method m : endpoints(ScannerAgentController.class)) {
            String path = m.isAnnotationPresent(PostMapping.class)
                    ? m.getAnnotation(PostMapping.class).value()[0]
                    : m.getAnnotation(GetMapping.class).value()[0];
            boolean keyed = path.equals("/poll") || path.startsWith("/jobs/");
            boolean jwtStatus = path.equals("/status");
            assertThat(keyed || jwtStatus)
                    .as(m.getName() + " (" + path + ") は共有鍵の対象か、意図的に JWT の /status のみ")
                    .isTrue();
        }
    }
}
