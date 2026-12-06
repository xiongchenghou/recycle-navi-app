package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.util.Base64;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 監視カメラの写真を見るための短命トークン（NVR 方案 第 2 期・docs/PLAN-nvr-camera-20261110.md）。
 *
 * <p>写真は店内の camera-agent の盤にだけ在る（大王 11-10 裁定③）。画面はこのトークンを持って
 * LAN の代理へ直接取りに行き、代理は署名・期限・範囲だけを見る。<b>形は代理の
 * {@code camera_agent/view_token.py} と 1 バイトも違えない</b>（{@code CameraViewTokenServiceTest} が同じ見本で突き合わせる）:</p>
 * <pre>cam1.&lt;base64url(JSON {"exp":秒,"refs":[...][,"del":true]})&gt;.&lt;base64url(HMAC-SHA256(鍵, "cam1."+本体))&gt;</pre>
 * <p>{@code "del":true} は管理員にだけ付ける（写真の削除・大王 11-10「删除只给管理员」）。持つ人はその refs へ撮ることもできる。</p>
 *
 * <p>鍵 {@code app.camera.view-key}（環境変数 {@code CAMERA_VIEW_KEY}）は代理の {@code CAMERA_VIEW_KEY} と同じ値。
 * 未設定なら発行しない（{@link #isConfigured()} が false → 画面は「監視カメラ未接続」）。</p>
 */
@Service
public class CameraViewTokenService {
    public static final String PREFIX = "cam1";
    /** 代理は 15 分より先の期限を信じない。こちらはそれより短く出す */
    public static final int TTL_SECONDS = 600;
    public static final int MAX_REFS = 20;
    /** 代理の store.REF_RE と同じ */
    public static final Pattern REF = Pattern.compile("^(slip|weigh|test):[A-Za-z0-9_-]{1,64}$");

    private final byte[] key;
    private final Clock clock;

    /** 構築子が 2 つあるので Spring に使う方を明示する（無いと起動で落ちる） */
    @Autowired
    public CameraViewTokenService(@Value("${app.camera.view-key:}") String key) {
        this(key, Clock.systemUTC());
    }

    CameraViewTokenService(String key, Clock clock) {
        this.key = key == null ? new byte[0] : key.getBytes(StandardCharsets.UTF_8);
        this.clock = clock;
    }

    /** 代理と同じく 32 文字以上を求める（短い鍵で動き出さない） */
    public boolean isConfigured() {
        return key.length >= 32;
    }

    /** refs は呼ぶ側で {@link #REF} と件数を検証済みであること */
    public Issued issue(List<String> refs) {
        return issue(refs, false);
    }

    /** refs は呼ぶ側で {@link #REF} と件数を検証済みであること。{@code canDelete} は管理員だけ true */
    public Issued issue(List<String> refs, boolean canDelete) {
        if (!isConfigured()) throw new IllegalStateException("camera view key is not configured");
        long exp = clock.instant().getEpochSecond() + TTL_SECONDS;
        StringBuilder json = new StringBuilder("{\"exp\":").append(exp).append(",\"refs\":[");
        for (int i = 0; i < refs.size(); i++) {
            if (i > 0) json.append(',');
            // REF は英数と : _ - だけなので JSON の escape は要らない
            json.append('"').append(refs.get(i)).append('"');
        }
        json.append(']');
        if (canDelete) json.append(",\"del\":true");
        json.append('}');
        String body = b64(json.toString().getBytes(StandardCharsets.UTF_8));
        String signed = PREFIX + "." + body;
        return new Issued(signed + "." + b64(hmac(signed)), exp);
    }

    private byte[] hmac(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String b64(byte[] b) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    /** {@code expiresAt} は UNIX 秒 */
    public record Issued(String token, long expiresAt) {}
}
