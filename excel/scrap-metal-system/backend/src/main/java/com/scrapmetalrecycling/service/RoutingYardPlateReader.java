package com.scrapmetalrecycling.service;

import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;

import java.util.Optional;

/**
 * 会社設定で選ばれたモデルでナンバーを読む（V234）。
 *
 * <p>{@link YardPlateLookService}（看车牌・F8）と {@link YardVehicleReadService}（来場の自動読み取り）が
 * 注入する {@link YardPlateReader} は<b>これ</b>（{@code @Primary}）。あちらは 1 行も変えない ——
 * {@link RoutingIdDocumentOcrClient} と同じ形。</p>
 *
 * <p>モデルは<b>読むたびに</b>設定表から取るので、画面で切り替えた次の 1 枚から効く。
 * {@link #modelId()} も同じ値を返すので、{@code yard_vehicle_events.read_model} には実際に使ったモデルが残る。</p>
 */
@Service
@Primary
public class RoutingYardPlateReader implements YardPlateReader {

    private final AnthropicYardPlateReader anthropic;
    private final YardPlateReaderConfigService config;

    public RoutingYardPlateReader(AnthropicYardPlateReader anthropic, YardPlateReaderConfigService config) {
        this.anthropic = anthropic;
        this.config = config;
    }

    @Override
    public boolean isConfigured() {
        return anthropic.isConfigured();
    }

    @Override
    public String modelId() {
        return config.effectiveModel();
    }

    @Override
    public Optional<RawPlate> read(byte[] imageBytes, String mime) {
        return anthropic.read(imageBytes, mime, config.effectiveModel());
    }

    /** 呼び出し側が事象の頭で取ったモデルで読む（読むたびに設定表を引き直さない）。null なら今の設定 */
    @Override
    public Optional<RawPlate> read(byte[] imageBytes, String mime, String model) {
        return anthropic.read(imageBytes, mime, model == null || model.isBlank() ? config.effectiveModel() : model);
    }
}
