package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 跨言語金様との突き合わせ（{@code canonicalization.md} §8 / {@code acceptance-and-cutover.md} §2）。
 *
 * <p><b>金様は vendor したバンドルのバイトから読む。</b> テスト用に「見た目が同じ写し」を
 * 作らない —— 写しを作った瞬間、官网と違うバイトを自分で正解にしてしまう。</p>
 *
 * <p>使う secret は fixture の vector に明記された<b>公開の非生産テスト値</b>。
 * 生産 secret は環境変数にしか置かない。</p>
 */
@DisplayName("wire v2 金様: raw bytes / checksum / HMAC がバイト単位で一致する")
class CatalogWireVectorTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private final CatalogContractBundle bundle = CatalogContractBundle.load();

    private JsonNode vector(String name) throws IOException {
        return MAPPER.readTree(bundle.file("fixtures/" + name));
    }

    /** raw bytes の長さ・SHA-256・HMAC を金様と突き合わせる（全 v2 リクエスト共通の骨） */
    private void assertRawAndSignature(String fixtureName, String vectorName) throws IOException {
        byte[] raw = bundle.file("fixtures/" + fixtureName);
        JsonNode v = vector(vectorName);

        assertThat(raw.length)
                .as(fixtureName + " の raw body バイト数")
                .isEqualTo(v.path("rawBodyUtf8Bytes").asInt());
        assertThat(Sha256.hex(raw))
                .as(fixtureName + " の rawBodySha256")
                .isEqualTo(v.path("rawBodySha256").asText());

        JsonNode h = v.path("headers");
        String signature = CatalogSigner.sign(
                v.path("testSecret").asText(),
                h.path("x-jinwa-event-id").asText(),
                Long.parseLong(h.path("x-jinwa-timestamp").asText()),
                h.path("x-jinwa-key-id").asText(),
                raw);
        assertThat(signature)
                .as(fixtureName + " の HMAC（4 段 preimage・末尾 LF 無し）")
                .isEqualTo(h.path("x-jinwa-signature").asText());
    }

    @Test
    @DisplayName("publication v2: raw bytes・checksum・HMAC がすべて金様と一致")
    void publicationV2MatchesVector() throws IOException {
        assertRawAndSignature("catalog-publication-v2.json", "catalog-publication-v2.vector.json");

        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        JsonNode v = vector("catalog-publication-v2.vector.json");
        assertThat(CatalogCanonicalJson.checksumOf(raw))
                .as("v2 canonical checksum")
                .isEqualTo(v.path("catalogChecksum").asText());
        // fixture の本文に載っている checksum とも当然一致する
        assertThat(CatalogCanonicalJson.checksumOf(raw))
                .isEqualTo(MAPPER.readTree(raw).path("checksum").asText());
    }

    @Test
    @DisplayName("shadow candidate v2: raw bytes・checksum・HMAC がすべて金様と一致")
    void shadowCandidateV2MatchesVector() throws IOException {
        assertRawAndSignature("catalog-shadow-candidate-v2.json", "catalog-shadow-candidate-v2.vector.json");

        byte[] raw = bundle.file("fixtures/catalog-shadow-candidate-v2.json");
        JsonNode v = vector("catalog-shadow-candidate-v2.vector.json");
        assertThat(CatalogCanonicalJson.checksumOf(raw)).isEqualTo(v.path("catalogChecksum").asText());
        assertThat(CatalogCanonicalJson.checksumOf(raw))
                .isEqualTo(MAPPER.readTree(raw).path("checksum").asText());
    }

    @Test
    @DisplayName("active-state query v2: 業務 checksum は無いが raw bytes と HMAC は同じ規則")
    void stateQueryV2MatchesVector() throws IOException {
        assertRawAndSignature("catalog-state-query-v2.json", "catalog-state-query-v2.vector.json");
        assertThat(vector("catalog-state-query-v2.vector.json").has("catalogChecksum"))
                .as("state query は業務 checksum を持たない")
                .isFalse();
    }

    @Test
    @DisplayName("wire v1 は現状互換の監査だけ: 署名規則は同じでも v1 checksum は実装しない")
    void wireV1IsAuditOnly() throws IOException {
        // 署名（4 段 preimage）は版に依らない。ここが一致することは
        // 「v1 で今も通っている」という現状証拠になる。
        assertRawAndSignature("catalog-publication-v1.json", "catalog-publication-v1.vector.json");

        // v1 の checksum は Node の localeCompare 並べ替えに依存する別物で、
        // そもそも v1 の items は slug しか持たず publicItemId が無い。
        // 新 producer は v1 を出さない（PPS-DEC-006）ので実装もしない —— その事実を
        // 「v2 の canonical 器に v1 の本文を通すと publicItemId が無くて落ちる」で固定する。
        // 落ちるということは、v2 が失敗したときに v1 へ<b>落とせない</b>ということでもある。
        assertThatThrownBy(() -> CatalogCanonicalJson.checksumOf(
                bundle.file("fixtures/catalog-publication-v1.json")))
                .as("v1 本文は v2 の canonical 規則を通れない（降格経路が実装として存在しない）")
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("publicItemId");
    }

    @Test
    @DisplayName("checksum は eventId を 1 文字変えただけでも変わる（差し替えて使い回せない）")
    void checksumCoversEventId() {
        String raw = bundle.fileAsString("fixtures/catalog-publication-v2.json");
        String original = CatalogCanonicalJson.checksumOf(raw);
        String tampered = raw.replace(
                "\"eventId\":\"22222222-2222-4222-8222-222222222222\"",
                "\"eventId\":\"22222222-2222-4222-8222-222222222223\"");
        assertThat(tampered).isNotEqualTo(raw);
        assertThat(CatalogCanonicalJson.checksumOf(tampered)).isNotEqualTo(original);
    }

    @Test
    @DisplayName("checksum は items の並び順に依存しない（wire の順序は schema が別に縛る）")
    void checksumIsOrderIndependentAcrossItems() throws IOException {
        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        JsonNode root = MAPPER.readTree(raw);
        List<JsonNode> items = new java.util.ArrayList<>();
        root.path("items").forEach(items::add);
        java.util.Collections.reverse(items);
        com.fasterxml.jackson.databind.node.ObjectNode copy = root.deepCopy();
        com.fasterxml.jackson.databind.node.ArrayNode arr = MAPPER.createArrayNode();
        items.forEach(arr::add);
        copy.set("items", arr);

        assertThat(CatalogCanonicalJson.checksumOf(MAPPER.writeValueAsBytes(copy)))
                .as("checksum 算法は items を publicItemId 昇順に並べ替えてから計算する")
                .isEqualTo(CatalogCanonicalJson.checksumOf(raw));
    }

    @Test
    @DisplayName("キー順・空白の違いは checksum を変えない（canonical 化しているので）")
    void checksumIgnoresKeyOrderAndWhitespace() throws IOException {
        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        // pretty print + キー順を変えて書き戻す
        byte[] pretty = MAPPER.writerWithDefaultPrettyPrinter()
                .writeValueAsBytes(MAPPER.readTree(raw));
        assertThat(pretty).isNotEqualTo(raw);
        assertThat(CatalogCanonicalJson.checksumOf(pretty))
                .isEqualTo(CatalogCanonicalJson.checksumOf(raw));
    }

    @Test
    @DisplayName("HMAC は raw bytes に対して計算する — 整形し直したバイトでは署名が変わる")
    void signatureIsOverRawBytesNotReserialized() throws IOException {
        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        JsonNode v = vector("catalog-publication-v2.vector.json");
        JsonNode h = v.path("headers");
        String secret = v.path("testSecret").asText();
        String eventId = h.path("x-jinwa-event-id").asText();
        long ts = Long.parseLong(h.path("x-jinwa-timestamp").asText());
        String keyId = h.path("x-jinwa-key-id").asText();

        byte[] reserialized = MAPPER.writeValueAsBytes(MAPPER.readTree(raw));   // 末尾 LF が落ちる
        assertThat(reserialized).isNotEqualTo(raw);
        assertThat(CatalogSigner.sign(secret, eventId, ts, keyId, reserialized))
                .as("再直列化した body で署名すると官网の検証は落ちる。だから Outbox は raw bytes を凍結する")
                .isNotEqualTo(h.path("x-jinwa-signature").asText());
    }

    @Test
    @DisplayName("preimage は 4 段を LF で連結し、末尾に LF を付けない")
    void preimageShapeIsExact() {
        byte[] body = "{\"a\":1}".getBytes(StandardCharsets.UTF_8);
        byte[] pre = CatalogSigner.preimage("E", 1700000000L, "K", body);
        assertThat(new String(pre, StandardCharsets.UTF_8))
                .isEqualTo("E\n1700000000\nK\n{\"a\":1}");
        assertThat(pre[pre.length - 1]).isNotEqualTo((byte) '\n');
    }

    @Test
    @DisplayName("secret 未設定なら署名しない（publisher は fail closed）")
    void signerFailsClosedWithoutSecret() {
        assertThatThrownBy(() -> CatalogSigner.sign("", "E", 1L, "K", new byte[]{'{', '}'}))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> CatalogSigner.sign(null, "E", 1L, "K", new byte[]{'{', '}'}))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("整数以外・-0・前置ゼロ・safe integer 超えは canonical 化の時点で拒否する")
    void rejectsForbiddenNumberLiterals() {
        assertThatThrownBy(() -> CatalogCanonicalJson.checksumOf("{\"priceLow\":1.5}"))
                .hasMessageContaining("浮動小数");
        assertThatThrownBy(() -> CatalogCanonicalJson.checksumOf("{\"priceLow\":-0}"))
                .hasMessageContaining("-0");
        assertThatThrownBy(() -> CatalogCanonicalJson.checksumOf("{\"revision\":9007199254740992}"))
                .hasMessageContaining("safe integer");
        // 前置ゼロは JSON として不正なのでパーサ段階で落ちる（どちらでも「通らない」ことが要件）
        assertThatThrownBy(() -> CatalogCanonicalJson.checksumOf("{\"revision\":007}"))
                .isInstanceOf(RuntimeException.class);
    }

    @Test
    @DisplayName("普通の非 ASCII は \\uXXXX にしない（官网の JSON.stringify と同じバイトになる）")
    void nonAsciiStaysRaw() {
        String canonical = CatalogCanonicalJson.canonicalize(
                "{\"b\":\"鉄くず\",\"a\":\"銅\"}".getBytes(StandardCharsets.UTF_8));
        assertThat(canonical)
                .as("キーは昇順に並び替わるが、日本語はそのまま出る")
                .isEqualTo("{\"a\":\"銅\",\"b\":\"鉄くず\"}");
    }

    @Test
    @DisplayName("制御文字と \" \\ はエスケープする")
    void escapesControlCharacters() {
        String canonical = CatalogCanonicalJson.canonicalize(
                "{\"a\":\"x\\ty\\u0001\\\"z\\\\\"}".getBytes(StandardCharsets.UTF_8));
        assertThat(canonical).isEqualTo("{\"a\":\"x\\ty\\u0001\\\"z\\\\\"}");
    }
}
