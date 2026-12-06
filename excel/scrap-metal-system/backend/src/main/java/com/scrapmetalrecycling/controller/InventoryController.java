package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.InventoryDTO;
import com.scrapmetalrecycling.entity.InventorySnapshot;
import com.scrapmetalrecycling.entity.InventoryTransaction;
import com.scrapmetalrecycling.entity.OutboundShipment;
import com.scrapmetalrecycling.service.InventoryService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/inventory")
@RequiredArgsConstructor
@RequireRole("ADMIN")  // F6 モスボール: 在庫側は現状システム外運用（本番実績 0 件）。データと API は温存し ADMIN のみ
public class InventoryController {

    private final InventoryService inventoryService;

    // ========== 在庫レベル ==========

    @GetMapping("/stock-levels")
    public ResponseEntity<List<InventoryDTO.StockLevelResponse>> getStockLevels(
            @RequestParam(required = false) String category) {
        return ResponseEntity.ok(inventoryService.getStockLevels(category));
    }

    @GetMapping("/kpi")
    public ResponseEntity<Map<String, Object>> getKpi() {
        return ResponseEntity.ok(inventoryService.getKpiData());
    }

    // ========== 入出庫履歴 ==========

    @GetMapping("/movement")
    public ResponseEntity<List<InventoryTransaction>> getMovement(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String type) {
        return ResponseEntity.ok(inventoryService.getMovement(from, to, type));
    }

    @GetMapping("/transactions")
    public ResponseEntity<InventoryDTO.PagedResult<InventoryTransaction>> getTransactions(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String type,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "50") int size) {
        return ResponseEntity.ok(inventoryService.getTransactions(from, to, type, page, size));
    }

    // ========== 出荷管理 ==========

    @PostMapping("/outbound")
    public ResponseEntity<OutboundShipment> createOutbound(@RequestBody InventoryDTO.OutboundShipmentRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(inventoryService.createOutboundShipment(request));
    }

    @GetMapping("/outbound")
    public ResponseEntity<List<OutboundShipment>> getOutboundShipments(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(inventoryService.getOutboundShipments(from, to));
    }

    @DeleteMapping("/outbound/{id}")
    public ResponseEntity<Void> deleteOutbound(@PathVariable Long id) {
        inventoryService.deleteOutboundShipment(id);
        return ResponseEntity.noContent().build();
    }

    // ========== VBA出荷同期（JWT不要） ==========

    /**
     * VBA用: Sheet10(売鉄記録)から出荷データを同期
     */
    @AgentChannelOnly("vbaChannel")
    @PostMapping("/outbound/vba-sync")
    public ResponseEntity<OutboundShipment> createOutboundFromVba(
            @RequestBody InventoryDTO.OutboundShipmentRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(inventoryService.createOutboundShipmentFromVba(request));
    }

    /**
     * VBA用: 出荷一覧を取得（Pull用）
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/outbound/vba-pull")
    public ResponseEntity<List<OutboundShipment>> pullOutboundForVba(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        LocalDate f = from != null ? from : LocalDate.now().minusDays(30);
        LocalDate t = to != null ? to : LocalDate.now();
        return ResponseEntity.ok(inventoryService.getOutboundShipments(f, t));
    }

    // ========== 棚卸 ==========

    @PostMapping("/stocktaking")
    public ResponseEntity<InventorySnapshot> createStocktaking(@RequestBody InventoryDTO.StocktakingRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(inventoryService.createStocktaking(
                        LocalDate.parse(request.getPeriodStart()),
                        LocalDate.parse(request.getPeriodEnd()),
                        request.getOperatorName()));
    }

    @PostMapping("/stocktaking/{id}/confirm")
    public ResponseEntity<InventorySnapshot> confirmStocktaking(
            @PathVariable Long id,
            @RequestBody InventoryDTO.StocktakingConfirmRequest request) {
        return ResponseEntity.ok(inventoryService.confirmStocktaking(id, request.getItems()));
    }

    @GetMapping("/stocktaking")
    public ResponseEntity<List<InventorySnapshot>> getStocktakingHistory() {
        return ResponseEntity.ok(inventoryService.getStocktakingHistory());
    }
}
