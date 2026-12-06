package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ProductMergeService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 商品の統合（並入）と元に戻す（大王 2026-11-16）。削除と同じく ADMIN だけ（裁定 113 の「削除は管理者」と揃える）。
 * 操作者名は JWT から引き直す（V44・query/body の operator は採らない）。
 */
@RestController
@RequestMapping("/products")
@RequiredArgsConstructor
public class ProductMergeController {

    private final ProductMergeService productMergeService;
    private final CurrentActorService currentActorService;

    /** 統合する前の確認材料（動く伝票・統合できない理由）。何も書かない */
    @RequireRole("ADMIN")
    @GetMapping("/{id}/merge-preview")
    public ResponseEntity<ProductMergeService.Preview> preview(@PathVariable Long id, @RequestParam Long targetId) {
        return ResponseEntity.ok(productMergeService.preview(id, targetId));
    }

    @RequireRole("ADMIN")
    @PostMapping("/{id}/merge-into")
    public ResponseEntity<ProductMergeService.MergeResult> merge(@PathVariable Long id,
                                                                 @RequestBody Map<String, Object> body,
                                                                 HttpServletRequest request) {
        Object target = body == null ? null : body.get("targetId");
        if (!(target instanceof Number n)) throw new IllegalArgumentException("統合先（targetId）を指定してください");
        return ResponseEntity.ok(productMergeService.merge(id, n.longValue(), currentActorService.auditNameFor(request)));
    }

    /** 変更記録の「元に戻す」釦が history_id で引く */
    @RequireRole("ADMIN")
    @GetMapping("/merges")
    public ResponseEntity<List<ProductMergeService.MergeRecord>> recent(@RequestParam(defaultValue = "90") int days) {
        return ResponseEntity.ok(productMergeService.recent(days));
    }

    @RequireRole("ADMIN")
    @PostMapping("/merges/{mergeId}/restore")
    public ResponseEntity<ProductMergeService.RestoreResult> restore(@PathVariable Long mergeId, HttpServletRequest request) {
        return ResponseEntity.ok(productMergeService.restore(mergeId, currentActorService.auditNameFor(request)));
    }
}
