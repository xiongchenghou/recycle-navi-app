package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 商品の官网向け実物写真（批4）。保存・取得・削除と、官网 product-images
 * 端点への送達（afterCommit 即時 + 5 分 tick の補償再送）。
 *
 * 送達の意味論は官网側と対（replace-the-order-owned-view）: その商品の
 * 現行写真セットを毎回まるごと送る。空セット = 訂単側写真の取り下げ。
 * 官网は人が選んだスロット（image_source が order-upload 以外）に触れない。
 */
@Service
@Slf4j
public class ProductWebsiteImageService {
    static final String IMAGES_PATH = "/api/site/v1/integrations/order/product-images";
    static final int MAX_IMAGE_BYTES = 1_048_576;
    static final int MAX_PUSH_ATTEMPTS = 10;

    private final JdbcTemplate jdbc;
    private final CatalogPublisher publisher;
    private final boolean productPublicControlEnabled;

    public ProductWebsiteImageService(JdbcTemplate jdbc, CatalogPublisher publisher,
                                      @Value("${app.price-center.product-public-control.enabled:false}")
                                      boolean productPublicControlEnabled) {
        this.jdbc = jdbc;
        this.publisher = publisher;
        this.productPublicControlEnabled = productPublicControlEnabled;
    }

    @Transactional(readOnly = true)
    public StoredImage get(long productId, CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        List<StoredImage> rows = jdbc.query(
                "SELECT mime, image_bytes, push_state, last_push_error, created_by_name, created_at "
                        + "FROM product_website_images WHERE product_id=? AND slot=1",
                (rs, rowNum) -> new StoredImage(rs.getString("mime"),
                        Base64.getEncoder().encodeToString(rs.getBytes("image_bytes")),
                        rs.getString("push_state"), rs.getString("last_push_error"),
                        rs.getString("created_by_name"),
                        rs.getObject("created_at", LocalDateTime.class)),
                productId);
        if (rows.isEmpty()) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.NOT_FOUND,
                    PriceCenterService.ErrorCode.PRODUCT_NOT_FOUND, "写真が登録されていません");
        }
        return rows.getFirst();
    }

    @Transactional
    public SaveResult save(long productId, String mime, String imageBase64, CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        if (mime == null || !(mime.equals("image/jpeg") || mime.equals("image/png") || mime.equals("image/webp"))) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.BAD_REQUEST,
                    PriceCenterService.ErrorCode.PRODUCT_BATCH_INVALID,
                    "写真は JPEG / PNG / WebP のみ保存できます");
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(imageBase64 == null ? "" : imageBase64);
        } catch (IllegalArgumentException e) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.BAD_REQUEST,
                    PriceCenterService.ErrorCode.PRODUCT_BATCH_INVALID, "写真データを読み取れませんでした");
        }
        if (bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.BAD_REQUEST,
                    PriceCenterService.ErrorCode.PRODUCT_BATCH_INVALID,
                    "写真は 1MB 以下で保存してください（画面側で自動圧縮されます）");
        }
        List<String> codes = jdbc.query("SELECT canonical_code FROM products WHERE id=? FOR UPDATE",
                (rs, rowNum) -> rs.getString("canonical_code"), productId);
        if (codes.isEmpty()) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.NOT_FOUND,
                    PriceCenterService.ErrorCode.PRODUCT_NOT_FOUND, "商品が見つかりません");
        }
        String sha256 = sha256Hex(bytes);
        jdbc.update("INSERT INTO product_website_images "
                        + "(product_id, slot, mime, byte_size, sha256, image_bytes, push_state, push_attempts, "
                        + " created_by_operator_id, created_by_login_code, created_by_name, created_at) "
                        + "VALUES (?, 1, ?, ?, ?, ?, 'PENDING', 0, ?, ?, ?, ?) "
                        + "ON CONFLICT (product_id, slot) DO UPDATE SET "
                        + "mime=EXCLUDED.mime, byte_size=EXCLUDED.byte_size, sha256=EXCLUDED.sha256, "
                        + "image_bytes=EXCLUDED.image_bytes, push_state='PENDING', push_attempts=0, "
                        + "last_push_error=NULL, created_by_operator_id=EXCLUDED.created_by_operator_id, "
                        + "created_by_login_code=EXCLUDED.created_by_login_code, "
                        + "created_by_name=EXCLUDED.created_by_name, created_at=EXCLUDED.created_at",
                productId, mime, bytes.length, sha256, bytes,
                actor.operatorId(), actor.loginCode(), actor.name(), LocalDateTime.now());
        scheduleAfterCommit(productId);
        return new SaveResult(productId, sha256, "PENDING");
    }

    @Transactional
    public void delete(long productId, CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        int removed = jdbc.update("DELETE FROM product_website_images WHERE product_id=? AND slot=1", productId);
        if (removed == 0) {
            throw new PriceCenterService.PriceCenterException(HttpStatus.NOT_FOUND,
                    PriceCenterService.ErrorCode.PRODUCT_NOT_FOUND, "削除する写真がありません");
        }
        // 取り下げも送達対象（空セットを送ると官网が order-upload スロットを消す）
        scheduleAfterCommit(productId);
    }

    /** 5 分ごとの補償: 未送達・失敗（上限内）を拾い直す。 */
    @Scheduled(fixedDelay = 300_000, initialDelay = 90_000)
    public void tick() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("官網への画像送り（補償）")) return;
        if (!productPublicControlEnabled) return;
        List<Long> productIds = jdbc.query(
                "SELECT DISTINCT product_id FROM product_website_images "
                        + "WHERE push_state IN ('PENDING','FAILED') AND push_attempts < ? "
                        + "ORDER BY product_id LIMIT 20",
                (rs, rowNum) -> rs.getLong("product_id"), MAX_PUSH_ATTEMPTS);
        for (Long productId : productIds) {
            pushProduct(productId);
        }
    }

    /**
     * 1 商品ぶんの現行セットを官网へ送る。同期処理の外（afterCommit / tick）から
     * 呼ばれる。失敗はこの中で握って状態機に記録する — 呼び出し元へ漏らさない。
     */
    public void pushProduct(long productId) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("官網への画像送り")) return;
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT i.slot, i.mime, i.sha256, i.image_bytes, p.canonical_code "
                            + "FROM product_website_images i JOIN products p ON p.id=i.product_id "
                            + "WHERE i.product_id=? ORDER BY i.slot",
                    productId);
            String canonicalCode;
            List<ProductImageWireBuilder.ImagePayload> images;
            if (rows.isEmpty()) {
                List<String> codes = jdbc.query("SELECT canonical_code FROM products WHERE id=?",
                        (rs, rowNum) -> rs.getString("canonical_code"), productId);
                if (codes.isEmpty()) return;
                canonicalCode = codes.getFirst();
                images = List.of();
            } else {
                canonicalCode = (String) rows.getFirst().get("canonical_code");
                images = rows.stream().map(row -> new ProductImageWireBuilder.ImagePayload(
                        ((Number) row.get("slot")).intValue(),
                        (String) row.get("mime"),
                        ((String) row.get("sha256")).trim(),
                        (byte[]) row.get("image_bytes"))).toList();
            }

            String eventId = UUID.randomUUID().toString();
            long seconds = System.currentTimeMillis() / 1000;
            byte[] body = ProductImageWireBuilder.build(canonicalCode, images, eventId, seconds);
            CatalogPublisher.PublisherResponse sent = publisher.post(IMAGES_PATH, body, eventId, seconds);

            if (sent.status() >= 200 && sent.status() < 300) {
                markAll(productId, "SENT", null, false);
            } else if (sent.status() == 404
                    && new String(sent.body(), StandardCharsets.UTF_8).contains("order_images_card_missing")) {
                // 公開前の商品はカードがまだ無い — 異常ではなく待ち。attempts を
                // 増やさず PENDING のまま、公開後の tick が自然に届ける。
                markAll(productId, "PENDING", "官网側にまだ商品カードがありません（公開後に自動送信）", false);
            } else {
                markAll(productId, "FAILED", "官网が受け付けませんでした (HTTP " + sent.status() + ")", true);
            }
        } catch (CatalogPublisher.PublisherDisabledException e) {
            markAll(productId, "PENDING", "官网同期が未設定のため待機中", false);
        } catch (CatalogPublisher.PublisherTransportException e) {
            markAll(productId, "FAILED", "官网への接続に失敗しました", true);
        } catch (RuntimeException e) {
            log.error("product website image push failed for product {}", productId, e);
            markAll(productId, "FAILED", "送信処理が失敗しました", true);
        }
    }

    private void markAll(long productId, String state, String error, boolean countAttempt) {
        jdbc.update("UPDATE product_website_images SET push_state=?, last_push_error=?, "
                        + "last_push_at=?, push_attempts=push_attempts+? WHERE product_id=?",
                state, error, LocalDateTime.now(), countAttempt ? 1 : 0, productId);
    }

    private void scheduleAfterCommit(long productId) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            pushProduct(productId);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { pushProduct(productId); }
        });
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public record StoredImage(String mime, String imageBase64, String pushState,
                              String lastPushError, String createdByName, LocalDateTime createdAt) {
    }

    public record SaveResult(long productId, String sha256, String pushState) {
    }
}
