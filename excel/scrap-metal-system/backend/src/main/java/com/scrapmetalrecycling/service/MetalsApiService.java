package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.util.MetalsApiConverter;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * metals-api.com（オーナー契約済み）から国際相場を取り込み、market_prices に保存する。
 *
 * <p>単位換算は {@link MetalsApiConverter} に閉じている（そちらの Javadoc に較正記録）。
 * <b>base=USD 固定</b>。JPY base は金属ごとに値の向きが逆で使えない。</p>
 *
 * <p>キーは環境変数 <code>METALS_API_KEY</code>。未設定ならこの機能は静かに眠る
 * （スケジュールも手動取得も「未設定」と言って何もしない）。キーをコードや
 * 設定ファイルに書かないこと。</p>
 *
 * <p>保存先の使い分け（既存の COPPER 運用と同じ流儀）:
 * <ul>
 *   <li>lme_price_usd = USD/トロイオンスでなく <b>USD/kg</b>（画面の他の値と揃える）</li>
 *   <li>domestic_price = ¥/kg（JX建値と同じ列。source で出どころを区別）</li>
 *   <li>source = "metals-api(LME)" — JX金属のスクレイパと混ざらない</li>
 * </ul>
 * 変動アラートは既存の CopperPriceScraperService.checkPriceChangeAlert に委ねる
 * （しきい値設定・通知・V24 の品目名記録もそちらの経路が持っている）。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class MetalsApiService {

    /** metals-api シンボル → 自社 metal_type。市場で流動性のある4種に絞る */
    /**
     * この経路で保存する行の出どころ。<b>変動アラートの比較キーでもある</b>ので、
     * 保存時とアラート判定時で必ず同じ文字列を使う（ずれると系列が分断され、
     * 毎回「前回値なし」になって警報が出なくなる）。
     */
    static final String METALS_API_SOURCE = "metals-api(LME)";

    private static final Map<String, String> SYMBOLS = new LinkedHashMap<>();
    static {
        SYMBOLS.put("XCU", "COPPER");
        SYMBOLS.put("ALU", "ALUMINUM");
        SYMBOLS.put("NI", "NICKEL");
        SYMBOLS.put("ZNC", "ZINC");
    }

    private final MarketPriceService marketPriceService;
    private final CopperPriceScraperService copperPriceScraperService;
    private final ObjectMapper objectMapper;

    @Value("${metals.api.key:}")
    private String apiKey;

    @Value("${metals.api.base-url:https://metals-api.com/api}")
    private String baseUrl;

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    public boolean isConfigured() {
        return apiKey != null && !apiKey.isBlank();
    }

    /**
     * 毎営業朝 07:30 JST に取り込む（現場が動き出す前・JX スクレイパより先）。
     * 失敗しても業務は止めない — ログに残して次の朝に任せる。
     */
    @Scheduled(cron = "0 30 7 * * MON-SAT", zone = "Asia/Tokyo")
    public void scheduledFetch() {
        if (!isConfigured()) return;
        try {
            fetchAndSave();
        } catch (Exception e) {
            log.warn("metals-api 定時取得に失敗（業務影響なし・次回に任せる）: {}", e.getMessage());
        }
    }

    /**
     * 取得して market_prices へ保存。戻り値は保存した行。
     *
     * @throws IllegalStateException キー未設定 / API エラー / 妥当性チェック不合格
     */
    public List<MarketPriceDTO> fetchAndSave() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("metals-api の取得")) throw new IllegalStateException("デモ環境では metals-api を呼びません");
        if (!isConfigured()) {
            throw new IllegalStateException(
                    "METALS_API_KEY が未設定です。EC2 の環境変数に設定してください（コードに書かない）");
        }

        String symbols = String.join(",", SYMBOLS.keySet()) + ",JPY";
        JsonNode root = get("/latest?access_key=" + apiKey + "&base=USD&symbols=" + symbols);

        if (!root.path("success").asBoolean(false)) {
            throw new IllegalStateException("metals-api がエラー応答: " + root.path("error").toString());
        }
        JsonNode rates = root.path("rates");
        BigDecimal jpyPerUsd = rates.path("JPY").decimalValue();
        if (jpyPerUsd.signum() <= 0) {
            throw new IllegalStateException("metals-api の応答に JPY レートがありません");
        }
        LocalDate priceDate = LocalDate.parse(root.path("date").asText(LocalDate.now().toString()));

        List<MarketPriceDTO> saved = new ArrayList<>();
        List<String> rejected = new ArrayList<>();
        for (Map.Entry<String, String> e : SYMBOLS.entrySet()) {
            JsonNode rate = rates.path(e.getKey());
            if (rate.isMissingNode() || rate.decimalValue().signum() <= 0) {
                rejected.add(e.getKey() + "(応答なし)");
                continue;
            }
            BigDecimal jpyKg = MetalsApiConverter.jpyPerKg(rate.decimalValue(), jpyPerUsd);
            // 単位の取り違えは数百倍ずれる。あり得ない値は保存せず止める —
            // 誤った建値を1日画面に出すより、出ない方が安い
            if (!MetalsApiConverter.plausibleJpyPerKg(e.getValue(), jpyKg)) {
                rejected.add(String.format("%s(¥%s/kg は範囲外)", e.getValue(), jpyKg));
                continue;
            }
            BigDecimal usdKg = MetalsApiConverter.usdPerTroyOunce(rate.decimalValue())
                    .divide(MetalsApiConverter.KG_PER_TROY_OUNCE, 2, java.math.RoundingMode.HALF_UP);

            // 変動アラート（しきい値・通知は既存経路。保存の前に前回値と比較させる）
            try {
                // 比較相手は同じ metals-api の前回値だけ。自社建値と突き合わせると
                // 値動きではなく口径の差が警報になる（保存時の source と必ず同じ文字列）
                copperPriceScraperService.checkPriceChangeAlert(e.getValue(), METALS_API_SOURCE, jpyKg);
            } catch (Exception ex) {
                log.warn("相場変動アラート確認に失敗（保存は続行）: {} {}", e.getValue(), ex.getMessage());
            }

            saved.add(marketPriceService.save(MarketPriceDTO.builder()
                    .priceDate(priceDate)
                    .metalType(e.getValue())
                    .lmePriceUsd(usdKg)
                    .exchangeRate(jpyPerUsd)
                    .domesticPrice(jpyKg)
                    .source(METALS_API_SOURCE)
                    .operatorName("システム自動取得")
                    .notes(String.format("USD %s/kg × %s JPY/USD", usdKg, jpyPerUsd))
                    .build()));
            log.info("metals-api 取込: {} ¥{}/kg (USD {}/kg, {} JPY/USD)",
                    e.getValue(), jpyKg, usdKg, jpyPerUsd);
        }

        if (saved.isEmpty()) {
            throw new IllegalStateException("metals-api: 1件も妥当な価格が取れませんでした: " + rejected);
        }
        if (!rejected.isEmpty()) {
            log.warn("metals-api: 一部の金属を棄却: {}", rejected);
        }
        return saved;
    }

    private JsonNode get(String pathAndQuery) {
        try {
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + pathAndQuery))
                    .timeout(Duration.ofSeconds(20))
                    .GET()
                    .build();
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() != 200) {
                throw new IllegalStateException("metals-api HTTP " + res.statusCode());
            }
            return objectMapper.readTree(res.body());
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("metals-api への接続に失敗: " + e.getMessage(), e);
        }
    }
}
