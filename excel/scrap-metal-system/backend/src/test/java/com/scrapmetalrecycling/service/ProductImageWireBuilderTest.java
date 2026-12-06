package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * 官网 product-images へ送る本文のバイト固定。
 *
 * ProductFeedWireBuilderTest と同じ思想: 送ったバイトがそのまま HMAC 署名対象
 * なので、「同じ値なら同じバイト」を golden で釘打ちする。ここのバイトが
 * 変わったら官网側 parseOrderImages との契約を再確認すること。
 */
class ProductImageWireBuilderTest {

    private static final String SHA_A = "a".repeat(64);
    private static final String SHA_B = "b".repeat(64);

    @Test
    void goldenBytesForTwoImages() {
        byte[] png = new byte[]{(byte) 0x89, 'P', 'N', 'G'};
        byte[] jpg = new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF};
        byte[] body = ProductImageWireBuilder.build("prod-00007",
                List.of(new ProductImageWireBuilder.ImagePayload(1, "image/png", SHA_A, png),
                        new ProductImageWireBuilder.ImagePayload(3, "image/jpeg", SHA_B, jpg)),
                "evt-1", 1_756_600_000L);
        String expected = "{\"eventId\":\"evt-1\",\"generatedAt\":1756600000"
                + ",\"sourceProductId\":\"prod-00007\",\"images\":["
                + "{\"position\":1,\"contentType\":\"image/png\",\"sha256\":\"" + SHA_A
                + "\",\"dataBase64\":\"" + Base64.getEncoder().encodeToString(png) + "\"},"
                + "{\"position\":3,\"contentType\":\"image/jpeg\",\"sha256\":\"" + SHA_B
                + "\",\"dataBase64\":\"" + Base64.getEncoder().encodeToString(jpg) + "\"}]}";
        assertArrayEquals(expected.getBytes(StandardCharsets.UTF_8), body);
    }

    @Test
    void emptyImagesIsLegalWithdrawal() {
        byte[] body = ProductImageWireBuilder.build("prod-00007", List.of(), "evt-2", 1L);
        assertArrayEquals(
                "{\"eventId\":\"evt-2\",\"generatedAt\":1,\"sourceProductId\":\"prod-00007\",\"images\":[]}"
                        .getBytes(StandardCharsets.UTF_8),
                body);
    }

    @Test
    void escapesQuotesAndControlCharacters() {
        byte[] body = ProductImageWireBuilder.build("p\"x", List.of(), "e\\v\n", 1L);
        assertArrayEquals(
                "{\"eventId\":\"e\\\\v\\u000a\",\"generatedAt\":1,\"sourceProductId\":\"p\\\"x\",\"images\":[]}"
                        .getBytes(StandardCharsets.UTF_8),
                body);
    }

    @Test
    void rejectsContractViolations() {
        byte[] bytes = new byte[]{1};
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build(" ", List.of(), "e", 1L));
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build("p", List.of(
                        new ProductImageWireBuilder.ImagePayload(0, "image/png", SHA_A, bytes)), "e", 1L));
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build("p", List.of(
                        new ProductImageWireBuilder.ImagePayload(4, "image/png", SHA_A, bytes)), "e", 1L));
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build("p", List.of(
                        new ProductImageWireBuilder.ImagePayload(1, "image/png", SHA_A, bytes),
                        new ProductImageWireBuilder.ImagePayload(1, "image/png", SHA_B, bytes)), "e", 1L));
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build("p", List.of(
                        new ProductImageWireBuilder.ImagePayload(1, "image/png", "XYZ", bytes)), "e", 1L));
        assertThrows(IllegalArgumentException.class, () ->
                ProductImageWireBuilder.build("p", List.of(
                        new ProductImageWireBuilder.ImagePayload(1, "image/png", SHA_A, new byte[0])), "e", 1L));
    }
}
