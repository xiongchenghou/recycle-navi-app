package com.scrapmetalrecycling.util;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * SHA-256 の hex エンコード。{@code CatalogContractBundle.sha256Hex} から抽出した汎用ユーティリティ。
 *
 * <h2>なぜ独立したクラスなのか</h2>
 * <p>{@code CatalogContractBundle}（vendor 済み wire v2 契約バンドル）は将来的に丸ごと削除される
 * 予定だが、このハッシュ関数自体は契約とは無関係な箇所からも広く呼ばれている
 * ——たとえば旧 ExcelGrantCodeHasher（Excel 一次性 code ハッシュ・2026-10-23 撤去）。契約バンドルを削除する前にここへ切り出しておかないと、
 * 削除作業が無関係なコードを巻き込んで壊す。</p>
 *
 * <p><b>アルゴリズム・エンコード・戻り値の形式は元の実装と完全に同一</b>
 * （逐字移植。1 バイトも変えていない）。この値は HMAC 署名や Excel grant code の
 * ハッシュに使われており、出力が変わると保存済みの grant code が黙って照合不能になる。</p>
 */
public final class Sha256 {

    private Sha256() {
    }

    public static String hex(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(bytes);
            StringBuilder sb = new StringBuilder(64);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >> 4) & 0xf, 16));
                sb.append(Character.forDigit(b & 0xf, 16));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 が使えない JVM", e);
        }
    }
}
