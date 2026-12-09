package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CatalogSigner;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 官网への送信口。<b>既定は無効</b>で、有効にしても allowlist の宛先しか叩けない。
 *
 * <h2>なぜ二重の門なのか</h2>
 * <p>契約は C0〜C3 のあいだ「外発は既定で関閉」、C4a でも
 * 「テスト harness が allowlisted localhost／隔離 endpoint に<b>一時的に</b>有効化するだけ」
 * と定めている。フラグ 1 枚だと、設定を 1 行間違えただけで本物の官网に飛び得る。
 * だから「有効フラグ」と「宛先の allowlist」を独立に持ち、両方通らなければ送らない。</p>
 *
 * <p>生産 secret は環境変数にしか置かない。未設定なら {@link CatalogSigner} が
 * 署名を拒むので、鍵が無い状態では物理的に送れない（fail closed）。</p>
 */
@Service
@Slf4j
public class CatalogPublisher {

    private final boolean enabled;
    private final String baseUrl;
    private final String keyId;
    private final String secret;
    private final List<String> allowedHosts;
    private final HttpClient http;

    public CatalogPublisher(
            @Value("${app.public-price.publisher.enabled:false}") boolean enabled,
            @Value("${app.public-price.publisher.base-url:}") String baseUrl,
            @Value("${app.public-price.publisher.key-id:}") String keyId,
            @Value("${app.public-price.publisher.secret:}") String secret,
            @Value("${app.public-price.publisher.allowed-hosts:127.0.0.1,localhost}") String allowedHosts,
            @Value("${app.public-price.publisher.timeout-seconds:15}") int timeoutSeconds) {
        this.enabled = enabled;
        this.baseUrl = baseUrl == null ? "" : baseUrl.trim();
        this.keyId = keyId == null ? "" : keyId.trim();
        this.secret = secret == null ? "" : secret;
        this.allowedHosts = java.util.Arrays.stream(allowedHosts.split(","))
                .map(String::trim).map(s -> s.toLowerCase(Locale.ROOT))
                .filter(s -> !s.isEmpty()).toList();
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(timeoutSeconds))
                .followRedirects(HttpClient.Redirect.NEVER)   // 転送先で allowlist を抜けさせない
                .build();
        if (enabled) {
            log.warn("⚠ 公開価格 publisher が有効です: baseUrl={} allowedHosts={}", sanitizedBaseUrl(), this.allowedHosts);
        } else {
            log.info("公開価格 publisher は無効（既定）。外発は行いません。");
        }
    }

    /**
     * ログ・readiness に出してよい形。scheme://host:port だけ —— userinfo・query・
     * fragment は落とす（復審003 P2-04）。base-url が URI として不正なら固定文字列を返す
     * （不正な生文字列をそのまま漏らさないため）。
     */
    private String sanitizedBaseUrl() {
        if (baseUrl.isEmpty()) return "(未設定)";
        try {
            return sanitized(URI.create(baseUrl));
        } catch (IllegalArgumentException e) {
            return "(不正な URL)";
        }
    }

    private static String sanitized(URI uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        int port = uri.getPort();
        return scheme + "://" + host + (port >= 0 ? ":" + port : "");
    }

    /** 設定として有効か。既定は false */
    public boolean isEnabled() {
        return enabled;
    }

    public String keyId() {
        return keyId;
    }

    /**
     * 送信できる状態か（フラグ・宛先・鍵の 3 つが揃っているか）を人が読める形で返す。
     * 画面と交接報告に「なぜ送らないのか」をそのまま出せるようにしてある。
     */
    public String readiness() {
        if (!enabled) return "DISABLED: app.public-price.publisher.enabled が false（既定）";
        if (baseUrl.isEmpty()) return "DISABLED: base-url が未設定";
        if (keyId.isEmpty()) return "DISABLED: key-id が未設定";
        if (secret.isEmpty()) return "DISABLED: 署名鍵が未設定（環境変数のみ）";
        try {
            assertAllowed(URI.create(baseUrl));
        } catch (RuntimeException e) {
            return "DISABLED: " + e.getMessage();
        }
        return "ENABLED: " + sanitizedBaseUrl();
    }

    /**
     * 署名して POST する。
     *
     * @throws PublisherDisabledException 無効・宛先が allowlist 外・鍵が無い、のいずれか
     */
    public PublisherResponse post(String path, byte[] rawBody, String eventId, long unixSeconds) {
        return send(path, rawBody, eventId, unixSeconds, false);
    }

    /** 同じ HMAC・allowlist・HTTPS 門で空正文 GET を送る。 */
    public PublisherResponse get(String path, String eventId, long unixSeconds) {
        return send(path, new byte[0], eventId, unixSeconds, true);
    }

    private PublisherResponse send(String path, byte[] rawBody, String eventId,
                                   long unixSeconds, boolean get) {
        // 演示套件: 官網への外発の唯一の出口。手動の同期・商品保存・outbox・画像も全部ここを通る
        if (com.scrapmetalrecycling.config.DemoMode.blocks("公開価格 publisher")) {
            throw new PublisherDisabledException("デモ環境のため官網へは送りません（DEMO_MODE）。");
        }
        if (!enabled) {
            throw new PublisherDisabledException(
                    "公開価格 publisher は無効です（既定）。外発は行いません。");
        }
        if (baseUrl.isEmpty() || keyId.isEmpty()) {
            throw new PublisherDisabledException("publisher の base-url / key-id が未設定です。");
        }
        URI uri = URI.create(baseUrl + path);
        assertAllowed(uri);

        // 署名は<b>送るバイトそのもの</b>に対して。再送でも body は作り直さず、
        // timestamp だけ更新して署名し直す（契約 canonicalization.md §4）
        String signature = CatalogSigner.sign(secret, eventId, unixSeconds, keyId, rawBody);

        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder(uri)
                .header("Content-Type", "application/json")
                .header("X-Jinwa-Event-Id", eventId)
                .header("X-Jinwa-Timestamp", String.valueOf(unixSeconds))
                .header("X-Jinwa-Key-Id", keyId)
                .header("X-Jinwa-Signature", signature)
                .timeout(Duration.ofSeconds(30));
        HttpRequest request = get ? requestBuilder.GET().build()
                : requestBuilder.POST(HttpRequest.BodyPublishers.ofByteArray(rawBody)).build();
        try {
            HttpResponse<byte[]> response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            return new PublisherResponse(response.statusCode(), response.body());
        } catch (java.io.IOException e) {
            throw new PublisherTransportException("送信に失敗: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new PublisherTransportException("送信が中断された", e);
        }
    }

    /**
     * allowlist の判定。<b>ホスト名の完全一致のみ</b>。
     * 前方・後方一致にすると {@code evil-localhost.example.com} のような宛先が通る。
     *
     * <p><b>scheme は許可集合で絞る</b>（Codex 審査 #9 / 復審 002 P2-03）。
     * https のみ、loopback に限り http も許す。それ以外（ftp / file / 空）は
     * <b>claim の前に</b>落とす —— readiness を通してしまうと、
     * 1 通も出せないのに attempt と INFLIGHT だけが増える。
     * 署名は改竄は検出するが盗聴は防がない —— 平文 HTTP で外へ出すと、
     * 経路上で本文と署名ヘッダの組をそのまま収集・再生できる。
     * ローカルのテストスタブ（127.0.0.1 / localhost）だけ HTTP を許す。</p>
     */
    void assertAllowed(URI uri) {
        // 【復審003 P2-04】scheme は絞っていたが、userinfo／query／fragment は素通りしていた。
        // base-url にこれらが混ざると readiness() と例外メッセージがそのままログ・画面に出て、
        // 認証情報やクエリの秘密がログへ漏れる。宛先を特定するのに一切必要ないので、
        // 存在すること自体を拒否する（scheme/host/port だけを許可された形とする）。
        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new PublisherDisabledException(
                    "base-url に userinfo／query／fragment は許可されません（宛先: " + sanitized(uri) + "）。");
        }
        String host = uri.getHost();
        if (host == null) {
            throw new PublisherDisabledException("宛先ホストが読めません: " + sanitized(uri));
        }
        String lower = host.toLowerCase(Locale.ROOT);
        if (!allowedHosts.contains(lower)) {
            throw new PublisherDisabledException(
                    "宛先 " + host + " は allowlist にありません（許可: " + allowedHosts + "）。"
                            + "有効フラグだけでは送れません。");
        }
        boolean loopback = lower.equals("127.0.0.1") || lower.equals("localhost")
                || lower.equals("::1") || lower.equals("[::1]");
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);

        // 【復審 002 P2-03】以前は「https でなければ落とす」を loopback 以外にしか掛けておらず、
        // `ftp://localhost` のような宛先が readiness を通り、claim して attempt を作ってから
        // HttpRequest が落ちていた。**scheme の許可集合そのものを先に絞る**。
        boolean schemeOk = "https".equals(scheme) || (loopback && "http".equals(scheme));
        if (!schemeOk) {
            throw new PublisherDisabledException(
                    "許可されない scheme です（" + (scheme.isEmpty() ? "無し" : scheme) + "）。"
                            + "https のみ、loopback に限り http も可（宛先: " + sanitized(uri) + "）。"
                            + "署名は盗聴を防がないので、平文で外へは出しません。");
        }
    }

    public record PublisherResponse(int status, byte[] body) {
        public boolean isRetryableStatus() {
            return status == 429 || status >= 500;
        }
    }

    /** 設定として送れない。<b>これは異常ではなく既定の状態</b> */
    public static class PublisherDisabledException extends RuntimeException {
        public PublisherDisabledException(String message) {
            super(message);
        }
    }

    /** 網の問題。同じバイトで再送してよい */
    public static class PublisherTransportException extends RuntimeException {
        public PublisherTransportException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
