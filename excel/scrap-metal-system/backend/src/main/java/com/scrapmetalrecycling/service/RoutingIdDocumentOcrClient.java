package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;

/**
 * 設定表の値で読み取りエンジンを振り分ける（V92）。
 *
 * <p>{@link IdDocumentOcrService} が注入する {@link IdDocumentOcrClient} は<b>これ</b>
 * （{@code @Primary}）。あちらは 1 行も変えずに実装を増やせる —— 境界を V74 で切っておいた理由そのもの。</p>
 *
 * <p>具体型を直接受ける。{@code Map<String, IdDocumentOcrClient>} で集めると自分自身が入って循環する。
 * 3 つ目のエンジンを足すときはここの引数が 1 つ増える —— 魔法より明示を採る。</p>
 *
 * <p><b>設定は毎回読む</b>ので再起動なしで切り替わる。読み取りは非同期・1 枚 10 秒超の処理なので、
 * 単一行の SELECT 1 本が増えても誤差の範囲。</p>
 */
@Service
@Primary
@Slf4j
public class RoutingIdDocumentOcrClient implements IdDocumentOcrClient {

    private final AnthropicIdDocumentOcrClient anthropic;
    private final GoogleVisionIdDocumentOcrClient google;
    private final IdDocumentOcrProviderService provider;

    public RoutingIdDocumentOcrClient(AnthropicIdDocumentOcrClient anthropic,
                                      GoogleVisionIdDocumentOcrClient google,
                                      IdDocumentOcrProviderService provider) {
        this.anthropic = anthropic;
        this.google = google;
        this.provider = provider;
    }

    @Override
    public Optional<OcrFields> extract(byte[] imageBytes, String mime) {
        IdDocumentOcrClient picked = pick();
        log.info("id-document OCR engine={}", picked.providerId());
        return picked.extract(imageBytes, mime);
    }

    /**
     * 🔴 <b>天地 2 枚を、選ばれたエンジンの extractOriented へそのまま渡す</b>（2026-09-25）。
     *
     * <p>以前はこれを上書きしておらず、接口の既定実装（1 枚目だけを {@code extract} へ）に落ちていた。
     * 注入されるのはこの振り分けなので、{@code AnthropicIdDocumentOcrClient.extractOriented}
     * （2 枚用の指示・正立の向きを返す）は一度も走らず、2026-09-18 の裁定「天地の 2 通りを 1 回で送る」は
     * 本番で効いていなかった。倒立の証件は空欄ではなく筋の通った別人として読まれる。</p>
     *
     * <p>⚠️ 接口に既定メソッドを足したら、ここでも必ず転送すること
     * （{@code RoutingIdDocumentOcrOrientationTest#routerOverridesEveryDefaultMethod} が止める）。</p>
     */
    @Override
    public Optional<OcrFields> extractOriented(List<byte[]> candidates, String mime) {
        IdDocumentOcrClient picked = pick();
        log.info("id-document OCR engine={} candidates={}", picked.providerId(),
                candidates == null ? 0 : candidates.size());
        return picked.extractOriented(candidates, mime);
    }

    @Override
    public boolean isConfigured() {
        return pick().isConfigured();
    }

    @Override
    public String providerId() {
        return pick().providerId();
    }

    private IdDocumentOcrClient pick() {
        String id = provider.current();
        if (GoogleVisionIdDocumentOcrClient.ID.equals(id)) return google;
        if (!AnthropicIdDocumentOcrClient.ID.equals(id)) {
            // 表の CHECK が守っているので通常は来ない。来ても読み取りを止めず既定へ倒す
            log.warn("id-document OCR unknown provider id={}; using {}", id, AnthropicIdDocumentOcrClient.ID);
        }
        return anthropic;
    }
}
