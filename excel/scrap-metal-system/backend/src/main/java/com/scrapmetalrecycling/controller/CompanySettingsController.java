package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CompanyNavigationDefaultsDTO;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderDTO;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderUpdateRequest;
import com.scrapmetalrecycling.dto.ScannerAgentConfigurationDTO;
import com.scrapmetalrecycling.dto.ScannerAgentConfigurationUpdateRequest;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigDTO;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigUpdateRequest;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.service.CompanySettingsService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.IdDocumentOcrProviderService;
import com.scrapmetalrecycling.service.ScannerAgentConfigurationService;
import com.scrapmetalrecycling.service.YardPlateReaderConfigService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/company-settings")
@RequiredArgsConstructor
public class CompanySettingsController {

    private final CompanySettingsService service;
    private final ScannerAgentConfigurationService scannerConfiguration;
    private final IdDocumentOcrProviderService ocrProvider;
    private final CurrentActorService actors;
    private final YardPlateReaderConfigService plateReader;

    @GetMapping
    public ResponseEntity<CompanySettings> get() {
        return ResponseEntity.ok(service.get());
    }

    @RequireRole("ADMIN")
    @PutMapping
    public ResponseEntity<CompanySettings> save(@RequestBody CompanySettings settings) {
        return ResponseEntity.ok(service.save(settings));
    }

    /** 認証済み全員が読む。ロールによる可視項目の絞り込みは既存の navConfig が担う。 */
    @GetMapping("/navigation-defaults")
    public ResponseEntity<CompanyNavigationDefaultsDTO> getNavigationDefaults() {
        return ResponseEntity.ok(service.getNavigationDefaults());
    }

    /** 全社既定の変更は会社設定と同じく ADMIN のみ。 */
    @RequireRole("ADMIN")
    @PutMapping("/navigation-defaults")
    public ResponseEntity<CompanyNavigationDefaultsDTO> saveNavigationDefaults(
            @RequestBody CompanyNavigationDefaultsDTO request) {
        return ResponseEntity.ok(service.saveNavigationDefaults(request));
    }

    /** 会社設定画面のスキャナー欄。接続鍵やLANアドレスは返さない。 */
    @RequireRole("ADMIN")
    @GetMapping("/scanner-configuration")
    public ResponseEntity<ScannerAgentConfigurationDTO> getScannerConfiguration() {
        return ResponseEntity.ok(scannerConfiguration.get());
    }

    /** 保存後、代理は次のpollで受け取り、空いている時だけ機器を再構築する。 */
    @RequireRole("ADMIN")
    @PutMapping("/scanner-configuration")
    public ResponseEntity<ScannerAgentConfigurationDTO> saveScannerConfiguration(
            @RequestBody ScannerAgentConfigurationUpdateRequest request) {
        return ResponseEntity.ok(scannerConfiguration.save(request));
    }

    /** 会社設定画面の「身分証の読み取りエンジン」欄（V92）。鍵そのものは返さない —— 有無だけ。 */
    @RequireRole("ADMIN")
    @GetMapping("/id-document-ocr-provider")
    public ResponseEntity<IdDocumentOcrProviderDTO> getIdDocumentOcrProvider() {
        return ResponseEntity.ok(ocrProvider.get());
    }

    /** 切り替えは次の写しから効く。再起動は要らない（{@code RoutingIdDocumentOcrClient} が毎回読む）。 */
    @RequireRole("ADMIN")
    @PutMapping("/id-document-ocr-provider")
    public ResponseEntity<IdDocumentOcrProviderDTO> saveIdDocumentOcrProvider(
            @RequestBody IdDocumentOcrProviderUpdateRequest request,
            HttpServletRequest http) {
        return ResponseEntity.ok(ocrProvider.save(request, actors.requireAdmin(http)));
    }

    /** 会社設定画面の「来場カメラのナンバー読み取り」欄（V234）。「看车牌」・F8 で使うモデル。鍵は返さない —— 有無だけ。 */
    @RequireRole("ADMIN")
    @GetMapping("/yard-plate-reader")
    public ResponseEntity<YardPlateReaderConfigDTO> getYardPlateReader() {
        return ResponseEntity.ok(plateReader.get());
    }

    /** 切り替えは次の読み取りから効く。再起動は要らない（{@code RoutingYardPlateReader} が毎回読む）。 */
    @RequireRole("ADMIN")
    @PutMapping("/yard-plate-reader")
    public ResponseEntity<YardPlateReaderConfigDTO> saveYardPlateReader(
            @RequestBody YardPlateReaderConfigUpdateRequest request,
            HttpServletRequest http) {
        return ResponseEntity.ok(plateReader.save(request, actors.requireAdmin(http)));
    }
}
