package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.CatalogJsonRules;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.math.BigInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * wire の整数境界（Codex 復審 002 P1-01）。
 *
 * <h2>なぜもう一度なのか</h2>
 * <p>復審 001 の P1-12 で「安全な整数」を入れたが、直したのは
 * <b>active-state と error の 2 つだけ</b>だった。正式回執・shadow 回執・
 * supportedWireVersions には裸の {@code asLong()} / {@code intValue()} が残っていて、
 * {@code 2^64+n} が {@code n} に切り詰められる経路が生きていた。
 * 「対応済み」と報告したのに閉じていなかったので、ここで全経路を固定する。</p>
 *
 * <p>fixture を土台にして<b>1 つの整数だけ</b>を置き換える形にしてある ——
 * こうしないと「別の理由で落ちているのに通ったつもり」になる。</p>
 */
@DisplayName("wire の整数境界: 切り詰めを許さない（正式回執 / shadow / wire version）")
class CatalogWireIntegerBoundaryTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private final CatalogContractBundle bundle = CatalogContractBundle.load();

    private static final BigInteger TWO_POW_64_PLUS_2 = BigInteger.TWO.pow(64).add(BigInteger.valueOf(2));
    private static final BigInteger LONG_MAX_PLUS_1 =
            BigInteger.valueOf(Long.MAX_VALUE).add(BigInteger.ONE);

    private ObjectNode fixture(String name) throws IOException {
        return (ObjectNode) MAPPER.readTree(bundle.file("fixtures/" + name));
    }

    private byte[] withRawNumber(ObjectNode node, String field, BigInteger value) {
        // Jackson は BigInteger をそのまま出せる（文字列にしない）
        node.put(field, new java.math.BigDecimal(value));
        return node.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    @Nested
    @DisplayName("正式回執（publication receipt）")
    class PublicationReceipt {

        private final CatalogReceiptValidator validator = new CatalogReceiptValidator();

        @Test
        @DisplayName("publisherEpoch = 2^64+2 は n に切り詰められず拒否される")
        void epochBeyondLong() throws IOException {
            byte[] body = withRawNumber(fixture("catalog-publication-receipt-v2.json"),
                    "publisherEpoch", TWO_POW_64_PLUS_2);
            assertThatThrownBy(() -> validator.parseAndValidate(body))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("appliedRevision = Long.MAX_VALUE+1 も拒否")
        void revisionBeyondLong() throws IOException {
            byte[] body = withRawNumber(fixture("catalog-publication-receipt-v2.json"),
                    "appliedRevision", LONG_MAX_PLUS_1);
            assertThatThrownBy(() -> validator.parseAndValidate(body))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("MAX_SAFE_INTEGER + 1 は範囲外として拒否")
        void beyondSafeInteger() throws IOException {
            byte[] body = withRawNumber(fixture("catalog-publication-receipt-v2.json"),
                    "publisherEpoch", BigInteger.valueOf(CatalogJsonRules.MAX_SAFE_INTEGER + 1));
            assertThatThrownBy(() -> validator.parseAndValidate(body))
                    .hasMessageContaining("の外");
        }

        @Test
        @DisplayName("土台の fixture 自体は通る（別の理由で落ちていないことの確認）")
        void fixtureItselfIsValid() throws IOException {
            assertThat(validator.parseAndValidate(
                    bundle.file("fixtures/catalog-publication-receipt-v2.json"))).isNotNull();
        }
    }

    @Nested
    @DisplayName("shadow 回執")
    class ShadowReceipt {

        private final CatalogShadowReceiptValidator validator = new CatalogShadowReceiptValidator();

        @Test
        @DisplayName("sourceVersion = 2^64+2 は拒否（14 日の観測窓を偽れない）")
        void sourceVersionBeyondLong() throws IOException {
            byte[] body = withRawNumber(fixture("catalog-shadow-receipt-v2.json"),
                    "sourceVersion", TWO_POW_64_PLUS_2);
            assertThatThrownBy(() -> validator.parseAndValidate(body))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("lastAcceptedSourceVersion = Long.MAX_VALUE+1 も拒否")
        void lastAcceptedBeyondLong() throws IOException {
            byte[] body = withRawNumber(fixture("catalog-shadow-receipt-v2.json"),
                    "lastAcceptedSourceVersion", LONG_MAX_PLUS_1);
            assertThatThrownBy(() -> validator.parseAndValidate(body))
                    .hasMessageContaining("long に収まらない");
        }

        @Test
        @DisplayName("currentActiveRevision と checksum は<b>対</b>（片方だけは拒否）")
        void activePairRule() throws IOException {
            ObjectNode n = fixture("catalog-shadow-receipt-v2.json");
            n.putNull("currentActiveChecksum");
            assertThatThrownBy(() -> validator.parseAndValidate(
                    n.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                    .hasMessageContaining("対でなければならない");
        }

        @Test
        @DisplayName("土台の fixture 自体は通る")
        void fixtureItselfIsValid() throws IOException {
            assertThat(validator.parseAndValidate(
                    bundle.file("fixtures/catalog-shadow-receipt-v2.json"))).isNotNull();
        }
    }

    @Nested
    @DisplayName("supportedWireVersions")
    class WireVersion {

        private final CatalogStateResponseValidator validator = new CatalogStateResponseValidator();

        private byte[] stateWith(String versionsJson) throws IOException {
            ObjectNode n = fixture("catalog-state-response-v2.json");
            n.set("supportedWireVersions", MAPPER.readTree(versionsJson));
            return n.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }

        private String eventIdOfFixture() throws IOException {
            return fixture("catalog-state-response-v2.json").path("eventId").asText();
        }

        @Test
        @DisplayName("【本丸】2^32+2 は intValue() で 2 に見えるが、通してはいけない")
        void versionThatLooksLikeTwoAfterTruncation() throws IOException {
            BigInteger looksLikeTwo = BigInteger.TWO.pow(32).add(BigInteger.valueOf(2));
            assertThatThrownBy(() ->
                    validator.parseAndValidate(stateWith("[" + looksLikeTwo + "]"), eventIdOfFixture()))
                    .hasMessageContaining("supportedWireVersions の要素が 2 でない");
        }

        @Test
        @DisplayName("[1,2] は拒否（v1 との併存を認めない）")
        void twoElementsRejected() throws IOException {
            assertThatThrownBy(() -> validator.parseAndValidate(stateWith("[1,2]"), eventIdOfFixture()))
                    .hasMessageContaining("1 要素の配列でない");
        }

        @Test
        @DisplayName("土台の fixture 自体は通る")
        void fixtureItselfIsValid() throws IOException {
            assertThat(validator.parseAndValidate(
                    bundle.file("fixtures/catalog-state-response-v2.json"), eventIdOfFixture())).isNotNull();
        }
    }
}
