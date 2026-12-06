package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CatalogJsonRules;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * error-v2 の厳格検証（Codex 復審 P1-09 / P1-12）。
 *
 * <p>以前は非 200 の本文を<b>一度も読んでいなかった</b>ので、ここは全部新しい主張。
 * 「相手の申告を鵜呑みにしない」を固定するのが主眼 —— retryable / reconciliationRequired は
 * 契約 §5 の矩陣が正本で、本文に何と書いてあってもそちらが勝つ。</p>
 */
class CatalogErrorValidatorTest {

    private final CatalogErrorValidator validator = new CatalogErrorValidator();

    private static final String EVENT = "22222222-2222-4222-8222-222222222222";

    private String error(String errorCode, int httpStatus, String retryable,
                         String reconciliation, String currentState) {
        return """
                {"schemaVersion":2,"receiptType":"catalog_error","accepted":false,
                 "errorId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","requestId":"website-req-1",
                 "eventId":"%s","candidateId":null,"errorCode":"%s","httpStatus":%d,
                 "retryable":%s,"reconciliationRequired":%s,"currentState":%s,
                 "respondedAt":"2030-01-02T08:00:00.125+09:00"}"""
                .formatted(EVENT, errorCode, httpStatus, retryable, reconciliation, currentState);
    }

    private static final String STATE = """
            {"sourceMode":"web_order_active","publisherEpoch":2,"publicationReady":false,
             "currentActiveRevision":null,"currentActiveChecksum":null,"shadowAccepted":true,
             "currentShadowEpoch":"99999999-9999-4999-8999-999999999999",
             "lastAcceptedSourceVersion":0}""";

    private CatalogErrorValidator.CatalogError parse(String json, int status) {
        return validator.parseAndValidate(json.getBytes(StandardCharsets.UTF_8), status, "req-1", EVENT);
    }

    @Nested
    @DisplayName("正常系")
    class Happy {

        @Test
        @DisplayName("409 catalog_bootstrap_required は対帳 + active-state 問い合わせを要求する")
        void bootstrapRequired() {
            var e = parse(error("catalog_bootstrap_required", 409, "false", "true", STATE), 409);
            assertThat(e.errorCode()).isEqualTo("catalog_bootstrap_required");
            assertThat(e.reconciliationRequired()).isTrue();
            assertThat(e.shouldQueryActiveState()).as("409 は基線を引き直す").isTrue();
            assertThat(e.shouldStopAutomaticRetry()).isTrue();
            assertThat(e.currentStateJson()).contains("web_order_active");
        }

        @Test
        @DisplayName("400 invalid_json は currentState 無しでよく、<b>再送しない</b>")
        void invalidJsonIsNotRetryable() {
            var e = parse(error("invalid_json", 400, "false", "false", "null"), 400);
            assertThat(e.shouldStopAutomaticRetry()).isTrue();
            assertThat(e.shouldQueryActiveState()).isFalse();
            assertThat(e.currentStateJson()).isNull();
        }

        @Test
        @DisplayName("503 は再送してよい")
        void serviceUnavailableIsRetryable() {
            var e = parse(error("catalog_publication_failed", 503, "true", "false", "null"), 503);
            assertThat(e.retryable()).isTrue();
            assertThat(e.shouldStopAutomaticRetry()).isFalse();
        }
    }

    @Nested
    @DisplayName("矩陣との食い違いは拒否する（相手の申告を信じない）")
    class MatrixMismatch {

        @Test
        @DisplayName("401 なのに retryable=true と名乗る → 拒否（無限再送を防ぐ）")
        void retryableLieOnAuthError() {
            assertThatThrownBy(() ->
                    parse(error("invalid_catalog_signature", 401, "true", "false", "null"), 401))
                    .hasMessageContaining("retryable は矩陣では false");
        }

        @Test
        @DisplayName("errorCode と HTTP の組が矩陣に無い → 拒否")
        void codeAndStatusMustMatch() {
            assertThatThrownBy(() -> parse(error("invalid_json", 409, "false", "false", "null"), 409))
                    .hasMessageContaining("HTTP は 400 のはず");
        }

        @Test
        @DisplayName("実際の HTTP と本文の申告が食い違う → 拒否")
        void actualStatusMustMatchBody() {
            assertThatThrownBy(() -> parse(error("invalid_json", 400, "false", "false", "null"), 503))
                    .hasMessageContaining("実際の HTTP(503)");
        }

        @Test
        @DisplayName("対帳が要るエラーで currentState が null → 拒否（何と食い違ったか分からない）")
        void reconciliationNeedsCurrentState() {
            assertThatThrownBy(() ->
                    parse(error("base_revision_mismatch", 409, "false", "true", "null"), 409))
                    .hasMessageContaining("currentState が null");
        }

        @Test
        @DisplayName("列挙外の errorCode → 拒否")
        void unknownErrorCode() {
            assertThatThrownBy(() -> parse(error("teapot", 400, "false", "false", "null"), 400))
                    .hasMessageContaining("列挙外");
        }
    }

    @Nested
    @DisplayName("形の異常")
    class Shape {

        @Test
        @DisplayName("契約外の鍵が混ざっている → 拒否（黙って捨てない）")
        void additionalPropertiesRejected() {
            String json = error("invalid_json", 400, "false", "false", "null")
                    .replace("\"schemaVersion\":2", "\"schemaVersion\":2,\"debugNote\":\"extra\"");
            assertThatThrownBy(() -> parse(json, 400)).hasMessageContaining("契約外の項目");
        }

        @Test
        @DisplayName("eventId がこちらの送った値と違う → 拒否")
        void eventIdMustMatch() {
            String json = error("invalid_json", 400, "false", "false", "null")
                    .replace(EVENT, "11111111-1111-4111-8111-111111111111");
            assertThatThrownBy(() -> parse(json, 400)).hasMessageContaining("eventId が送った値と違う");
        }

        @Test
        @DisplayName("retryable が文字列 \"false\" → 拒否（型を寄せない）")
        void booleanMustBeBoolean() {
            assertThatThrownBy(() ->
                    parse(error("invalid_json", 400, "\"false\"", "false", "null"), 400))
                    .hasMessageContaining("retryable が真偽値でない");
        }

        @Test
        @DisplayName("currentState の sourceMode と shadowAccepted の組が契約に無い → 拒否")
        void currentStateConditionalRule() {
            String badState = STATE.replace("\"web_order_active\"", "\"maintenance\"");
            assertThatThrownBy(() ->
                    parse(error("base_revision_mismatch", 409, "false", "true", badState), 409))
                    .hasMessageContaining("組み合わせが契約に無い");
        }
    }

    @Nested
    @DisplayName("safe integer（Codex 復審 P1-12）")
    class SafeInteger {

        @Test
        @DisplayName("2^64 + n が n に切り詰められて通ることはない")
        void beyondLongIsRejectedNotTruncated() {
            java.math.BigInteger huge = java.math.BigInteger.TWO.pow(64).add(java.math.BigInteger.valueOf(2));
            String badState = STATE.replace("\"publisherEpoch\":2", "\"publisherEpoch\":" + huge);
            assertThatThrownBy(() ->
                    parse(error("base_revision_mismatch", 409, "false", "true", badState), 409))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("Long.MAX_VALUE + 1 も拒否")
        void longOverflowRejected() {
            String badState = STATE.replace("\"publisherEpoch\":2",
                    "\"publisherEpoch\":" + java.math.BigInteger.valueOf(Long.MAX_VALUE).add(java.math.BigInteger.ONE));
            assertThatThrownBy(() ->
                    parse(error("base_revision_mismatch", 409, "false", "true", badState), 409))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("MAX_SAFE_INTEGER はちょうど通り、+1 は通らない")
        void safeIntegerBoundary() {
            String ok = STATE.replace("\"publisherEpoch\":2",
                    "\"publisherEpoch\":" + CatalogJsonRules.MAX_SAFE_INTEGER);
            assertThat(parse(error("base_revision_mismatch", 409, "false", "true", ok), 409)).isNotNull();

            String over = STATE.replace("\"publisherEpoch\":2",
                    "\"publisherEpoch\":" + (CatalogJsonRules.MAX_SAFE_INTEGER + 1));
            assertThatThrownBy(() ->
                    parse(error("base_revision_mismatch", 409, "false", "true", over), 409))
                    .hasMessageContaining("9007199254740991 の外");
        }
    }
}
