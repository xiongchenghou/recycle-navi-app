package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceCenterService;
import com.scrapmetalrecycling.service.ProductPriceRelationService;
import com.scrapmetalrecycling.service.ProductWebsiteImageService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.List;

@RestController
@RequestMapping("/price-center")
public class PriceCenterController {
    private final CurrentActorService actors;
    private final PriceCenterService service;
    private final ProductPriceRelationService relations;
    private final ProductWebsiteImageService images;

    public PriceCenterController(CurrentActorService actors, PriceCenterService service,
                                 ProductPriceRelationService relations,
                                 ProductWebsiteImageService images) {
        this.actors = actors;
        this.service = service;
        this.relations = relations;
        this.images = images;
    }

    /** 批4: 商品の官网向け実物写真（slot=1 単枚）。読み書きともログイン必須のみ。 */
    @GetMapping("/products/{productId}/image")
    public ProductWebsiteImageService.StoredImage productImage(
            @PathVariable long productId, HttpServletRequest request) {
        return images.get(productId, requireActor(request));
    }

    public record ProductImageRequest(String mime, String imageBase64) { }

    @org.springframework.web.bind.annotation.PutMapping("/products/{productId}/image")
    public ProductWebsiteImageService.SaveResult saveProductImage(
            @PathVariable long productId,
            @RequestBody(required = false) ProductImageRequest body,
            HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        return images.save(productId,
                body == null ? null : body.mime(),
                body == null ? null : body.imageBase64(), actor);
    }

    @DeleteMapping("/products/{productId}/image")
    public ResponseEntity<Void> deleteProductImage(
            @PathVariable long productId, HttpServletRequest request) {
        images.delete(productId, requireActor(request));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/items")
    public PriceCenterService.CenterView items(HttpServletRequest request) {
        requireActor(request);
        return service.items();
    }

    /** 商品级价格中心的新日常读取接口；旧 /items 保留作迁移核对。 */
    @GetMapping("/products")
    public PriceCenterService.ProductCenterView products(HttpServletRequest request) {
        requireActor(request);
        return service.productItems();
    }

    @GetMapping("/product-price-relations")
    public List<ProductPriceRelationService.RelationView> productPriceRelations(HttpServletRequest request) {
        return relations.list(requireActor(request));
    }

    @PostMapping("/product-price-relations")
    public ProductPriceRelationService.RelationView saveProductPriceRelation(
            @RequestBody(required = false) ProductPriceRelationService.RelationRequest body,
            HttpServletRequest request) {
        return relations.upsert(body, requireActor(request));
    }

    @DeleteMapping("/product-price-relations/{dependentProductId}")
    public ResponseEntity<Void> deleteProductPriceRelation(@PathVariable long dependentProductId,
                                                            HttpServletRequest request) {
        relations.delete(dependentProductId, requireActor(request));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/products/{productId}/history")
    public List<PriceCenterService.ProductHistoryEntry> productHistory(@PathVariable long productId,
                                                                        HttpServletRequest request) {
        return service.productHistory(productId, requireActor(request));
    }

    @GetMapping("/history")
    public List<PriceCenterService.GlobalHistoryEntry> history(
            @RequestParam(required = false) String source,
            @RequestParam(required = false) String actorName,
            @RequestParam(required = false) Integer limit,
            HttpServletRequest request) {
        return service.globalHistory(source, actorName, limit, requireActor(request));
    }

    @GetMapping(value = "/products/import/template.xlsx", produces = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    public ResponseEntity<byte[]> productImportTemplate(HttpServletRequest request) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=website-price-center-template.xlsx")
                .body(service.productImportTemplate(requireActor(request)));
    }

    @PatchMapping("/items/{productId}")
    public PriceCenterService.PatchResult patch(@PathVariable long productId,
                                                @RequestBody(required = false) PriceCenterService.PatchRequest body,
                                                HttpServletRequest request) {
        return service.save(productId, body, requireActor(request));
    }

    @PatchMapping("/products/{productId}")
    public PriceCenterService.ProductPatchResult patchProduct(@PathVariable long productId,
                                                              @RequestBody(required = false)
                                                              PriceCenterService.ProductPatchRequest body,
                                                              HttpServletRequest request) {
        return service.saveProduct(productId, body, requireActor(request));
    }

    @PatchMapping("/products")
    public PriceCenterService.ProductBatchPatchResult patchProducts(
            @RequestBody(required = false) PriceCenterService.ProductBatchPatchRequest body,
            HttpServletRequest request) {
        return service.saveProducts(body, requireActor(request));
    }

    @PostMapping("/products/import/preview")
    public PriceCenterService.ProductImportPreview previewProductImport(
            @RequestBody(required = false) PriceCenterService.ProductImportRequest body,
            HttpServletRequest request) {
        return service.previewProductImport(body, requireActor(request));
    }

    @PostMapping(value = "/products/import/xlsx/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public PriceCenterService.ProductImportPreview previewProductImportXlsx(
            @org.springframework.web.bind.annotation.RequestParam("file") MultipartFile file,
            HttpServletRequest request) {
        try {
            return service.previewProductImportXlsx(file == null ? null : file.getBytes(), requireActor(request));
        } catch (IOException e) {
            throw new PriceCenterService.PriceCenterException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    PriceCenterService.ErrorCode.PRODUCT_IMPORT_FILE_INVALID, "Excel ファイルを読み込めませんでした");
        }
    }

    @PostMapping(value = "/products/import/xlsx", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public PriceCenterService.ProductImportSaveResult saveProductImportXlsx(
            @org.springframework.web.bind.annotation.RequestParam("file") MultipartFile file,
            HttpServletRequest request) {
        try {
            return service.saveProductImportXlsx(file == null ? null : file.getBytes(), requireActor(request));
        } catch (IOException e) {
            throw new PriceCenterService.PriceCenterException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    PriceCenterService.ErrorCode.PRODUCT_IMPORT_FILE_INVALID, "Excel ファイルを読み込めませんでした");
        }
    }

    @PostMapping("/products/import")
    public PriceCenterService.ProductImportSaveResult saveProductImport(
            @RequestBody(required = false) PriceCenterService.ProductImportRequest body,
            HttpServletRequest request) {
        return service.saveProductImport(body, requireActor(request));
    }

    @PostMapping("/sync")
    public PriceCenterService.SyncRequestResult sync(HttpServletRequest request) {
        return service.requestFullSync(requireActor(request), PriceCenterService.SyncTrigger.MANUAL);
    }

    private CurrentActor requireActor(HttpServletRequest request) {
        return PriceCenterService.requireActor(actors.resolve(request).orElse(null));
    }
}
