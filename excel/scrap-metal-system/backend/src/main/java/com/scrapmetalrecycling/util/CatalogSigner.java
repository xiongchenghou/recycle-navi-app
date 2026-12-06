package com.scrapmetalrecycling.util;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;

/**
 * wire v2 の HMAC-SHA256 署名（{@code canonicalization.md} §3）。
 *
 * <p>preimage は次の 4 段を <b>単一の LF で連結</b>したもの。<b>末尾に LF は付けない</b>。</p>
 * <pre>
 *   eventId
 *   timestamp        （Unix 秒の整数）
 *   keyId
 *   rawRequestBodyUtf8
 * </pre>
 * <p>署名は {@code "v1=" + 小文字hex(HMAC-SHA256(secret, preimage))}。</p>
 *
 * <p><b>必ず「送るバイトそのもの」に対して計算する。</b> DB のオブジェクトから
 * 作り直した JSON に署名すると、キー順や空白の違いで官网側の検証が落ちる。
 * リトライでは body を再直列化せず、Outbox に凍結した raw bytes をそのまま使い、
 * timestamp だけ更新して署名し直す（{@code canonicalization.md} §4）。</p>
 */
public final class CatalogSigner {

    private static final String ALGO = "HmacSHA256";
    public static final String SIGNATURE_PREFIX = "v1=";

    private CatalogSigner() {
    }

    /** 4 段 preimage を組む。デバッグと検証で同じ組み立てを 2 回書かないための単一の口 */
    public static byte[] preimage(String eventId, long unixSeconds, String keyId, byte[] rawBodyUtf8) {
        byte[] head = (eventId + "\n" + unixSeconds + "\n" + keyId + "\n").getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[head.length + rawBodyUtf8.length];
        System.arraycopy(head, 0, out, 0, head.length);
        System.arraycopy(rawBodyUtf8, 0, out, head.length, rawBodyUtf8.length);
        return out;
    }

    /** {@code v1=<64 桁小文字 hex>} */
    public static String sign(String secret, String eventId, long unixSeconds, String keyId, byte[] rawBodyUtf8) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("HMAC secret が未設定（publisher は fail closed）");
        }
        try {
            Mac mac = Mac.getInstance(ALGO);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), ALGO));
            byte[] digest = mac.doFinal(preimage(eventId, unixSeconds, keyId, rawBodyUtf8));
            StringBuilder sb = new StringBuilder(SIGNATURE_PREFIX.length() + 64).append(SIGNATURE_PREFIX);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >> 4) & 0xf, 16));
                sb.append(Character.forDigit(b & 0xf, 16));
            }
            return sb.toString();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HMAC-SHA256 の初期化に失敗", e);
        }
    }

    /** 定時安全比較。長さ違いも含めて早期 return しない */
    public static boolean matches(String expected, String actual) {
        if (expected == null || actual == null) return false;
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                actual.getBytes(StandardCharsets.UTF_8));
    }
}
