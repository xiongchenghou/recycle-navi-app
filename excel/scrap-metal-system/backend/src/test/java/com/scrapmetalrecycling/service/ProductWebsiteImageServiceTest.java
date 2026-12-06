package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 官网への写真送達の状態機。要点は「404 card_missing は失敗ではなく待ち」——
 * 公開前の商品はカードが無いのが正常で、attempts を数えると 10 回で
 * 永久に諦めてしまう（公開が 1 時間後なら 50 分で焼き切れる）。
 */
class ProductWebsiteImageServiceTest {

    private JdbcTemplate jdbc;
    private CatalogPublisher publisher;
    private ProductWebsiteImageService service;
    private final CurrentActor actor =
            new CurrentActor(5L, "makoto", "誠", "ADMIN", Set.of());

    @BeforeEach
    void setUp() {
        jdbc = Mockito.mock(JdbcTemplate.class);
        publisher = Mockito.mock(CatalogPublisher.class);
        service = new ProductWebsiteImageService(jdbc, publisher, true);
    }

    private void stubStoredRow(long productId) {
        when(jdbc.queryForList(contains("FROM product_website_images i JOIN products"), eq(productId)))
                .thenReturn(List.of(Map.of(
                        "slot", 1, "mime", "image/png", "sha256", "a".repeat(64),
                        "image_bytes", new byte[]{1, 2, 3}, "canonical_code", "prod-00007")));
    }

    private static CatalogPublisher.PublisherResponse response(int status, String body) {
        return new CatalogPublisher.PublisherResponse(status, body.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void acceptedPushMarksSentWithoutCountingAttempt() {
        stubStoredRow(7L);
        when(publisher.post(eq(ProductWebsiteImageService.IMAGES_PATH), any(), anyString(), anyLong()))
                .thenReturn(response(200, "{\"ok\":true}"));
        service.pushProduct(7L);
        verify(jdbc).update(contains("SET push_state=?"),
                eq("SENT"), isNull(), any(LocalDateTime.class), eq(0), eq(7L));
    }

    @Test
    void cardMissing404StaysPendingWithoutAttempt() {
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(404, "{\"error\":\"order_images_card_missing\"}"));
        service.pushProduct(7L);
        verify(jdbc).update(contains("SET push_state=?"),
                eq("PENDING"), contains("商品カード"), any(LocalDateTime.class), eq(0), eq(7L));
    }

    @Test
    void otherRejectionMarksFailedAndCountsAttempt() {
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(422, "{\"error\":\"invalid_order_images\"}"));
        service.pushProduct(7L);
        verify(jdbc).update(contains("SET push_state=?"),
                eq("FAILED"), contains("HTTP 422"), any(LocalDateTime.class), eq(1), eq(7L));
    }

    @Test
    void transportFailureMarksFailedAndCountsAttempt() {
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenThrow(new CatalogPublisher.PublisherTransportException("boom", null));
        service.pushProduct(7L);
        verify(jdbc).update(contains("SET push_state=?"),
                eq("FAILED"), contains("接続に失敗"), any(LocalDateTime.class), eq(1), eq(7L));
    }

    @Test
    void disabledPublisherStaysPendingWithoutAttempt() {
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenThrow(new CatalogPublisher.PublisherDisabledException("off"));
        service.pushProduct(7L);
        verify(jdbc).update(contains("SET push_state=?"),
                eq("PENDING"), contains("未設定"), any(LocalDateTime.class), eq(0), eq(7L));
    }

    @Test
    void noStoredRowSendsEmptyWithdrawal() {
        when(jdbc.queryForList(contains("FROM product_website_images i JOIN products"), eq(7L)))
                .thenReturn(List.of());
        when(jdbc.query(contains("SELECT canonical_code FROM products WHERE id=?"),
                any(RowMapper.class), eq(7L))).thenReturn(List.of("prod-00007"));
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(200, "{\"ok\":true}"));
        service.pushProduct(7L);
        var bodyCaptor = org.mockito.ArgumentCaptor.forClass(byte[].class);
        verify(publisher).post(eq(ProductWebsiteImageService.IMAGES_PATH),
                bodyCaptor.capture(), anyString(), anyLong());
        assertTrue(new String(bodyCaptor.getValue(), StandardCharsets.UTF_8)
                .contains("\"images\":[]"));
    }

    @Test
    void missingProductIsSilentNoop() {
        when(jdbc.queryForList(anyString(), eq(7L))).thenReturn(List.of());
        when(jdbc.query(anyString(), any(RowMapper.class), eq(7L))).thenReturn(List.of());
        service.pushProduct(7L);
        verifyNoInteractions(publisher);
    }

    @Test
    void saveValidatesInputBeforeTouchingTheDatabase() {
        String data = Base64.getEncoder().encodeToString(new byte[]{1});
        assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.save(7L, "image/gif", data, actor));
        assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.save(7L, "image/png", "%%%not-base64%%%", actor));
        assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.save(7L, "image/png", "", actor));
        String tooBig = Base64.getEncoder()
                .encodeToString(new byte[ProductWebsiteImageService.MAX_IMAGE_BYTES + 1]);
        assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.save(7L, "image/png", tooBig, actor));
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void saveUpsertsResetsStateAndPushesInline() {
        when(jdbc.query(contains("FOR UPDATE"), any(RowMapper.class), eq(7L)))
                .thenReturn(List.of("prod-00007"));
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(200, "{\"ok\":true}"));
        var result = service.save(7L, "image/png",
                Base64.getEncoder().encodeToString(new byte[]{1, 2, 3}), actor);
        assertEquals("PENDING", result.pushState());
        assertEquals(64, result.sha256().length());
        verify(jdbc).update(contains("INSERT INTO product_website_images"),
                eq(7L), eq("image/png"), eq(3), eq(result.sha256()), any(byte[].class),
                eq(5L), eq("makoto"), eq("誠"), any(LocalDateTime.class));
        // 単体テストではトランザクション同期が無いので即時 push になる
        verify(publisher).post(eq(ProductWebsiteImageService.IMAGES_PATH),
                any(), anyString(), anyLong());
    }

    @Test
    void saveUnknownProductIs404() {
        when(jdbc.query(contains("FOR UPDATE"), any(RowMapper.class), eq(99L)))
                .thenReturn(List.of());
        var e = assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.save(99L, "image/png",
                        Base64.getEncoder().encodeToString(new byte[]{1}), actor));
        assertEquals(PriceCenterService.ErrorCode.PRODUCT_NOT_FOUND, e.code());
    }

    @Test
    void deleteRemovesRowAndPushesWithdrawal() {
        when(jdbc.update(contains("DELETE FROM product_website_images"), eq(7L))).thenReturn(1);
        when(jdbc.queryForList(contains("JOIN products"), eq(7L))).thenReturn(List.of());
        when(jdbc.query(contains("SELECT canonical_code FROM products WHERE id=?"),
                any(RowMapper.class), eq(7L))).thenReturn(List.of("prod-00007"));
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(200, "{\"ok\":true}"));
        service.delete(7L, actor);
        verify(publisher).post(eq(ProductWebsiteImageService.IMAGES_PATH),
                any(), anyString(), anyLong());
    }

    @Test
    void deleteWithoutRowIs404() {
        when(jdbc.update(contains("DELETE FROM product_website_images"), eq(7L))).thenReturn(0);
        assertThrows(PriceCenterService.PriceCenterException.class,
                () -> service.delete(7L, actor));
        verifyNoInteractions(publisher);
    }

    @Test
    void tickIsGatedOnProductPublicControlFlag() {
        ProductWebsiteImageService gated =
                new ProductWebsiteImageService(jdbc, publisher, false);
        gated.tick();
        verifyNoInteractions(jdbc, publisher);
    }

    @Test
    void tickRetriesPendingAndFailedUnderTheAttemptCap() {
        when(jdbc.query(contains("push_state IN ('PENDING','FAILED')"),
                any(RowMapper.class), eq(ProductWebsiteImageService.MAX_PUSH_ATTEMPTS)))
                .thenReturn(List.of(7L));
        stubStoredRow(7L);
        when(publisher.post(anyString(), any(), anyString(), anyLong()))
                .thenReturn(response(200, "{\"ok\":true}"));
        service.tick();
        verify(publisher).post(eq(ProductWebsiteImageService.IMAGES_PATH),
                any(), anyString(), anyLong());
        verify(jdbc).update(contains("SET push_state=?"),
                eq("SENT"), isNull(), any(LocalDateTime.class), eq(0), eq(7L));
    }
}
