package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * グローバル例外ハンドラーのステータスコード契約。
 *
 * <p>特に {@link MethodArgumentTypeMismatchException} は {@code RuntimeException} の
 * 子孫なので、専用ハンドラーが無いと {@code handleRuntime} に落ちて
 * <b>入力ミスが 500</b> になる（{@code GET /sync-health?date=abc} 等）。
 * 400 で返し、かつ他の RuntimeException を横取りしないことを固定する。</p>
 *
 * <p>同じ罠が {@link HttpRequestMethodNotSupportedException} と
 * {@link NoResourceFoundException} にもある。こちらは {@code ServletException} で
 * {@code RuntimeException} ですらないため {@code handleGeneral} に落ち、
 * <b>呼び出し側のメソッド違い・パス間違いが 500 + ERROR ログ</b>になっていた。
 * 本物の 500 が事故調査で埋もれるのを防ぐため 405 / 404 に固定する。</p>
 */
@DisplayName("GlobalExceptionHandler ステータス契約")
class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    private MethodArgumentTypeMismatchException mismatch(Object value, Class<?> required, String name) {
        return new MethodArgumentTypeMismatchException(value, required, name, null,
                new IllegalArgumentException("parse error"));
    }

    @Test
    @DisplayName("日付パラメータの変換失敗は 400（500 に落とさない）")
    void dateParseFailureIsBadRequest() {
        ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                handler.handleTypeMismatch(mismatch("abc", LocalDate.class, "date"));

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(res.getBody()).isNotNull();
        assertThat(res.getBody().getStatus()).isEqualTo(400);
        assertThat(res.getBody().getMessage())
                .contains("date")
                .contains("abc")
                .contains("YYYY-MM-DD");
    }

    @Test
    @DisplayName("日付以外の型不一致も 400（形式ヒントは付けない）")
    void nonDateMismatchIsBadRequestWithoutDateHint() {
        ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                handler.handleTypeMismatch(mismatch("xyz", Integer.class, "limit"));

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(res.getBody()).isNotNull();
        assertThat(res.getBody().getMessage()).contains("limit").doesNotContain("YYYY-MM-DD");
    }

    @Test
    @DisplayName("その他の RuntimeException は従来どおり 500 のまま（横取りしない）")
    void otherRuntimeExceptionsStillFiveHundred() {
        ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                handler.handleRuntime(new RuntimeException("SELECT * FROM slips 失敗"));

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(res.getBody()).isNotNull();
        // 内部詳細（SQL・テーブル名）は返さない
        assertThat(res.getBody().getMessage()).doesNotContain("slips");
    }

    @Test
    @DisplayName("IllegalArgumentException は 400・IllegalStateException は 409（既存契約の回帰防止）")
    void existingContractsUnchanged() {
        assertThat(handler.handleBadRequest(new IllegalArgumentException("だめ")).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(handler.handleConflict(new IllegalStateException("競合")).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    @DisplayName("車牌の同時更新競合は最新顧客を含む 409 を返す")
    void plateConflictIncludesCurrentCustomer() {
        CustomerDTO current = CustomerDTO.builder()
                .id(7L)
                .plateNo("1234")
                .plateRegion("相模")
                .plateClass("300")
                .plateKana("さ")
                .build();

        ResponseEntity<java.util.Map<String, Object>> res = handler.handleCustomerPlateConflict(
                new CustomerService.CustomerPlateConflictException(current));

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(res.getBody()).isNotNull();
        assertThat(res.getBody()).containsEntry("status", 409).containsEntry("current", current);
    }

@Test
        @DisplayName("HTTP メソッド違いは 405（500 に落とさない）— Allow ヘッダーも返す")
        void methodNotSupportedIsMethodNotAllowed() {
            ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                    handler.handleMethodNotSupported(
                            new HttpRequestMethodNotSupportedException("GET", List.of("POST")));

            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
            assertThat(res.getBody()).isNotNull();
            assertThat(res.getBody().getStatus()).isEqualTo(405);
            assertThat(res.getBody().getMessage()).contains("GET").contains("POST");
            assertThat(res.getHeaders().getAllow()).containsExactly(HttpMethod.POST);
        }

@Test
        @DisplayName("利用可能メソッドが不明でも 405（Allow ヘッダーは付けない）")
        void methodNotSupportedWithoutSupportedListIsStillMethodNotAllowed() {
            ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                    handler.handleMethodNotSupported(new HttpRequestMethodNotSupportedException("PUT"));

            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
            assertThat(res.getBody()).isNotNull();
            assertThat(res.getBody().getMessage()).contains("PUT").doesNotContain("利用可能");
            assertThat(res.getHeaders().getAllow()).isEmpty();
        }

@Test
        @DisplayName("存在しないパスは 404（500+ERROR ログに堆積させない）")
        void unknownPathIsNotFound() {
            ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                    handler.handleNoResource(new NoResourceFoundException(HttpMethod.GET, "/api/slipsx"));

            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(res.getBody()).isNotNull();
            assertThat(res.getBody().getStatus()).isEqualTo(404);
            assertThat(res.getBody().getMessage()).doesNotContain("slipsx");
        }

@Test
        @DisplayName("それ以外の ServletException は従来どおり 500（405/404 を広げすぎない）")
        void otherServletExceptionsStillFiveHundred() {
            ResponseEntity<GlobalExceptionHandler.ErrorResponse> res =
                    handler.handleGeneral(new jakarta.servlet.ServletException("filter 爆発"));

            assertThat(res.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
            assertThat(res.getBody()).isNotNull();
            assertThat(res.getBody().getStatus()).isEqualTo(500);
        }

    @Test
    @DisplayName("受付証拠の差替確認はHTTP 409と安定code・本次対象を返す")
    void verificationReplacementRequiresExplicitConfirmationWithStableHttpCode() throws Exception {
        var previous=java.util.UUID.randomUUID();var next=java.util.UUID.randomUUID();
        var exception=new com.scrapmetalrecycling.service.CounterQuickVisitService.VisitVerificationReplacementRequiredException(42L,previous,next);
        assertThat(exception).isInstanceOf(IllegalStateException.class).hasMessageContaining("明示確認");
        var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(new ReplacementConflictEndpoint(exception))
                .setControllerAdvice(handler).build();
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/replacement-test"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isConflict())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.slipId").value(42))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.previousSessionId").value(previous.toString()))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.nextSessionId").value(next.toString()));
    }
    @org.springframework.web.bind.annotation.RestController
    static class ReplacementConflictEndpoint {
        private final RuntimeException conflict;
        ReplacementConflictEndpoint(RuntimeException conflict){this.conflict=conflict;}
        @org.springframework.web.bind.annotation.GetMapping("/replacement-test")
        public void conflict(){throw conflict;}
    }

}
