package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CatalogJsonRules;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * active-state 応答の厳格検証（Codex 復審 P1-11 / P1-12）。
 *
 * <p>要点は 3 つ: ①契約外の鍵を落とす ②型を寄せない
 * ③<b>sourceMode と shadowAccepted の 4 通りの組み合わせ</b>のうち、
 * 契約が許すのは 2 通りだけ。以前は条件を見ておらず、
 * {@code maintenance + shadowAccepted=true} で shadow を開始できた。</p>
 */
class CatalogStateResponseValidatorTest {

    private final CatalogStateResponseValidator validator = new CatalogStateResponseValidator();
    private static final String EVENT = "44444444-4444-4444-8444-444444444444";

    private String response(String sourceMode, String shadowAccepted,
                            String shadowEpoch, String lastAccepted) {
        return """
                {"schemaVersion":2,"responseType":"catalog_state","eventId":"%s",
                 "sourceMode":"%s","publisherEpoch":2,"publicationReady":false,
                 "currentActiveRevision":null,"currentActiveChecksum":null,
                 "supportedWireVersions":[2],"shadowAccepted":%s,
                 "currentShadowEpoch":%s,"lastAcceptedSourceVersion":%s,
                 "observedAt":"2030-01-02T08:00:00.125+09:00"}"""
                .formatted(EVENT, sourceMode, shadowAccepted, shadowEpoch, lastAccepted);
    }

    private static final String EPOCH = "\"99999999-9999-4999-8999-999999999999\"";

    private CatalogStateResponseValidator.StateObservation parse(String json) {
        return validator.parseAndValidate(json.getBytes(StandardCharsets.UTF_8), EVENT);
    }

    // ───────── sourceMode × shadowAccepted の 4 通り ─────────

    @ParameterizedTest(name = "{0} + shadowAccepted={1} → 受理")
    @CsvSource({"web_order_shadow,true", "web_order_active,true"})
    @DisplayName("shadow を張っているモードでだけ shadowAccepted=true が許される")
    void shadowModesAcceptShadow(String mode, String accepted) {
        var obs = parse(response(mode, accepted, EPOCH, "0"));
        assertThat(obs.shadowAccepted()).isTrue();
        assertThat(obs.currentShadowEpoch()).isNotNull();
    }

    @ParameterizedTest(name = "{0} + shadowAccepted=false → 受理")
    @CsvSource({"legacy_excel_transition", "maintenance"})
    @DisplayName("shadow を張っていないモードは shadowAccepted=false でなければならない")
    void nonShadowModesRejectShadow(String mode) {
        var obs = parse(response(mode, "false", "null", "null"));
        assertThat(obs.shadowAccepted()).isFalse();
    }

    @ParameterizedTest(name = "{0} + shadowAccepted=true → 拒否")
    @CsvSource({"legacy_excel_transition", "maintenance"})
    @DisplayName("【本丸】shadow を張っていないモードで shadowAccepted=true は契約に無い")
    void nonShadowModeWithShadowAcceptedIsRejected(String mode) {
        assertThatThrownBy(() -> parse(response(mode, "true", EPOCH, "0")))
                .hasMessageContaining("組み合わせが契約に無い");
    }

    @ParameterizedTest(name = "{0} + shadowAccepted=false → 拒否")
    @CsvSource({"web_order_shadow", "web_order_active"})
    @DisplayName("shadow モードなのに shadowAccepted=false も契約に無い")
    void shadowModeWithoutShadowAcceptedIsRejected(String mode) {
        assertThatThrownBy(() -> parse(response(mode, "false", "null", "null")))
                .hasMessageContaining("組み合わせが契約に無い");
    }

    // ───────── 型・鍵 ─────────

    @Test
    @DisplayName("契約外の鍵が混ざっている → 拒否")
    void additionalPropertiesRejected() {
        String json = response("maintenance", "false", "null", "null")
                .replace("\"schemaVersion\":2", "\"schemaVersion\":2,\"extra\":1");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("契約外の項目");
    }

    @Test
    @DisplayName("publicationReady が文字列 \"false\" → 拒否（asBoolean で寄せない）")
    void booleanIsNotCoerced() {
        String json = response("maintenance", "false", "null", "null")
                .replace("\"publicationReady\":false", "\"publicationReady\":\"false\"");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("publicationReady が真偽値でない");
    }

    @Test
    @DisplayName("schemaVersion が文字列 \"2\" → 拒否（asInt で寄せない）")
    void intIsNotCoerced() {
        String json = response("maintenance", "false", "null", "null")
                .replace("\"schemaVersion\":2", "\"schemaVersion\":\"2\"");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("schemaVersion が 2 でない");
    }

    @Test
    @DisplayName("supportedWireVersions が [1,2] → 拒否（v1 との併存を認めない）")
    void wireVersionsMustBeExactlyTwo() {
        String json = response("maintenance", "false", "null", "null")
                .replace("\"supportedWireVersions\":[2]", "\"supportedWireVersions\":[1,2]");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("supportedWireVersions が 1 要素の配列でない");
    }

    @Test
    @DisplayName("publicationReady=false なのに revision が入っている → 拒否（対の規則）")
    void readyPairRule() {
        String json = response("maintenance", "false", "null", "null")
                .replace("\"currentActiveRevision\":null", "\"currentActiveRevision\":7");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("null でなければならない");
    }

    // ───────── safe integer ─────────

    @Test
    @DisplayName("2^64 + n の epoch は切り詰めずに拒否する")
    void beyondLongIsRejected() {
        BigInteger huge = BigInteger.TWO.pow(64).add(BigInteger.valueOf(5));
        String json = response("maintenance", "false", "null", "null")
                .replace("\"publisherEpoch\":2", "\"publisherEpoch\":" + huge);
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("long に収まらない");
    }

    @Test
    @DisplayName("MAX_SAFE_INTEGER はちょうど通り、+1 は通らない")
    void safeIntegerBoundary() {
        String ok = response("maintenance", "false", "null", "null")
                .replace("\"publisherEpoch\":2", "\"publisherEpoch\":" + CatalogJsonRules.MAX_SAFE_INTEGER);
        assertThat(parse(ok).publisherEpoch()).isEqualTo(CatalogJsonRules.MAX_SAFE_INTEGER);

        String over = response("maintenance", "false", "null", "null")
                .replace("\"publisherEpoch\":2", "\"publisherEpoch\":" + (CatalogJsonRules.MAX_SAFE_INTEGER + 1));
        assertThatThrownBy(() -> parse(over)).hasMessageContaining("の外");
    }

    @Test
    @DisplayName("eventId が query と違う → 拒否")
    void eventIdMustMatchQuery() {
        String json = response("maintenance", "false", "null", "null")
                .replace(EVENT, "55555555-5555-4555-8555-555555555555");
        assertThatThrownBy(() -> parse(json)).hasMessageContaining("eventId が query と違う");
    }
}
