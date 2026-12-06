package com.scrapmetalrecycling.dto;

import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.controller.ExpenseAccountController;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeRequest;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AccountDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AliasCreateRequest;
import jakarta.validation.Valid;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * F4 新規リクエストDTOの長さ制限テスト（Fix13）
 *
 * <p>DB列幅を超える入力が来たとき、PostgreSQL の
 * 「value too long for type character varying(N)」→ RuntimeException →
 * 500 になっていた。<strong>入力が長いのはサーバーの不具合ではない</strong>ので、
 * Bean Validation で受け止めて 400 を返す。</p>
 *
 * <p>400 になるには2つ揃っている必要がある:
 * <ol>
 *   <li>DTO に @Size（この検査で違反が出ること）</li>
 *   <li>Controller の引数に @Valid（無いと制約が評価されず素通りする）</li>
 * </ol>
 * どちらか片方だけだと 500 のままなので、両方を固定する。</p>
 */
@DisplayName("F4 リクエストDTO 長さ制限テスト（Fix13）")
class F4RequestSizeLimitTest {

    private static Validator validator;

    @BeforeAll
    static void setUp() {
        try (ValidatorFactory factory = Validation.buildDefaultValidatorFactory()) {
            validator = factory.getValidator();
        }
    }

    private static String repeat(int length) {
        return "あ".repeat(length);
    }

    // ================================================================
    // DTO 側: @Size が効くこと
    // ================================================================

    @Test
    @DisplayName("統合理由は200文字まで（DB列幅 reason VARCHAR(200) と一致）")
    void mergeReasonBounded() {
        MergeRequest ok = new MergeRequest(1L, repeat(200));
        assertThat(validator.validate(ok)).isEmpty();

        MergeRequest tooLong = new MergeRequest(1L, repeat(201));
        assertThat(validator.validate(tooLong))
                .singleElement()
                .satisfies(v -> {
                    assertThat(v.getPropertyPath()).hasToString("reason");
                    assertThat(v.getMessage()).contains("200文字");
                });
    }

    @Test
    @DisplayName("旧表記は100文字まで（DB列幅 alias VARCHAR(100) と一致）")
    void aliasBounded() {
        assertThat(validator.validate(new AliasCreateRequest(repeat(100), 1L))).isEmpty();
        assertThat(validator.validate(new AliasCreateRequest(repeat(101), 1L))).hasSize(1);
    }

    @Test
    @DisplayName("科目は code 20 / name 50 / majorCategory 50 文字まで（DB列幅と一致）")
    void accountFieldsBounded() {
        AccountDTO ok = AccountDTO.builder()
                .code("V".repeat(20)).name(repeat(50)).majorCategory(repeat(50)).build();
        assertThat(validator.validate(ok)).isEmpty();

        AccountDTO tooLong = AccountDTO.builder()
                .code("V".repeat(21)).name(repeat(51)).majorCategory(repeat(51)).build();
        assertThat(validator.validate(tooLong))
                .extracting(v -> v.getPropertyPath().toString())
                .containsExactlyInAnyOrder("code", "name", "majorCategory");
    }

    @Test
    @DisplayName("null は長さ制限に引っかからない（部分更新は引き続き通る）")
    void nullIsAllowed() {
        assertThat(validator.validate(AccountDTO.builder().build())).isEmpty();
        assertThat(validator.validate(new AliasCreateRequest(null, 1L))).isEmpty();
    }

    // ================================================================
    // Controller 側: @Valid が付いていること（付いていないと 500 のまま）
    // ================================================================

    @Test
    @DisplayName("Controller の受け口に @Valid が付いている（違反が 400 になる前提）")
    void controllersValidateRequestBodies() {
        assertBodyIsValidated(CustomerController.class, "merge", MergeRequest.class);
        assertBodyIsValidated(ExpenseAccountController.class, "create", AccountDTO.class);
        assertBodyIsValidated(ExpenseAccountController.class, "update", AccountDTO.class);
        assertBodyIsValidated(ExpenseAccountController.class, "addAlias", AliasCreateRequest.class);
    }

    private void assertBodyIsValidated(Class<?> controller, String methodName, Class<?> bodyType) {
        Method method = Arrays.stream(controller.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));

        Parameter body = Arrays.stream(method.getParameters())
                .filter(p -> p.getType().equals(bodyType))
                .findFirst()
                .orElseThrow(() -> new AssertionError(
                        methodName + ": " + bodyType.getSimpleName() + " の引数が見つかりません"));

        boolean hasValid = Arrays.stream(body.getAnnotations())
                .map(Annotation::annotationType)
                .anyMatch(t -> t.equals(Valid.class));
        assertThat(hasValid)
                .as(controller.getSimpleName() + "." + methodName + " の "
                        + bodyType.getSimpleName() + " に @Valid があること")
                .isTrue();
    }
}
