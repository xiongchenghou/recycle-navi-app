package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.*;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** 品名の多言語化（V151）: CSV の読み取り・取込（空欄だけ埋める）・外場 catalog の名前と revision。実 PostgreSQL。 */
@Testcontainers
class ProductI18nNamesTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    JdbcTemplate jdbc; ProductService products; FieldCatalogService catalog;

    @BeforeEach void setup() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource(PG.getJdbcUrl(), PG.getUsername(), PG.getPassword()));
        jdbc.execute("DROP SCHEMA public CASCADE"); jdbc.execute("CREATE SCHEMA public");
        jdbc.execute("CREATE TABLE products(id BIGSERIAL PRIMARY KEY,name TEXT,category_id BIGINT,category TEXT,unit TEXT,default_weight_deduction NUMERIC,dust_rate NUMERIC,is_active BOOLEAN DEFAULT TRUE)");
        jdbc.execute(read(migration()));   // 番号は規則 A で合流時に変わる。ファイル名の番号を決め打ちしない
        products = Mockito.mock(ProductService.class, Mockito.CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(products, "jdbc", jdbc);
        catalog = new FieldCatalogService(jdbc);
        jdbc.update("INSERT INTO products(name,unit,dust_rate) VALUES ('鉄くず','kg',5),('銅','kg',0),('タンク','kg',0)");
    }
    static String migration() {
        try (var files = java.nio.file.Files.list(java.nio.file.Path.of("src/main/resources/db/migration"))) {
            var found = files.filter(f -> f.getFileName().toString().endsWith("__product_i18n_names.sql")).toList();
            assertThat(found).hasSize(1);   // 見つからない・複数ある場合は黙って SELECT 1 に退かず、落とす
            return found.getFirst().toString();
        } catch (java.io.IOException e) { throw new RuntimeException(e); }
    }
    static String read(String p) { try { return java.nio.file.Files.readString(java.nio.file.Path.of(p)); } catch (Exception e) { throw new RuntimeException(e); } }
    String col(String name, String column) { return jdbc.queryForObject("SELECT " + column + " FROM products WHERE name=?", String.class, name); }

    static final String CSV = "name_ja,name_en,name_vi,name_zh\n鉄くず,Scrap iron,Sắt vụn,废铁\n\"銅\",\"Copper, bare\",Đồng,铜\nタンク,Tank,,罐体\n存在しない,X,Y,Z\n";

    @Test void csvIsParsedWithQuotesBomAndAnyColumnOrder() {
        var rows = ProductI18nCsv.parse("﻿name_zh,name_ja,name_vi,name_en\r\n铜,\"銅\",Đồng,\"Copper, bare\"\r\n,,,\r\n");
        assertThat(rows).containsExactly(new ProductI18nCsv.Row("銅", "Copper, bare", "Đồng", "铜"));
        assertThatThrownBy(() -> ProductI18nCsv.parse("name_ja,name_en\n鉄,Iron")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ProductI18nCsv.parse("  ")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void importFillsEmptyFieldsOnlyAndCountsFilledSkippedNotFound() {
        var first = products.importI18nNames(CSV);
        assertThat(first).isEqualTo(new ProductI18nCsv.Result(3, 0, 1));
        assertThat(col("銅", "name_en")).isEqualTo("Copper, bare");
        assertThat(col("タンク", "name_vi")).isNull();                  // CSV 側が空の欄は空のまま
        // 既に値がある欄は上書きしない
        jdbc.update("UPDATE products SET name_en='My own English' WHERE name='鉄くず'");
        var second = products.importI18nNames(CSV);
        assertThat(col("鉄くず", "name_en")).isEqualTo("My own English");
        assertThat(second).isEqualTo(new ProductI18nCsv.Result(0, 3, 1));   // 埋める欄が無い 3 件は skipped
    }

    @Test void catalogCarriesNamesAndNamesRevisionButMasterRevisionDoesNotMove() {
        var before = catalog.readCurrent(jdbc.queryForObject("SELECT id FROM products WHERE name='鉄くず'", String.class));
        assertThat(before.nameEn()).isNull(); assertThat(before.namesRevision()).isNull();
        products.importI18nNames(CSV);
        var after = catalog.readCurrent(jdbc.queryForObject("SELECT id FROM products WHERE name='鉄くず'", String.class));
        assertThat(after.nameEn()).isEqualTo("Scrap iron"); assertThat(after.nameVi()).isEqualTo("Sắt vụn"); assertThat(after.nameZh()).isEqualTo("废铁");
        assertThat(after.namesRevision()).isNotNull();
        // 🔴 読取に刻む masterRevision は動かさない（翻訳の一括取込で、開いている作業の記録済み読取が dirty にならない）
        assertThat(after.revision()).isEqualTo(before.revision());
        // 名前を直せば namesRevision が変わる（外場が気づいて更新できる）
        jdbc.update("UPDATE products SET name_en='Scrap iron (HMS)' WHERE name='鉄くず'");
        assertThat(catalog.readCurrent(Long.toString(after.id())).namesRevision()).isNotEqualTo(after.namesRevision());
    }

    @Test void importEndpointIsAdminOnly() throws Exception {
        var m = com.scrapmetalrecycling.controller.ProductController.class.getMethod("importI18n", String.class);
        assertThat(m.getAnnotation(com.scrapmetalrecycling.config.RequireRole.class).value()).containsExactly("ADMIN");
    }

    @Test void halfWidthParenthesesInTheCsvStillMatchTheFullWidthMasterName() {
        jdbc.update("INSERT INTO products(name,unit) VALUES ('給湯器（大）','kg')");
        var r = products.importI18nNames("name_ja,name_en,name_vi,name_zh\n給湯器(大),Water heater (L),,\n");
        assertThat(r).isEqualTo(new ProductI18nCsv.Result(1, 0, 0));
        assertThat(col("給湯器（大）", "name_en")).isEqualTo("Water heater (L)");
    }

    /** 連接点: 現役の外場の解码器（field-frontend/src/fieldCatalogReply.mjs）は item の鍵を厳密に比べる。既定の回包がそれを満たすこと */
    @Test void defaultCatalogItemKeysAreExactlyWhatTheDeployedFieldDecoderAccepts() throws Exception {
        String mjs = read("../field-frontend/src/fieldCatalogReply.mjs");
        var m = java.util.regex.Pattern.compile("const itemKeys = \\[([^\\]]*)\\]").matcher(mjs);
        assertThat(m.find()).isTrue();
        var decoderKeys = new java.util.TreeSet<>(java.util.Arrays.stream(m.group(1).split(",")).map(x -> x.replace("'", "").strip()).toList());
        decoderKeys.add("defaultDustRateRaw");   // 任意キー。あってよい
        jdbc.update("UPDATE products SET name_en='Scrap iron' WHERE name='鉄くず'");
        var product = catalog.readCurrent(jdbc.queryForObject("SELECT id FROM products WHERE name='鉄くず'", String.class));
        @SuppressWarnings("unchecked") var plain = (java.util.Map<String, Object>) FieldReadService.catalogItem(product, false);
        assertThat(plain.keySet()).containsExactlyInAnyOrderElementsOf(decoderKeys);
        // 外場が names=1 と宣言したときだけ、名前と namesRevision が付く
        @SuppressWarnings("unchecked") var withNames = (java.util.Map<String, Object>) FieldReadService.catalogItem(product, true);
        assertThat(withNames.keySet()).contains("nameEn", "nameVi", "nameZh", "namesRevision");
        assertThat(withNames.get("nameEn")).isEqualTo("Scrap iron");
    }

    /** catalog は max(id)・ids・readCurrent を同じ snapshot で読む（REPEATABLE_READ の読み取り専用）。どちらの入口にも付いていること */
    @Test void bothCatalogEntryPointsAreRepeatableReadReadOnlyTransactions() throws Exception {
        for (var m : new java.lang.reflect.Method[]{
            FieldReadService.class.getMethod("catalog", String.class, String.class, int.class),
            FieldReadService.class.getMethod("catalog", String.class, String.class, int.class, boolean.class)}) {
            var tx = m.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
            assertThat(tx).as(m.toString()).isNotNull();
            assertThat(tx.readOnly()).isTrue();
            assertThat(tx.isolation()).isEqualTo(org.springframework.transaction.annotation.Isolation.REPEATABLE_READ);
        }
    }
}
