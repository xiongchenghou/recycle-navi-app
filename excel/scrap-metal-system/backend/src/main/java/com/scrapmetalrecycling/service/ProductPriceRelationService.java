package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 商品の関連価格（従属 = 基準 + 固定差額）。
 *
 * <p>2026-09-29 大王裁定「搬到商品管理＋自动跟随」: 規則を保存したらその場で従属商品の単価を揃え、
 * 以後は基準商品の単価が動くたびに自動で追従する（{@link ProductService#propagateRelatedPrices}）。
 * それまでは「建議」だけで、官网価格センターで勾選しない限り従属商品は動かなかった。</p>
 */
@Service
public class ProductPriceRelationService {
    private final JdbcTemplate jdbc;
    private final ProductService products;

    public ProductPriceRelationService(JdbcTemplate jdbc, ProductService products) {
        this.jdbc = jdbc;
        this.products = products;
    }

    @Transactional(readOnly = true)
    public List<RelationView> list(CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        return jdbc.query("SELECT dependent_product_id,base_product_id,fixed_delta,updated_by_name,updated_at "
                        + "FROM product_price_relations ORDER BY dependent_product_id", (rs, rowNum) ->
                new RelationView(rs.getLong("dependent_product_id"), rs.getLong("base_product_id"),
                        rs.getBigDecimal("fixed_delta"), rs.getString("updated_by_name"),
                        rs.getObject("updated_at", java.time.LocalDateTime.class)));
    }

    @Transactional
    public RelationView upsert(RelationRequest request, CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        if (request == null || request.dependentProductId() <= 0 || request.baseProductId() <= 0
                || request.fixedDelta() == null || request.dependentProductId() == request.baseProductId()
                || request.fixedDelta().scale() > 0 || request.fixedDelta().abs().compareTo(BigDecimal.valueOf(99_999_999)) > 0) {
            throw error(HttpStatus.BAD_REQUEST, PriceCenterService.ErrorCode.PRODUCT_RELATION_INVALID,
                    "关联规则必须是两个不同商品之间的整数固定差额");
        }
        List<Long> existing = jdbc.queryForList("SELECT id FROM products WHERE id IN (?,?) FOR UPDATE", Long.class,
                request.dependentProductId(), request.baseProductId());
        if (existing.size() != 2) throw error(HttpStatus.NOT_FOUND, PriceCenterService.ErrorCode.PRODUCT_NOT_FOUND,
                "关联商品不存在");
        Map<Long, Long> baseByDependent = new HashMap<>();
        for (Map<String, Object> relation : jdbc.queryForList(
                "SELECT dependent_product_id,base_product_id FROM product_price_relations FOR UPDATE")) {
            baseByDependent.put(((Number) relation.get("dependent_product_id")).longValue(),
                    ((Number) relation.get("base_product_id")).longValue());
        }
        // Validate the proposed graph, not the old graph: replacing an existing
        // rule must not let its former edge create a false result.
        baseByDependent.put(request.dependentProductId(), request.baseProductId());
        long cursor = request.baseProductId();
        while (true) {
            if (cursor == request.dependentProductId()) {
                throw error(HttpStatus.CONFLICT, PriceCenterService.ErrorCode.PRODUCT_RELATION_CYCLE,
                        "关联价格不能形成循环引用");
            }
            Long next = baseByDependent.get(cursor);
            if (next == null) break;
            cursor = next;
        }
        jdbc.update("INSERT INTO product_price_relations (dependent_product_id,base_product_id,fixed_delta,updated_by_operator_id,updated_by_name) "
                        + "VALUES (?,?,?,?,?) ON CONFLICT (dependent_product_id) DO UPDATE SET base_product_id=EXCLUDED.base_product_id,"
                        + "fixed_delta=EXCLUDED.fixed_delta,updated_by_operator_id=EXCLUDED.updated_by_operator_id,"
                        + "updated_by_name=EXCLUDED.updated_by_name,updated_at=CURRENT_TIMESTAMP",
                request.dependentProductId(), request.baseProductId(), request.fixedDelta(), actor.operatorId(), actor.name());
        jdbc.update("INSERT INTO product_price_relation_audit (dependent_product_id,base_product_id,fixed_delta,action,actor_operator_id,actor_name) VALUES (?,?,?,'UPSERT',?,?)",
                request.dependentProductId(), request.baseProductId(), request.fixedDelta(), actor.operatorId(), actor.name());
        // 規則を保存したら従属商品をその場で揃える（履歴は RELATION で残る）
        products.applyRelationNow(request.dependentProductId(), actor.name());
        return new RelationView(request.dependentProductId(), request.baseProductId(), request.fixedDelta(), actor.name(), null);
    }

    @Transactional
    public void delete(long dependentProductId, CurrentActor actor) {
        PriceCenterService.requireActor(actor);
        if (dependentProductId <= 0) {
            throw error(HttpStatus.BAD_REQUEST, PriceCenterService.ErrorCode.PRODUCT_RELATION_INVALID,
                    "关联商品必须有效");
        }
        List<Map<String, Object>> existing = jdbc.queryForList(
                "SELECT dependent_product_id,base_product_id,fixed_delta FROM product_price_relations "
                        + "WHERE dependent_product_id=? FOR UPDATE", dependentProductId);
        if (existing.isEmpty()) return;
        Map<String, Object> relation = existing.getFirst();
        jdbc.update("DELETE FROM product_price_relations WHERE dependent_product_id=?", dependentProductId);
        jdbc.update("INSERT INTO product_price_relation_audit (dependent_product_id,base_product_id,fixed_delta,action,actor_operator_id,actor_name) "
                        + "VALUES (?,?,?,'DELETE',?,?)", dependentProductId,
                ((Number) relation.get("base_product_id")).longValue(), relation.get("fixed_delta"),
                actor.operatorId(), actor.name());
    }

    public record RelationRequest(long dependentProductId, long baseProductId, BigDecimal fixedDelta) { }
    public record RelationView(long dependentProductId, long baseProductId, BigDecimal fixedDelta,
                               String updatedByName, java.time.LocalDateTime updatedAt) { }
    private static PriceCenterService.PriceCenterException error(HttpStatus status,
                                                                  PriceCenterService.ErrorCode code,
                                                                  String message) {
        return new PriceCenterService.PriceCenterException(status, code, message);
    }
}
