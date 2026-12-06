package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の大分類（{@link FieldProductCategoryService}）を Flyway の本物の表で引く。
 * 名前と並びが PC の商品管理（display_order → id・有効だけ）と同じこと、色の扱い、返す鍵を固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldProductCategoryServiceIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    FieldProductCategoryService service;

    @BeforeAll
    static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE product_categories RESTART IDENTITY CASCADE");
        service = new FieldProductCategoryService(jdbc);
    }

    void cat(String name, Integer order, String color, boolean active) {
        jdbc.update("INSERT INTO product_categories(name, display_order, color, is_active) VALUES (?,?,?,?)", name, order, color, active);
    }

    @SuppressWarnings("unchecked")
    List<Map<String, Object>> list() {
        var reply = service.categories();
        assertThat(reply.keySet()).containsExactly("wireVersion", "categories");
        assertThat(reply.get("wireVersion")).isEqualTo("field-product-categories/1");
        return (List<Map<String, Object>>) reply.get("categories");
    }

    @Test void 本番の分類名を_PCと同じ_display_order_そして_id_の順で返し_停止した分類は出さない() {
        cat("雑品類", 5, "#047857", true);
        cat("★お気に入り", 0, "#b45309", true);
        cat("真鍮・砲金", 3, "#a16207", true);
        cat("未分類", 9, "#64748b", true);
        cat("雑貨類", 5, "#0369a1", true);   // 雑品類と同じ順 → id の小さい雑品類が先
        cat("旧分類", 1, "#475569", false);
        cat("鉄類", null, "#475569", true);  // 順が空 → 0 扱い（PC の ?? 0 と同じ）・id で ★ の後
        var l = list();
        assertThat(l).extracting(m -> m.get("name")).containsExactly("★お気に入り", "鉄類", "真鍮・砲金", "雑品類", "雑貨類", "未分類");
        assertThat(l.get(0)).containsOnlyKeys("name", "color");
    }

    @Test void 色は_rrggbb_だけ渡し_それ以外は空_外場の色板で補う() {
        cat("鉄類", 1, "#ABCDEF", true);
        cat("銅類", 2, "red", true);
        cat("線類", 3, null, true);
        assertThat(list()).extracting(m -> m.get("color")).containsExactly("#abcdef", "", "");
    }

    @Test void 分類が無ければ空の一覧() {
        assertThat(list()).isEmpty();
    }
}
