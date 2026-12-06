package com.scrapmetalrecycling.service;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 官网 product-images 端点（批4）へ送る本文の手組み JSON。
 *
 * ProductFeedWireBuilder と同じ理由で Jackson を使わない: 送ったバイトが
 * そのまま HMAC 署名対象なので「同じ値なら同じバイト」を自前で保証する。
 * キー順・空白なしを固定。
 */
public final class ProductImageWireBuilder {

    private ProductImageWireBuilder() {
    }

    /** 1 枚ぶんの送信素材。bytes は保存済みの実バイト（base64 前）。 */
    public record ImagePayload(int position, String contentType, String sha256, byte[] bytes) {
    }

    /**
     * images は空も合法（= 訂単側の写真を全部取り下げた）。官网は
     * order-upload なスロットだけを消し、人が選んだ画像には触れない。
     */
    public static byte[] build(String sourceProductId, List<ImagePayload> images,
                               String eventId, long generatedAtEpochSeconds) {
        if (sourceProductId == null || sourceProductId.isBlank()) {
            throw new IllegalArgumentException("sourceProductId が空です");
        }
        Set<Integer> positions = new LinkedHashSet<>();
        for (ImagePayload image : images) {
            if (image == null || image.position() < 1 || image.position() > 3
                    || !positions.add(image.position())
                    || image.sha256() == null || !image.sha256().matches("[0-9a-f]{64}")
                    || image.bytes() == null || image.bytes().length == 0) {
                throw new IllegalArgumentException("画像素材が契約に反しています");
            }
        }

        StringBuilder sb = new StringBuilder(256 + images.size() * 32);
        sb.append("{\"eventId\":\"").append(escape(eventId)).append('"');
        sb.append(",\"generatedAt\":").append(generatedAtEpochSeconds);
        sb.append(",\"sourceProductId\":\"").append(escape(sourceProductId)).append('"');
        sb.append(",\"images\":[");
        for (int i = 0; i < images.size(); i++) {
            ImagePayload image = images.get(i);
            if (i > 0) sb.append(',');
            sb.append("{\"position\":").append(image.position());
            sb.append(",\"contentType\":\"").append(escape(image.contentType())).append('"');
            sb.append(",\"sha256\":\"").append(image.sha256()).append('"');
            sb.append(",\"dataBase64\":\"")
                    .append(Base64.getEncoder().encodeToString(image.bytes()))
                    .append("\"}");
        }
        sb.append("]}");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static String escape(String value) {
        StringBuilder sb = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        return sb.toString();
    }
}
