package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * BytePlus 音声合成（TTS 2.0・単方向ストリーミング HTTP）。OCR の声と同じ Bonnie で 1 文を mp3 にする
 * （大王 2026-10-25: 特典の名前の声を後端で作る・按次課金を承認）。
 *
 * <p>鍵は環境変数 {@code BYTEPLUS_TTS_API_KEY}・{@code BYTEPLUS_TTS_APP_KEY}（音声の製品の鍵。Ark の
 * {@code ARK_API_KEY} とは別物）。どちらかが空なら {@link #isConfigured()} が false で、呼び手は作らずに済ませる。
 * 🔴 鍵・応答の本文をログや例外の文に入れない。</p>
 */
@Service
public class BytePlusTtsClient {

    /** OCR の録音と同じ声（Bonnie・やさしい親しみ） */
    public static final String SPEAKER = "ja_female_bv024_uranus_bigtts";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final String apiKey;
    private final String appKey;
    private final String endpoint;
    private final String resourceId;
    private final Duration timeout;
    private volatile HttpClient http;

    public BytePlusTtsClient(
            @Value("${app.byteplus.tts.api-key:}") String apiKey,
            @Value("${app.byteplus.tts.app-key:}") String appKey,
            @Value("${app.byteplus.tts.endpoint:https://voice.ap-southeast-1.bytepluses.com/api/v3/tts/unidirectional}")
            String endpoint,
            @Value("${app.byteplus.tts.resource-id:seed-tts-2.0}") String resourceId,
            @Value("${app.byteplus.tts.timeout-seconds:30}") int timeoutSeconds) {
        this.apiKey = apiKey;
        this.appKey = appKey;
        this.endpoint = endpoint;
        this.resourceId = resourceId;
        this.timeout = Duration.ofSeconds(timeoutSeconds);
    }

    public boolean isConfigured() {
        return apiKey != null && !apiKey.isBlank() && appKey != null && !appKey.isBlank();
    }

    /**
     * 日本語の 1 文を mp3（24 kHz）にする。
     *
     * @throws TtsException 応答が失敗・音が 1 バイトも無い・通信できない。文は理由の短い説明だけ（鍵・本文を含まない）
     */
    public byte[] synthesizeJaMp3(String text) {
        if (!isConfigured()) throw new TtsException("音声合成の鍵が未設定");
        HttpRequest req = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(timeout)
                .header("X-Api-Key", apiKey)
                .header("X-Api-App-Key", appKey)
                .header("X-Api-Resource-Id", resourceId)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(requestBody(text), StandardCharsets.UTF_8))
                .build();
        // 🔴 本文の読み取りまで含めて締め切る。ofInputStream だと頭が返った後に本文が止まると readLine が永久に待ち、
        // 1 本の糸で順に作る PerkNameVoiceService の後ろの特典まで止まる（Codex 査読 #1108）
        CompletableFuture<HttpResponse<byte[]>> pending = client().sendAsync(req, HttpResponse.BodyHandlers.ofByteArray());
        HttpResponse<byte[]> res;
        try {
            res = pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            pending.cancel(true);
            throw new TtsException("音声合成が " + timeout.toSeconds() + " 秒で返らなかった");
        } catch (InterruptedException e) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
            throw new TtsException("音声合成の通信が中断された");
        } catch (ExecutionException e) {
            Throwable c = e.getCause() == null ? e : e.getCause();
            throw new TtsException("音声合成へ接続できない（" + c.getClass().getSimpleName() + "）");
        }
        if (res.statusCode() / 100 != 2) {
            throw new TtsException("音声合成が HTTP " + res.statusCode() + " を返した");
        }
        try {
            return readStream(new ByteArrayInputStream(res.body()));
        } catch (TtsException e) {
            throw e;
        } catch (Exception e) {
            throw new TtsException("音声合成の応答を読めない（" + e.getClass().getSimpleName() + "）");
        }
    }

    static String requestBody(String text) {
        ObjectNode additions = JSON.createObjectNode();
        // 漢字を中国語で読まれないよう日本語だけで読ませる
        additions.put("explicit_language", "ja");
        additions.put("disable_markdown_filter", true);
        additions.put("disable_emoji_filter", true);
        ObjectNode body = JSON.createObjectNode();
        body.putObject("user").put("uid", "jinwa-counter-perk");
        ObjectNode params = body.putObject("req_params");
        params.put("text", text);
        params.put("speaker", SPEAKER);
        params.putObject("audio_params").put("format", "mp3").put("sample_rate", 24000);
        params.put("additions", additions.toString());
        return body.toString();
    }

    /** 1 行 1 JSON の流れから音の断片（base64）を集める。code が 0・20000000 以外なら失敗 */
    static byte[] readStream(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        String line;
        while ((line = r.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            JsonNode msg = JSON.readTree(line);
            JsonNode code = msg.get("code");
            if (code != null && !code.isNull() && code.asLong() != 0 && code.asLong() != 20_000_000) {
                throw new TtsException("音声合成が失敗を返した（code " + code.asLong() + "）");
            }
            JsonNode data = msg.get("data");
            if (data != null && data.isTextual() && !data.asText().isEmpty()) {
                buf.write(Base64.getDecoder().decode(data.asText()));
            }
        }
        if (buf.size() == 0) throw new TtsException("音声合成が音を 1 バイトも返さなかった");
        return buf.toByteArray();
    }

    private HttpClient client() {
        HttpClient c = http;
        if (c == null) {
            synchronized (this) {
                if (http == null) http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
                c = http;
            }
        }
        return c;
    }

    public static class TtsException extends RuntimeException {
        public TtsException(String message) {
            super(message);
        }
    }
}
