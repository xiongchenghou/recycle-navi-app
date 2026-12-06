package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

/**
 * 特典の写真を目録風に直す・品名を読む（大王 2026-10-25 問答卡・1 枚 5〜15 円は承認済み）。
 *
 * <ul>
 *   <li>修図: BytePlus ModelArk {@code dola-seedream-5-0-pro}（単色の背景・光を補う）。<b>保存しない</b> —— 前端が
 *       修前・修後を並べ、ADMIN が「用这张」を押したときだけ修後を保存する</li>
 *   <li>品名: 視覚モデルが写真の商品名を 1 行で返す（名前欄へ入れるだけ・直せる）</li>
 *   <li>🔴 鍵は環境変数 {@code BYTEPLUS_ARK_API_KEY} だけ。無い・失敗した → 両方 null で返し、<b>原図のまま上げられる</b>（止めない）</li>
 *   <li>🔴 鍵・写真・応答の本文はログへ書かない（状態コードと秒数だけ）</li>
 *   <li>網から画像を拾わない（送るのは ADMIN が上げた写真だけ）</li>
 * </ul>
 */
@Service
@Slf4j
public class CounterPerkPhotoAiService {

    static final String CATALOG_PROMPT = "Turn this phone photo of a single retail product into a clean catalog product photo. "
            + "Keep the exact same product, packaging, label text, logo and colors - do not redesign or invent anything. "
            + "Place it centered on a plain solid light background, soft even studio lighting, gentle shadow, sharp focus, "
            + "remove hands, clutter and reflections. Square composition.";
    static final String NAME_PROMPT = "この写真の商品名を日本語で 1 行だけ答えてください（例: 伊右衛門 緑茶 525ml）。"
            + "商品名だけを書き、説明・記号・引用符は付けないでください。分からなければ「不明」とだけ答えてください。";
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    private static final ObjectMapper JSON = new ObjectMapper();

    private final String apiKey;
    private final String baseUrl;
    private final String imageModel;
    private final String visionModel;
    private final Duration timeout;
    private volatile HttpClient http;

    public CounterPerkPhotoAiService(
            @Value("${BYTEPLUS_ARK_API_KEY:}") String apiKey,
            @Value("${app.counter-perk.ai.base-url:https://ark.ap-southeast.bytepluses.com/api/v3}") String baseUrl,
            @Value("${app.counter-perk.ai.image-model:dola-seedream-5-0-pro}") String imageModel,
            @Value("${app.counter-perk.ai.vision-model:seed-1-6-250915}") String visionModel,
            @Value("${app.counter-perk.ai.timeout-seconds:60}") int timeoutSeconds) {
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.imageModel = imageModel;
        this.visionModel = visionModel;
        this.timeout = Duration.ofSeconds(Math.max(5, timeoutSeconds));
    }

    /**
     * @param status OK（どちらかが取れた）／NO_KEY（鍵が無い）／FAILED（両方取れなかった）
     * @param enhanced 修後の data URL（取れなければ null）
     * @param suggestedName 読めた品名（取れなければ null）
     */
    public record Assist(String status, String enhanced, String suggestedName) {}

    public boolean configured() {
        return !apiKey.isEmpty();
    }

    public Assist assist(String photoBase64, String contentType) {
        String type = contentType == null ? "" : contentType.trim().toLowerCase();
        if (!TYPES.contains(type)) throw new IllegalArgumentException("写真は JPEG・PNG・WebP です");
        String raw = CounterPerkService.stripDataUrl(photoBase64 == null ? "" : photoBase64);
        if (raw.isBlank()) throw new IllegalArgumentException("写真が空です");
        if (!configured()) return new Assist("NO_KEY", null, null);
        String dataUrl = "data:" + type + ";base64," + raw;
        // 2 つは独立。並べて投げ、片方が落ちてももう片方は使う
        CompletableFuture<String> image = CompletableFuture.supplyAsync(() -> enhance(dataUrl));
        CompletableFuture<String> name = CompletableFuture.supplyAsync(() -> readName(dataUrl));
        String enhanced = image.join();
        String suggested = name.join();
        return new Assist(enhanced == null && suggested == null ? "FAILED" : "OK", enhanced, suggested);
    }

    String enhance(String dataUrl) {
        ObjectNode body = JSON.createObjectNode()
                .put("model", imageModel).put("prompt", CATALOG_PROMPT).put("image", dataUrl)
                .put("response_format", "b64_json").put("size", "2K").put("watermark", false);
        JsonNode out = post("/images/generations", body, "image");
        if (out == null) return null;
        JsonNode first = out.path("data").path(0);
        if (first.hasNonNull("b64_json")) return "data:image/jpeg;base64," + first.path("b64_json").asText();
        return null;
    }

    String readName(String dataUrl) {
        ObjectNode body = JSON.createObjectNode().put("model", visionModel);
        ArrayNode content = body.putArray("messages").addObject().put("role", "user").putArray("content");
        content.addObject().put("type", "image_url").putObject("image_url").put("url", dataUrl);
        content.addObject().put("type", "text").put("text", NAME_PROMPT);
        JsonNode out = post("/chat/completions", body, "vision");
        if (out == null) return null;
        return cleanName(out.path("choices").path(0).path("message").path("content").asText(null));
    }

    /** 視覚モデルの答えを名前欄へ入れられる形へ（1 行・引用符なし・60 字まで・「不明」は無し扱い） */
    static String cleanName(String answer) {
        if (answer == null) return null;
        String line = answer.strip().lines().findFirst().orElse("").strip()
                .replaceAll("^[「『\"'“”]+|[」』\"'“”。]+$", "").strip();
        if (line.isEmpty() || line.equals("不明") || line.equalsIgnoreCase("unknown")) return null;
        return line.length() > 60 ? line.substring(0, 60) : line;
    }

    private JsonNode post(String path, ObjectNode body, String what) {
        long started = System.nanoTime();
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(timeout)
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                    .build();
            HttpResponse<String> response = client().send(request, HttpResponse.BodyHandlers.ofString());
            long ms = (System.nanoTime() - started) / 1_000_000;
            if (response.statusCode() / 100 != 2) {
                // 本文は書かない（入力の写真を映し返す API がある）
                log.warn("counter perk ai {} failed status={} ms={}", what, response.statusCode(), ms);
                return null;
            }
            log.info("counter perk ai {} ok ms={}", what, ms);
            return JSON.readTree(response.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            log.warn("counter perk ai {} interrupted", what);
            return null;
        } catch (Exception e) {
            log.warn("counter perk ai {} failed: {}", what, e.getClass().getSimpleName());
            return null;
        }
    }

    private HttpClient client() {
        HttpClient local = http;
        if (local == null) {
            synchronized (this) {
                local = http;
                if (local == null) http = local = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
            }
        }
        return local;
    }
}
