package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceCenterService;
import com.scrapmetalrecycling.service.ProductPriceRelationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockMultipartFile;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("PriceCenterController: 登录即可、真实 actor、三个固定接口")
class PriceCenterControllerTest {
    private CurrentActorService actors;
    private PriceCenterService service;
    private ProductPriceRelationService relations;
    private PriceCenterController controller;
    private MockHttpServletRequest request;
    private CurrentActor operator;

    @BeforeEach
    void setUp() {
        actors = Mockito.mock(CurrentActorService.class);
        service = Mockito.mock(PriceCenterService.class);
        relations = Mockito.mock(ProductPriceRelationService.class);
        controller = new PriceCenterController(actors, service, relations,
                Mockito.mock(com.scrapmetalrecycling.service.ProductWebsiteImageService.class));
        request = new MockHttpServletRequest();
        request.setAttribute("operatorId", 7L);
        operator = new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of());
        when(actors.resolve(request)).thenReturn(Optional.of(operator));
    }

    @Test
    @DisplayName("普通 OPERATOR 可以读取固定 18 项，不调用 ADMIN/capability 门")
    void ordinaryOperatorCanRead() {
        PriceCenterService.CenterView expected = new PriceCenterService.CenterView(
                PriceCenterService.SyncStatus.RETRYING, null, null, false, null,
                com.scrapmetalrecycling.service.PriceCenterMappingService.MappingReason.MAPPING_VERSION_MISSING,
                List.of());
        when(service.items()).thenReturn(expected);

        assertThat(controller.items(request)).isSameAs(expected);
        verify(actors).resolve(request);
        verify(service).items();
    }

    @Test
    @DisplayName("PATCH 只采用 CurrentActorService 从 DB 重取的真实身份")
    void patchUsesResolvedDatabaseActor() {
        PriceCenterService.PatchRequest body = new PriceCenterService.PatchRequest(
                new BigDecimal("43"), true);
        controller.patch(9L, body, request);

        verify(service).save(9L, body, operator);
    }

    @Test
    @DisplayName("POST 手动全量同步同样允许普通 OPERATOR，且走统一完整快照入口")
    void ordinaryOperatorCanTriggerFullSync() {
        controller.sync(request);
        verify(service).requestFullSync(operator, PriceCenterService.SyncTrigger.MANUAL);
    }

    @Test
    @DisplayName("关联规则同样允许普通 OPERATOR，身份从服务端会话解析")
    void ordinaryOperatorCanManageRelations() {
        ProductPriceRelationService.RelationRequest body =
                new ProductPriceRelationService.RelationRequest(9L, 8L, new BigDecimal("20"));

        controller.productPriceRelations(request);
        controller.saveProductPriceRelation(body, request);
        controller.deleteProductPriceRelation(9L, request);

        verify(relations).list(operator);
        verify(relations).upsert(body, operator);
        verify(relations).delete(9L, operator);
    }

    @Test
    @DisplayName("批量保存只走一个事务入口，并使用当前登录员工")
    void batchPatchUsesResolvedDatabaseActor() {
        PriceCenterService.ProductPatchRequest item = new PriceCenterService.ProductPatchRequest(
                new BigDecimal("43"), true, null, null, 10);
        PriceCenterService.ProductBatchPatchRequest body =
                new PriceCenterService.ProductBatchPatchRequest(List.of(
                        new PriceCenterService.ProductPatchCommand(9L, 4L, item)));

        controller.patchProducts(body, request);

        verify(service).saveProducts(body, operator);
    }

    @Test
    @DisplayName("完整导入的预检同样使用当前登录员工，不能让客户端伪造操作者")
    void importPreviewUsesResolvedDatabaseActor() {
        PriceCenterService.ProductImportRequest body = new PriceCenterService.ProductImportRequest(List.of());

        controller.previewProductImport(body, request);

        verify(service).previewProductImport(body, operator);
    }

    @Test
    @DisplayName("完整导入的最终确认也只使用当前登录员工")
    void importConfirmationUsesResolvedDatabaseActor() {
        PriceCenterService.ProductImportRequest body = new PriceCenterService.ProductImportRequest(List.of());

        controller.saveProductImport(body, request);

        verify(service).saveProductImport(body, operator);
    }

    @Test
    @DisplayName("Excel 模板下载同样要求已登录员工，并把文件作为附件返回")
    void workbookTemplateUsesResolvedDatabaseActor() {
        byte[] workbook = {1, 2, 3};
        when(service.productImportTemplate(operator)).thenReturn(workbook);

        var response = controller.productImportTemplate(request);

        assertThat(response.getBody()).isEqualTo(workbook);
        assertThat(response.getHeaders().getFirst("Content-Disposition")).contains("attachment");
        verify(service).productImportTemplate(operator);
    }

    @Test
    @DisplayName("Excel 的预检与最终保存只将原文件和 DB 解析出的真实员工交给服务端")
    void workbookPreviewAndConfirmationUseResolvedDatabaseActor() {
        byte[] workbook = {4, 5, 6};
        MockMultipartFile file = new MockMultipartFile("file", "price.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", workbook);

        controller.previewProductImportXlsx(file, request);
        controller.saveProductImportXlsx(file, request);

        verify(service).previewProductImportXlsx(workbook, operator);
        verify(service).saveProductImportXlsx(workbook, operator);
    }

    @Test
    @DisplayName("没有可从 DB 解析的 active operator 时稳定拒绝")
    void missingResolvedActorIsUnauthorized() {
        when(actors.resolve(request)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> controller.items(request))
                .isInstanceOf(PriceCenterService.PriceCenterException.class)
                .extracting("code").isEqualTo(PriceCenterService.ErrorCode.AUTHENTICATION_REQUIRED);
    }
}
