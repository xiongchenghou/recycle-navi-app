package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;

/**
 * 店舗アプリの暗証番号の暗号化（V212〔仮番〕・大王 2026-11-11 裁定①「サーバーで暗号化して持つ」）。
 *
 * <ul>
 *   <li>AES-256-GCM。鍵は環境変数 {@code STORE_AGENT_SECRET_KEY}（32 文字以上）の SHA-256。DB には鍵を置かない</li>
 *   <li>AAD に「端末・モジュール・名前」を入れる —— 暗号文を別の行・別の端末へ写しても復号できない</li>
 *   <li>🔴 鍵が無ければ保存も取り出しも断る（fail-closed）。平文で置く道は作らない</li>
 *   <li>⚠️ 鍵を替えると既存の暗号文は全部読めなくなる。替えるときは画面から入れ直す</li>
 * </ul>
 */
@Component
public class StoreAgentSecretCipher {

    static final String PREFIX = "v1:";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    static final int MIN_KEY_CHARS = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final SecretKeySpec key;

    public StoreAgentSecretCipher(@Value("${app.store-agent.secret-key:}") String rawKey) {
        this.key = rawKey == null || rawKey.trim().length() < MIN_KEY_CHARS ? null
                : new SecretKeySpec(sha256(rawKey.trim()), "AES");
    }

    /** 鍵が設定されていない（または短すぎる） */
    public static class NotConfiguredException extends RuntimeException {
        public NotConfiguredException() {
            super("暗証番号を保存する鍵（STORE_AGENT_SECRET_KEY）がサーバーに設定されていません");
        }
    }

    public boolean isConfigured() {
        return key != null;
    }

    public String encrypt(UUID terminalId, String module, String name, String plain) {
        if (key == null) throw new NotConfiguredException();
        try {
            byte[] iv = new byte[IV_BYTES];
            RANDOM.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            c.updateAAD(aad(terminalId, module, name));
            byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, out, 0, iv.length);
            System.arraycopy(ct, 0, out, iv.length, ct.length);
            return PREFIX + Base64.getEncoder().encodeToString(out);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("暗証番号を暗号化できませんでした", e);
        }
    }

    public String decrypt(UUID terminalId, String module, String name, String stored) {
        if (key == null) throw new NotConfiguredException();
        if (stored == null || !stored.startsWith(PREFIX)) throw new IllegalStateException("暗号文の形が違います");
        try {
            byte[] all = Base64.getDecoder().decode(stored.substring(PREFIX.length()));
            if (all.length <= IV_BYTES) throw new IllegalStateException("暗号文の形が違います");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, all, 0, IV_BYTES));
            c.updateAAD(aad(terminalId, module, name));
            byte[] plain = c.doFinal(all, IV_BYTES, all.length - IV_BYTES);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            // 鍵が替わった・別の行の暗号文を写した。中身は言わない
            throw new IllegalStateException("暗証番号を読めませんでした（鍵が替わったか、別の行の暗号文です）");
        }
    }

    private static byte[] aad(UUID terminalId, String module, String name) {
        return (terminalId + "|" + module + "|" + name).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
