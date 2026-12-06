package com.scrapmetalrecycling.service;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.models.messages.Base64ImageSource;
import com.anthropic.models.messages.ContentBlockParam;
import com.anthropic.models.messages.ImageBlockParam;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.StructuredMessage;
import com.anthropic.models.messages.StructuredMessageCreateParams;
import com.anthropic.models.messages.TextBlockParam;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Optional;

/**
 * Claude API で身分証を読む（V74）。
 *
 * <p><b>{@code com.anthropic.*} を import してよいのはこのクラスだけ。</b>
 * 境界は {@link IdDocumentOcrClient} で、業務側は SDK の型を一切知らない。</p>
 *
 * <h2>読み取りの約束（プロンプトで指示している）</h2>
 * <ul>
 *   <li>読めない項目は<b>必ず null</b>。推測で埋めない —— 免許証の番号を
 *       「たぶんこう」で埋めるのは、読めなかったより悪い</li>
 *   <li>和暦は西暦（ISO 8601）へ直す</li>
 *   <li>身分証に見えない画像は {@code isReadable=false}</li>
 * </ul>
 *
 * <h2>拒否（refusal）の扱い</h2>
 * <p>{@code stop_reason=refusal} は {@link Optional#empty()} にして、呼び出し側が
 * FAILED として記録する。サーバ側 refusal fallback（{@code fallbacks:"default"}）は
 * <b>anthropic-java 2.34.0 に対応するビルダーが無い</b>（javap で
 * {@code fallback} を含む型が 1 件も見つからない）ので v1 では使わない。</p>
 *
 * <p>ログに残すのは所要時間とトークン数だけ。<b>氏名・住所・番号は 1 文字も書かない。</b></p>
 */
@Service
@Slf4j
public class AnthropicIdDocumentOcrClient implements IdDocumentOcrClient {

    /** 設定表 {@code id_document_ocr_provider.provider} の値。既定のエンジン。 */
    public static final String ID = "anthropic";

    static final String INSTRUCTION = """
            この画像は日本の本人確認書類、または法人顧客から受け取った名刺です。
            記載されている内容を、見えているとおりに読み取ってください。

            守ること:
            - 読み取れない項目は必ず null にしてください。**推測して埋めないでください。**
            - name は書類に記載された氏名（姓と名の間の空白は記載どおり）。
            - address は書類に記載された住所（都道府県から記載どおり）。
            - birthDate と expiresOn は ISO 8601（YYYY-MM-DD）。
              和暦は西暦へ直してください（例: 昭和45年3月1日 → 1970-03-01、令和12年3月31日 → 2030-03-31）。
            - docNo は書類の番号（運転免許証なら12桁）。ハイフンや空白は取り除いてください。
            - ただしマイナンバーカード（個人番号カード）だけは例外です。個人番号は docNo に入れず必ず null にしてください（番号法で収集が禁じられています）。
              裏面に12桁が大きく印字されていても、読み取らないでください。
            - docType は「運転免許証」「在留カード」「マイナンバーカード」「パスポート」「名刺」「その他」のいずれか。
            - 名刺の場合だけ companyName、contactName、phone を読み取ってください。name は null にし、
              会社名と担当者名を混ぜないでください。肩書は notes にも入れません。
            - 本人確認書類や名刺に見えない画像（風景・書類以外・白紙など）のときは isReadable を false にして、
              他の項目はすべて null にしてください。
            - notes には読み取りが難しかった理由を短く書いてください（個人情報は書かないでください）。
            """;

    private final String apiKey;
    /**
     * 画面から選べるモデル。<b>並び順そのままで出す</b>（左が既定・速いほうが下）。
     *
     * <p>大王裁定 2026-09-18「費用を抑えるため、いつでも他のモデルへ切り替えられるように」。
     * 一覧をここに置いて DB の CHECK にしないのは、<b>モデルを 1 つ足すたびに移行を書く</b>
     * のを避けるため（V107 の注記）。足すときはこの {@code List} に 1 行足すだけでよい。</p>
     *
     * <p>⚠️ 速い・安いモデルほど身分証の読み取りは落ちる。実測（2026-09-18・本物の免許証）:
     * <b>倒置のまま読ませると Sonnet は氏名も住所も有効期限も作り出した</b>
     * （有効期限は 6 年ずれ、これは金属盗対策法第7の3 の銅の可否を決める値）。
     * 切り抜いて正立させれば Opus と Sonnet は一致したので、いま安いモデルが使えるのは
     * <b>正立させてから読ませているから</b>であって、モデルが賢くなったからではない。</p>
     */
    public static final List<String> KNOWN_MODELS = List.of(
            "claude-opus-5",
            "claude-sonnet-5",
            "claude-haiku-4-5-20251001");

    /** 設定ファイルの既定（{@code app.id-document.ocr.model}・env {@code ID_DOC_OCR_MODEL}）。 */
    private final String model;

    /**
     * 画面で選ばれたモデル（V107）。<b>遅延で引く</b> ——
     * {@link IdDocumentOcrProviderService} はこのクラスを構築子で受け取っているので、
     * ここから直に注入すると循環する。
     */
    private final org.springframework.beans.factory.ObjectProvider<IdDocumentOcrProviderService> settings;
    private final Duration timeout;
    private volatile AnthropicClient client;

    public AnthropicIdDocumentOcrClient(
            @Value("${app.id-document.ocr.api-key:}") String apiKey,
            @Value("${app.id-document.ocr.model:claude-opus-5}") String model,
            @Value("${app.id-document.ocr.timeout-seconds:60}") int timeoutSeconds,
            org.springframework.beans.factory.ObjectProvider<IdDocumentOcrProviderService> settings) {
        this.settings = settings;
        this.apiKey = apiKey;
        this.model = model;
        this.timeout = Duration.ofSeconds(timeoutSeconds);
    }

    @Override
    public boolean isConfigured() {
        return apiKey != null && !apiKey.isBlank();
    }

    @Override
    public String providerId() {
        return ID;
    }

    @Override
    public Optional<OcrFields> extract(byte[] imageBytes, String mime) {
        if (imageBytes == null || imageBytes.length == 0) return Optional.empty();
        return call(List.of(imageBytes), mime, INSTRUCTION);
    }

    /**
     * 天地の 2 通りを 1 回の要求で読ませる。選べるのはモデルだけなので、ここだけが上書きする。
     * 理由と実測は {@link IdDocumentOcrClient#extractOriented} の注記にある。
     */
    @Override
    public Optional<OcrFields> extractOriented(List<byte[]> candidates, String mime) {
        if (candidates == null || candidates.isEmpty()) return Optional.empty();
        List<byte[]> usable = candidates.stream()
                .filter(b -> b != null && b.length > 0)
                .toList();
        if (usable.isEmpty()) return Optional.empty();
        if (usable.size() == 1) return call(usable, mime, INSTRUCTION);
        return call(usable, mime, INSTRUCTION + "\n" + TWO_UP_INSTRUCTION);
    }

    private Optional<OcrFields> call(List<byte[]> images, String mime, String instruction) {
        if (!isConfigured()) return Optional.empty();
        long startedAt = System.currentTimeMillis();
        try {
            List<ContentBlockParam> blocks = new java.util.ArrayList<>();
            for (byte[] image : images) {
                blocks.add(ContentBlockParam.ofImage(ImageBlockParam.builder()
                        .source(Base64ImageSource.builder()
                                .mediaType(mediaTypeOf(mime))
                                .data(Base64.getEncoder().encodeToString(image))
                                .build())
                        .build()));
            }
            blocks.add(ContentBlockParam.ofText(TextBlockParam.builder()
                    .text(instruction)
                    .build()));
            StructuredMessageCreateParams<OcrFields> params = MessageCreateParams.builder()
                    .model(activeModel())
                    .maxTokens(2000L)
                    .outputConfig(OcrFields.class)
                    .addUserMessageOfBlockParams(blocks)
                    .build();

            StructuredMessage<OcrFields> message = client().messages().create(params);
            if (message.stopReason().filter(StopReason.REFUSAL::equals).isPresent()) {
                // 拒否は「読めなかった」と同じ扱い。理由の本文はログにも残さない
                log.warn("id-document OCR refused by the model elapsedMs={}",
                        System.currentTimeMillis() - startedAt);
                return Optional.empty();
            }
            Optional<OcrFields> fields = message.content().stream()
                    .filter(block -> block.text().isPresent())
                    .map(block -> block.text().orElseThrow().text())
                    .filter(java.util.Objects::nonNull)
                    .findFirst();

            log.info("id-document OCR call elapsedMs={} images={} inputTokens={} outputTokens={} parsed={} rotCw={}",
                    System.currentTimeMillis() - startedAt, images.size(),
                    message.usage().inputTokens(), message.usage().outputTokens(),
                    fields.isPresent(), fields.map(OcrFields::uprightRotationCw).orElse(null));
            return fields;
        } catch (RuntimeException e) {
            // 例外の本文は残さない —— 応答の断片が混ざりうる
            log.error("id-document OCR call failed type={} elapsedMs={}",
                    e.getClass().getSimpleName(), System.currentTimeMillis() - startedAt);
            return Optional.empty();
        }
    }

    /**
     * 2 枚送るときだけ足す文。{@link #INSTRUCTION} の後ろに継ぐ。
     *
     * <p>⚠️ 「正立している方を読め」だけでは足りない —— <b>どちらを読んだのかが返らないと、
     * 控えとして残す 1 枚を選べない</b>。台帳に載るのはこの写しなので、読んだ絵と
     * 残す絵が食い違ってはいけない。</p>
     */
    static final String TWO_UP_INSTRUCTION = """
            画像を2枚渡します。同じ券面を撮ったもので、2枚目は1枚目を180度回したものです。
            どちらか一方だけが正立しています。

            - 正立している方だけを見て項目を読み取ってください。倒立している方は読まないでください。
            - uprightRotationCw に、1枚目を時計回りに何度回せば正立するかを入れてください。
              1枚目が既に正立していれば 0、2枚目が正立していれば 180 です。
            - どちらが正立しているか判断できないときは uprightRotationCw を null にし、
              isReadable を false にしてください。<b>推測で選ばないでください</b> ——
              倒立した券面から読み取ると、実在しない氏名と住所が出てきます。
            """;

    /**
     * いま使うモデル。<b>毎回読む</b>（再起動なしで切り替わる約束は V92 のエンジンと同じ）。
     *
     * <p>画面で選ばれていなければ設定ファイルの既定。設定が読めない便でも
     * <b>読み取りごと止めない</b> —— OCR は保存を止めない側の機能。</p>
     */
    String activeModel() {
        try {
            IdDocumentOcrProviderService s = settings == null ? null : settings.getIfAvailable();
            String chosen = s == null ? null : s.currentModel();
            if (chosen != null && KNOWN_MODELS.contains(chosen)) return chosen;
            if (chosen != null) {
                log.warn("id-document OCR model {} is not in the known list; falling back to the configured default",
                        chosen);
            }
        } catch (RuntimeException e) {
            log.warn("id-document OCR model could not be read type={}; using the configured default",
                    e.getClass().getSimpleName());
        }
        return model;
    }

    /** 初回呼び出しまで作らない（キーが無い環境で無駄に接続を持たない） */
    private AnthropicClient client() {
        AnthropicClient local = client;
        if (local == null) {
            synchronized (this) {
                local = client;
                if (local == null) {
                    local = AnthropicOkHttpClient.builder()
                            .apiKey(apiKey)
                            .timeout(timeout)
                            .build();
                    client = local;
                }
            }
        }
        return local;
    }

    private static Base64ImageSource.MediaType mediaTypeOf(String mime) {
        // 移行の CHECK が jpeg / png しか通さないので、既定は JPEG でよい
        return "image/png".equals(mime)
                ? Base64ImageSource.MediaType.IMAGE_PNG
                : Base64ImageSource.MediaType.IMAGE_JPEG;
    }
}
