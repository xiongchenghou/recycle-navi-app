package com.scrapmetalrecycling.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.entity.PriceAlert;
import com.scrapmetalrecycling.entity.PriceAlertConfig;
import com.scrapmetalrecycling.mapper.PriceAlertConfigMapper;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import com.scrapmetalrecycling.service.CopperPriceScraperService;
import com.scrapmetalrecycling.service.MetalsApiService;
import com.scrapmetalrecycling.service.MarketPriceService;
import com.scrapmetalrecycling.service.MarketPriceWriteService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/market-prices")
@RequiredArgsConstructor
@RequireRole({"ADMIN", "OPERATOR"})
public class MarketPriceController {

    private final MarketPriceService marketPriceService;
    private final MarketPriceWriteService marketPriceWriteService;
    private final CopperPriceScraperService scraperService;
    private final MetalsApiService metalsApiService;
    private final PriceAlertMapper alertMapper;
    private final PriceAlertConfigMapper alertConfigMapper;

    @GetMapping("/latest")
    public ResponseEntity<List<MarketPriceDTO>> getLatestAll() {
        return ResponseEntity.ok(marketPriceService.getLatestAll());
    }

    @GetMapping("/latest/{metalType}")
    public ResponseEntity<MarketPriceDTO> getLatest(@PathVariable String metalType) {
        MarketPriceDTO dto = marketPriceService.getLatest(metalType);
        return dto != null ? ResponseEntity.ok(dto) : ResponseEntity.notFound().build();
    }

    @GetMapping("/history/{metalType}")
    public ResponseEntity<List<MarketPriceDTO>> getHistory(
            @PathVariable String metalType,
            @RequestParam(defaultValue = "30") int days) {
        return ResponseEntity.ok(marketPriceService.getHistory(metalType, days));
    }

    @PostMapping
    public ResponseEntity<MarketPriceDTO> save(@RequestBody MarketPriceDTO dto) {
        return ResponseEntity.ok(marketPriceWriteService.save(dto));
    }

    @PostMapping("/batch")
    public ResponseEntity<List<MarketPriceDTO>> saveBatch(@RequestBody List<MarketPriceDTO> dtos) {
        return ResponseEntity.ok(marketPriceWriteService.saveBatch(dtos));
    }

    // ===== Copper Price Scraper =====

    @PostMapping("/fetch-copper")
    public ResponseEntity<MarketPriceDTO> fetchCopper() {
        MarketPriceDTO result = scraperService.fetchAndSave();
        return result != null ? ResponseEntity.ok(result) : ResponseEntity.noContent().build();
    }

    // ===== metals-api（国際相場。オーナー契約の外部API） =====

    /** 手動取得。毎朝 07:30 JST の定時取得もあるが、いま見たいときに押す */
    @PostMapping("/fetch-metals")
    public ResponseEntity<?> fetchMetals() {
        if (!metalsApiService.isConfigured()) {
            // キー未設定は「エラー」でなく状態。設定手順つきで返す
            return ResponseEntity.status(503).body(java.util.Map.of(
                    "error", "METALS_API_KEY が未設定です",
                    "hint", "EC2 の環境変数に設定して再起動してください（キーはコードに書かない）"));
        }
        return ResponseEntity.ok(metalsApiService.fetchAndSave());
    }

    // ===== Price Alerts =====

    @GetMapping("/alerts/unread")
    public ResponseEntity<List<PriceAlert>> getUnreadAlerts() {
        return ResponseEntity.ok(alertMapper.findUnread());
    }

    @PostMapping("/alerts/mark-read")
    public ResponseEntity<Void> markAlertsRead() {
        alertMapper.markAllRead();
        return ResponseEntity.ok().build();
    }

    // ===== Alert Config =====

    @GetMapping("/alert-configs")
    public ResponseEntity<List<PriceAlertConfig>> getAlertConfigs() {
        return ResponseEntity.ok(alertConfigMapper.selectList(null));
    }

    @PutMapping("/alert-configs/{metalType}")
    public ResponseEntity<PriceAlertConfig> updateAlertConfig(
            @PathVariable String metalType,
            @RequestBody Map<String, Object> body) {
        LambdaQueryWrapper<PriceAlertConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(PriceAlertConfig::getMetalType, metalType);
        PriceAlertConfig config = alertConfigMapper.selectOne(qw);

        if (config == null) {
            config = PriceAlertConfig.builder()
                    .metalType(metalType)
                    .thresholdType((String) body.getOrDefault("thresholdType", "AMOUNT"))
                    .thresholdValue(new BigDecimal(body.get("thresholdValue").toString()))
                    .isEnabled((Boolean) body.getOrDefault("isEnabled", true))
                    .updatedAt(LocalDateTime.now())
                    .build();
            alertConfigMapper.insert(config);
        } else {
            if (body.containsKey("thresholdType")) config.setThresholdType((String) body.get("thresholdType"));
            if (body.containsKey("thresholdValue")) config.setThresholdValue(new BigDecimal(body.get("thresholdValue").toString()));
            if (body.containsKey("isEnabled")) config.setIsEnabled((Boolean) body.get("isEnabled"));
            config.setUpdatedAt(LocalDateTime.now());
            alertConfigMapper.updateById(config);
        }

        return ResponseEntity.ok(config);
    }
}
