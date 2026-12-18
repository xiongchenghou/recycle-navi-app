package com.scrapmetalrecycling.service;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.models.messages.Base64ImageSource;
import com.anthropic.models.messages.ContentBlockParam;
import com.anthropic.models.messages.ImageBlockParam;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.StructuredMessage;
import com.anthropic.models.messages.StructuredMessageCreateParams;
import com.anthropic.models.messages.TextBlockParam;
import com.anthropic.models.messages.ThinkingConfigDisabled;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Claude API で来場カメラの 1 枚からナンバーを読む。
 *
 * <p>呼び方は {@link AnthropicIdDocumentOcrClient} と同じ（構造化出力・拒否は空・
 * ログは所要時間とトークン数だけ）。<b>ナンバーの文字はログに書かない</b> ——
 * 車両番号は客を特定できる。</p>
 *
 * <h2>プロンプトの硬い約束（2026-09-04 設計書 §2.4.4 から）</h2>
 * <ul>
 *   <li>人物は識別しない・描写しない・数えない</li>
 *   <li>読める文字だけ。読めない桁は {@code ?}。<b>推測しない</b></li>
 * </ul>
 */
@Service
@Slf4j
public class AnthropicYardPlateReader implements YardPlateReader {

    static final String INSTRUCTION = """
            この画像は、金属リサイクル工場の構内を撮った監視カメラの 1 コマです。
            写っている車両のナンバープレート（日本の自動車登録番号標）を、見えているとおりに読み取ってください。

            守ること:
            - 人物（運転者・同乗者・作業員・歩行者）は識別しない・描写しない・人数も数えないでください。
            - 読める文字だけを書いてください。**推測して埋めないでください。**
              読めない桁・文字は ? にしてください（例: 12-?4）。項目ごと読めないときは null にしてください。
            - region は地名（例: 湘南、横浜、相模）。
            - classNo は地名の右の分類番号（1〜3 文字。例: 330、30A）。
            - kana は一連番号の左の平仮名 1 文字。
            - serial は大きく書かれた一連番号を見えたとおりに（例: 12-34、・・・1、・1 23）。
            - 車両が複数写っているときは、ナンバーがいちばん大きく写っている 1 台だけを読んでください。
            - plateVisibility は clear（四つとも読める）／partial（一部だけ読める）／none（ナンバーが写っていない・全く読めない）。
              none のときは region・classNo・kana・serial をすべて null にしてください。
            - 車体に書かれた社名や電話番号は読まないでください。
            - notes には読みにくかった理由を 30 字以内で（暗い・斜め・遠い・泥・逆光 など。個人情報は書かない）。
            - boxLeft・boxTop・boxRight・boxBottom は、読んだナンバープレートの外枠の位置です。
              画像の左上を (0, 0)、右下を (1, 1) とする割合（0〜1 の小数）で書いてください。
              ナンバーが写っていないときは 4 つとも null にしてください。
            - vehicleType はいちばん大きく写っている物: truck（トラック・軽トラ・乗用車など公道を走る車）／forklift（フォークリフト）／cart（台車・手押し車）／machine（重機・ショベル）／none（車両が写っていない。人だけ・何も無い）。人と車両が両方写っていれば車両のほう。
            """;

    private final String apiKey;
    private final String model;
    private final Duration timeout;
    /** 試験で手元の偽の口へ向けるときだけ入る。本番は null（SDK の既定の宛先） */
    private final String baseUrl;
    private volatile AnthropicClient client;

    @org.springframework.beans.factory.annotation.Autowired
    public AnthropicYardPlateReader(
            @Value("${app.yard.read.api-key:}") String apiKey,
            @Value("${app.yard.read.model:claude-haiku-5-5}") String model,
            @Value("${app.yard.read.timeout-seconds:30}") int timeoutSeconds) {
        this(apiKey, model, Duration.ofSeconds(timeoutSeconds), null);
    }

    AnthropicYardPlateReader(String apiKey, String model, Duration timeout, String baseUrl) {
        this.apiKey = apiKey;
        this.model = model;
        this.timeout = timeout;
        this.baseUrl = baseUrl;
    }

    @Override
    public boolean isConfigured() {
        return apiKey != null && !apiKey.isBlank();
    }

    @Override
    public String modelId() {
        return model;
    }

    @Override
    public Optional<RawPlate> read(byte[] imageBytes, String mime) {
        return read(imageBytes, mime, model);
    }

    /**
     * モデルを指定して読む（V234: 会社設定で選んだモデルを {@link RoutingYardPlateReader} が渡す）。
     * {@code model} が空なら設定ファイルの既定。
     */
    @Override
    public Optional<RawPlate> read(byte[] imageBytes, String mime, String model) {
        if (model == null || model.isBlank()) model = this.model;
        if (!isConfigured() || imageBytes == null || imageBytes.length == 0) return Optional.empty();
        long startedAt = System.currentTimeMillis();
        try {
            List<ContentBlockParam> blocks = List.of(
                    ContentBlockParam.ofImage(ImageBlockParam.builder()
                            .source(Base64ImageSource.builder()
                                    .mediaType(mediaTypeOf(mime))
                                    .data(Base64.getEncoder().encodeToString(imageBytes))
                                    .build())
                            .build()),
                    ContentBlockParam.ofText(TextBlockParam.builder().text(INSTRUCTION).build()));
            StructuredMessageCreateParams.Builder<RawPlate> builder = MessageCreateParams.builder()
                    .model(model)
                    .maxTokens(500L)
                    .outputConfig(RawPlate.class)
                    .addUserMessageOfBlockParams(blocks);
            // 字を読み写すだけ。考える分のトークンが 500 の枠を食うと JSON が途中で切れる
            if (thinkingOffIsBetweenTools(model)) {
                builder.putAdditionalBodyProperty("thinking", JsonValue.from(Map.of("type", "between_tools")));
            } else {
                builder.thinking(ThinkingConfigDisabled.builder().build());
            }
            StructuredMessageCreateParams<RawPlate> params = builder.build();

            StructuredMessage<RawPlate> message = client().messages().create(params);
            if (message.stopReason().filter(StopReason.REFUSAL::equals).isPresent()) {
                log.warn("yard plate read refused by the model elapsedMs={}",
                        System.currentTimeMillis() - startedAt);
                return Optional.empty();
            }
            Optional<RawPlate> plate = message.content().stream()
                    .filter(block -> block.text().isPresent())
                    .map(block -> block.text().orElseThrow().text())
                    .filter(java.util.Objects::nonNull)
                    .findFirst();
            // model・missing は「カメラの画質かモデルか」を比べるため（大王 2026-12-04「先试软件 2 天」）。
            // missing は欠けた<b>欄の名前だけ</b>。読めた字は書かない
            // vehicle は「秤の上は何だったか」（フォークリフトを読み取り率から外して数えるため・大王 2026-12-18）
            log.info("yard plate read elapsedMs={} bytes={} inputTokens={} outputTokens={} parsed={} visibility={} vehicle={} model={} missing={}",
                    System.currentTimeMillis() - startedAt, imageBytes.length,
                    message.usage().inputTokens(), message.usage().outputTokens(),
                    plate.isPresent(), plate.map(RawPlate::plateVisibility).orElse(null),
                    plate.map(RawPlate::vehicleType).orElse(null),
                    model, plate.map(AnthropicYardPlateReader::missingCells).orElse("-"));
            return plate;
        } catch (RuntimeException e) {
            // 例外の本文は残さない —— 応答の断片（ナンバー）が混ざりうる
            log.error("yard plate read failed type={} elapsedMs={}",
                    e.getClass().getSimpleName(), System.currentTimeMillis() - startedAt);
            return Optional.empty();
        }
    }

    /**
     * 四要素のうち空の欄の名前（region,classNo,kana,serial の順・カンマ区切り）。全部あれば "none"。
     * 🔴 欄の名前だけを返す。値はログへ出さない
     */
    /**
     * 考えさせない指定の書き方はモデルで違う（2026-12-04）。Sonnet 5.5 は {@code disabled} を 400 で拒み、
     * {@code between_tools} を求める。逆に Sonnet 5.5 以外は {@code between_tools} を拒む。
     * SDK 2.34.0 に型が無いので本文へ直に書く。🔴 片方へ寄せると、YARD_READ_MODEL を替えた日に読み取りが全部 400 になる
     */
    static boolean thinkingOffIsBetweenTools(String model) {
        return model != null && model.startsWith("claude-sonnet-5-5");
    }

    static String missingCells(RawPlate p) {
        java.util.StringJoiner out = new java.util.StringJoiner(",");
        if (blank(p.region())) out.add("region");
        if (blank(p.classNo())) out.add("classNo");
        if (blank(p.kana())) out.add("kana");
        if (blank(p.serial())) out.add("serial");
        return out.length() == 0 ? "none" : out.toString();
    }

    private static boolean blank(String v) {
        return v == null || v.isBlank();
    }

    private AnthropicClient client() {
        AnthropicClient local = client;
        if (local == null) {
            synchronized (this) {
                local = client;
                if (local == null) {
                    AnthropicOkHttpClient.Builder b = AnthropicOkHttpClient.builder().apiKey(apiKey).timeout(timeout);
                    if (baseUrl != null) b.baseUrl(baseUrl);
                    local = b.build();
                    client = local;
                }
            }
        }
        return local;
    }

    private static Base64ImageSource.MediaType mediaTypeOf(String mime) {
        return "image/png".equals(mime)
                ? Base64ImageSource.MediaType.IMAGE_PNG
                : Base64ImageSource.MediaType.IMAGE_JPEG;
    }
}
