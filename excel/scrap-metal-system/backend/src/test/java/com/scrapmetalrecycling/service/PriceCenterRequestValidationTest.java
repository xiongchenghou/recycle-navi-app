package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.math.BigDecimal;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("PriceCenter PATCH: null/缺字段稳定 400")
class PriceCenterRequestValidationTest {
    private PriceCenterService service;
    private CurrentActor actor;

    @BeforeEach
    void setUp() {
        service = new PriceCenterService(Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class),
                Mockito.mock(ProductService.class), Mockito.mock(PriceCenterMappingService.class),
                Mockito.mock(PriceCenterStateRepository.class), Mockito.mock(PriceCenterSyncDispatcher.class));
        actor = new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of());
    }

    @Test
    @DisplayName("body null 不会 NPE 500")
    void nullBodyIsStableBadRequest() {
        assertStable400(() -> service.save(9L, null, actor), PriceCenterService.ErrorCode.INVALID_PRICE);
    }

    @Test
    @DisplayName("price 缺失是 INVALID_PRICE")
    void missingPriceIsStableBadRequest() {
        assertStable400(() -> service.save(9L,
                new PriceCenterService.PatchRequest(null, true), actor),
                PriceCenterService.ErrorCode.INVALID_PRICE);
    }

    @Test
    @DisplayName("websitePublicActive 缺失是 WEBSITE_FLAG_REQUIRED")
    void missingWebsiteFlagIsStableBadRequest() {
        assertStable400(() -> service.save(9L,
                new PriceCenterService.PatchRequest(BigDecimal.valueOf(43), null), actor),
                PriceCenterService.ErrorCode.WEBSITE_FLAG_REQUIRED);
    }

    @Test
    @DisplayName("数据库上界+1与极大科学计数均在 SQL 前稳定 INVALID_PRICE")
    void rejectsValuesAboveDecimalColumnRange() {
        for (String invalid : new String[]{"100000000", "1e100000"}) {
            assertStable400(() -> service.save(9L,
                    new PriceCenterService.PatchRequest(new BigDecimal(invalid), true), actor),
                    PriceCenterService.ErrorCode.INVALID_PRICE);
        }
    }

    // ---- V67: 展示方式・区間の三列一体検証（DB へ触る前に 400 で止まる） ----

    private PriceCenterService.ProductBatchPatchRequest batchWith(
            String displayMode, Long priceLow, Long priceHigh) {
        return new PriceCenterService.ProductBatchPatchRequest(java.util.List.of(
                new PriceCenterService.ProductPatchCommand(9L, 0L,
                        new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(43), true,
                                null, null, 5, displayMode, priceLow, priceHigh))));
    }

    @Test
    @DisplayName("未知の展示方式は INVALID_DISPLAY_MODE")
    void unknownDisplayModeIsStableBadRequest() {
        assertStable400(() -> service.saveProducts(batchWith("market", null, null), actor),
                PriceCenterService.ErrorCode.INVALID_DISPLAY_MODE);
    }

    @Test
    @DisplayName("range の欠値・逆転・0円・上界+1、非 range の価格键は INVALID_PRICE_RANGE")
    void rangeShapeViolationsAreStableBadRequests() {
        for (Object[] bad : new Object[][]{
                {"range", null, 900L},
                {"range", 400L, null},
                {"range", 900L, 400L},
                {"range", 0L, 900L},
                {"range", 1L, 100_000_000L},
                {"quote", 400L, null},
                {"reference", 400L, 900L},
                {null, 400L, 900L}}) {
            assertStable400(() -> service.saveProducts(
                    batchWith((String) bad[0], (Long) bad[1], (Long) bad[2]), actor),
                    PriceCenterService.ErrorCode.INVALID_PRICE_RANGE);
        }
    }

    @Test
    @DisplayName("正しい range は 400 の門を全部通過する（その先の 404 は検証通過の証）")
    void validRangePassesTheValidationGates() {
        assertThatThrownBy(() -> service.saveProducts(batchWith("range", 400L, 900L), actor))
                .isInstanceOf(PriceCenterService.PriceCenterException.class)
                .satisfies(error -> assertThat(
                        ((PriceCenterService.PriceCenterException) error).status().value())
                        .isEqualTo(404));
    }

    private void assertStable400(org.assertj.core.api.ThrowableAssert.ThrowingCallable call,
                                 PriceCenterService.ErrorCode code) {
        assertThatThrownBy(call).isInstanceOf(PriceCenterService.PriceCenterException.class)
                .satisfies(error -> {
                    PriceCenterService.PriceCenterException actual =
                            (PriceCenterService.PriceCenterException) error;
                    assertThat(actual.status().value()).isEqualTo(400);
                    assertThat(actual.code()).isEqualTo(code);
                });
    }
}
