package com.scrapmetalrecycling.service;

import org.springframework.http.HttpStatus;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Set;

/**
 * 来場カメラが送ってくる 1 枚の画像（V80）。base64 を解いて<b>形を確かめた</b>結果。
 *
 * <p>作業位イベントの原画・そのサムネ・待機スナップとそのサムネ —— 4 通りとも同じ検査を通す。
 * 検査を 4 か所に書き写すと、いつか 1 か所だけ緩む。</p>
 *
 * <h2>ここが既存の身分証写しより 1 つ厳しい理由</h2>
 * <p>{@code CustomerIdDocumentService} は<b>申告された mime を信じる</b>。あちらは人が画面から
 * 上げる経路なので、間違っていても人が見て気づく。こちらは<b>機械が無人で 1 日何百枚も投げる</b>
 * うえ、そのバイトは後で外部の視覚モデルへ送られる。だから先頭バイト（magic）を読んで
 * <b>申告と実体が一致すること</b>まで見る。<b>ImageIO は使わない</b> —— 後端は -Xmx512m で、
 * 4MP の JPEG を復号すると 1 枚で 16MB 級のヒープを踏む。先頭 8 バイトを見るだけで足りる。</p>
 */
public record YardImagePayload(String mime, byte[] bytes, String sha256) {

    /** 移行の CHECK と同じ値。<b>どちらか一方だけ動かさない</b>（片方が通して片方が 500 になる） */
    public static final int MAX_IMAGE_BYTES = 1_048_576;
    /** サムネの上限。一覧が 1 画面で何十枚も並ぶので、緩めると転送量が MB 級になる */
    public static final int MAX_THUMB_BYTES = 24_576;

    /** 移行の CHECK と同じ 2 種。webp を足さないのは、視覚モデル側の対応が揃っていないため */
    public static final Set<String> ALLOWED_MIME = Set.of("image/jpeg", "image/png");

    private static final byte[] JPEG_MAGIC = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF};
    private static final byte[] PNG_MAGIC =
            {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};

    /**
     * 原画として受け取る。{@code field} は 400 の本文に載せる項目名（どの枚が悪いか判るように）。
     */
    public static YardImagePayload ofImage(String field, String mime, String base64) {
        return of(field, mime, base64, MAX_IMAGE_BYTES);
    }

    /** サムネとして受け取る（上限だけ違う） */
    public static YardImagePayload ofThumb(String field, String mime, String base64) {
        return of(field, mime, base64, MAX_THUMB_BYTES);
    }

    private static YardImagePayload of(String field, String mime, String base64, int maxBytes) {
        if (mime == null || !ALLOWED_MIME.contains(mime)) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "UNSUPPORTED_MIME",
                    field + ": JPEG か PNG だけ受け付けます");
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(base64 == null ? "" : base64);
        } catch (IllegalArgumentException e) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "BROKEN_IMAGE",
                    field + ": 画像データを読み取れませんでした");
        }
        if (bytes.length == 0) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "EMPTY_IMAGE",
                    field + ": 画像が空です");
        }
        if (bytes.length > maxBytes) {
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "IMAGE_TOO_LARGE",
                    field + ": " + (maxBytes / 1024) + "KB 以下で送ってください");
        }
        if (!magicMatches(mime, bytes)) {
            // 🔴 申告と実体が食い違う画像を通すと、DB の CHECK は mime 列しか見ないので
            //    「image/jpeg と書かれた別形式のバイト」がそのまま溜まる。気づくのは
            //    数週間後、視覚モデルが読めないと言い出したとき。
            throw new YardAgentException(HttpStatus.BAD_REQUEST, "MIME_MISMATCH",
                    field + ": 申告された形式（" + mime + "）と中身が一致しません");
        }
        return new YardImagePayload(mime, bytes, sha256Hex(bytes));
    }

    /** 先頭バイトが申告どおりか。<b>復号はしない</b>（ヒープ予算） */
    static boolean magicMatches(String mime, byte[] bytes) {
        byte[] magic = "image/png".equals(mime) ? PNG_MAGIC : JPEG_MAGIC;
        if (bytes.length < magic.length) return false;
        for (int i = 0; i < magic.length; i++) {
            if (bytes[i] != magic[i]) return false;
        }
        return true;
    }

    static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 が使えない JVM", e);
        }
    }

    /** ログ・例外に生バイトが混ざらないようにする（画像は個人情報を含み得る） */
    @Override
    public String toString() {
        return "YardImagePayload[mime=" + mime + ", bytes=" + bytes.length
                + ", sha256=" + sha256.substring(0, 8) + "…]";
    }

    /** {@code record} の既定は配列の参照比較になるので、意味のある等価性を自分で持つ */
    @Override
    public boolean equals(Object o) {
        return o instanceof YardImagePayload other
                && mime.equals(other.mime)
                && sha256.equals(other.sha256);
    }

    @Override
    public int hashCode() {
        return sha256.hashCode() * 31 + mime.hashCode();
    }
}
