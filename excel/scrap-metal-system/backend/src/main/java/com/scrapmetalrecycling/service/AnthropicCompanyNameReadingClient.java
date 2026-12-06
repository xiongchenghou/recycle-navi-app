package com.scrapmetalrecycling.service;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.StructuredMessage;
import com.anthropic.models.messages.StructuredMessageCreateParams;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * {@link CompanyNameReadingClient} の Claude 実装。鍵は身分証 OCR と同じ {@code ANTHROPIC_API_KEY}。
 *
 * <p>既定のモデルは Haiku（1 回 1 円未満 —— 草稿で大王に示した費用）。社名 1 つを送って
 * 読みを 2 つまで返させるだけの仕事なので、証件を読む Opus は要らない。</p>
 *
 * <p>🔴 <b>1 日の上限</b>（{@code app.company-lookup.ai.daily-limit}）を持つ。③ の一覧（1 日 200 件）が
 * 全部規則で外れたときでも費用が青天井にならないように。上限に達したら {@link #isAvailable()} が
 * false を返し、照会は規則の段だけで返る。数は JVM の中だけで持つ（再起動すると 0 に戻る。
 * 配布は 1 日に数回なので、上限を超えても数倍までで止まる）。</p>
 */
@Slf4j
@Service
public class AnthropicCompanyNameReadingClient implements CompanyNameReadingClient {

    /** 構造化出力の器。readings 以外は返させない */
    public record NameReadings(List<String> readings) {}

    static final String INSTRUCTION = """
            次は日本の取引先の会社名です。社内の台帳に書かれた表記なので、国税庁の法人番号公表サイトに
            登録されている正式な表記と違う書き方になっている可能性があります。

            登録されていそうな別の書き方を最大2つ、readings に入れてください。
            - 英字の名前ならカタカナの読み（例: Cools → クールズ）、カタカナの名前なら英字の綴り（例: クールズ → Cools）
            - 「株式会社」「有限会社」「(株)」などの会社の種類は付けないでください（会社名の核だけ）
            - 元の表記と同じもの、自信の無い当て推量は入れないでください。思いつかなければ空の配列にしてください
            - 説明は要りません

            会社名: %s
            """;

    private final String apiKey;
    private final String model;
    private final boolean enabled;
    private final int dailyLimit;
    /** 一覧の点検（BATCH）の別枠。開単・柜台の {@link #dailyLimit} とは別に数える */
    private final int batchDailyLimit;
    private final Duration timeout;
    /** 試験で待ち続ける相手へ向けるためだけ。null なら SDK の既定（api.anthropic.com） */
    private final String baseUrl;
    private volatile AnthropicClient client;

    private LocalDate countedDay;
    private int usedToday;
    private int batchUsedToday;

    // 🔴 構築子が 2 つあるので Spring が使う方を明示する（外すと既定構築子を探して起動が止まる）
    @org.springframework.beans.factory.annotation.Autowired
    public AnthropicCompanyNameReadingClient(
            @Value("${app.company-lookup.ai.api-key:}") String apiKey,
            @Value("${app.company-lookup.ai.model:claude-haiku-4-5-20251001}") String model,
            @Value("${app.company-lookup.ai.enabled:true}") boolean enabled,
            @Value("${app.company-lookup.ai.daily-limit:300}") int dailyLimit,
            @Value("${app.company-lookup.ai.batch-daily-limit:100}") int batchDailyLimit,
            @Value("${app.company-lookup.ai.timeout-seconds:8}") int timeoutSeconds) {
        this(apiKey, model, enabled, dailyLimit, batchDailyLimit, Duration.ofSeconds(timeoutSeconds), null);
    }

    AnthropicCompanyNameReadingClient(String apiKey, String model, boolean enabled, int dailyLimit,
                                      int batchDailyLimit, Duration timeout, String baseUrl) {
        this.apiKey = apiKey;
        this.model = model;
        this.enabled = enabled;
        this.dailyLimit = dailyLimit;
        this.batchDailyLimit = batchDailyLimit;
        this.timeout = timeout;
        this.baseUrl = baseUrl;
    }

    @Override
    public synchronized boolean isAvailable(boolean batch) {
        if (!enabled || apiKey == null || apiKey.isBlank()) return false;
        return remainingToday(batch) > 0;
    }

    @Override
    public synchronized int remainingToday(boolean batch) {
        rollDay();
        return Math.max(0, batch ? batchDailyLimit - batchUsedToday : dailyLimit - usedToday);
    }

    @Override
    public int dailyLimit(boolean batch) {
        return batch ? batchDailyLimit : dailyLimit;
    }

    @Override
    public List<String> readings(String companyName, boolean batch) {
        if (companyName == null || companyName.isBlank()) return List.of();
        if (!reserve(batch)) return List.of();
        long startedAt = System.currentTimeMillis();
        try {
            StructuredMessage<NameReadings> message = client().messages().create(params(model, companyName));
            if (message.stopReason().filter(StopReason.REFUSAL::equals).isPresent()) {
                log.warn("会社名の読み: モデルが拒否 elapsedMs={}", System.currentTimeMillis() - startedAt);
                return List.of();
            }
            List<String> raw = message.content().stream()
                    .filter(block -> block.text().isPresent())
                    .map(block -> block.text().orElseThrow().text())
                    .filter(Objects::nonNull)
                    .findFirst()
                    .map(NameReadings::readings)
                    .orElse(List.of());
            List<String> out = clean(companyName, raw);
            log.info("会社名の読み elapsedMs={} inputTokens={} outputTokens={} readings={}",
                    System.currentTimeMillis() - startedAt, message.usage().inputTokens(),
                    message.usage().outputTokens(), out.size());
            return out;
        } catch (RuntimeException e) {
            // 例外の本文は残さない（応答の断片が混ざりうる）
            log.warn("会社名の読み: 呼び出し失敗 type={} elapsedMs={}", e.getClass().getSimpleName(),
                    System.currentTimeMillis() - startedAt);
            return List.of();
        }
    }

    /** 送る中身は社名 1 つと指示文だけ（それ以外の顧客情報は載せない） */
    static StructuredMessageCreateParams<NameReadings> params(String model, String companyName) {
        return MessageCreateParams.builder()
                .model(model)
                .maxTokens(200L)
                .outputConfig(NameReadings.class)
                .addUserMessage(INSTRUCTION.formatted(companyName.trim()))
                .build();
    }

    /** 空・元と同じ・重複を落とし、上限で切る。モデルが守らなくてもここで守る */
    static List<String> clean(String original, List<String> raw) {
        if (raw == null) return List.of();
        String self = original == null ? "" : original.trim();
        Set<String> seen = new LinkedHashSet<>();
        for (String r : raw) {
            if (r == null) continue;
            String s = r.trim();
            if (s.isEmpty() || s.length() > 100 || s.equals(self)) continue;
            seen.add(s);
            if (seen.size() >= MAX_READINGS) break;
        }
        return new ArrayList<>(seen);
    }

    /** 今日の枠から 1 回取る。取れなければ false（API は呼ばない） */
    synchronized boolean reserve(boolean batch) {
        if (!isAvailable(batch)) return false;
        if (batch) batchUsedToday++;
        else usedToday++;
        return true;
    }

    private void rollDay() {
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        if (!today.equals(countedDay)) {
            countedDay = today;
            usedToday = 0;
            batchUsedToday = 0;
        }
    }

    private AnthropicClient client() {
        AnthropicClient local = client;
        if (local == null) {
            synchronized (this) {
                local = client;
                if (local == null) {
                    // 🔴 再試行しない（A の査読 #356）: SDK の既定は 2 回再試行するので、応答しない相手だと
                    // timeout の 3 倍待ってから「見つからない」になる。画面の照会は人が待っているので 1 回で諦める
                    var b = AnthropicOkHttpClient.builder().apiKey(apiKey).timeout(timeout).maxRetries(0);
                    if (baseUrl != null) b.baseUrl(baseUrl);
                    local = b.build();
                    client = local;
                }
            }
        }
        return local;
    }
}
