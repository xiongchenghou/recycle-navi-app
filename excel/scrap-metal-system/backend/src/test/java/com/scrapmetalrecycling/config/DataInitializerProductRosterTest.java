package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.ExpenseCategoryMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CustomerService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("DataInitializer: 新建隔离环境的生产商品基线")
class DataInitializerProductRosterTest {

    @Test
    @DisplayName("空数据库初始化为生产核对过的62个正式商品，不带待删除测试商品")
    void seedsTheVerifiedSixtyProductRoster() throws Exception {
        ProductMapper productMapper = mock(ProductMapper.class);
        ProductCategoryMapper categoryMapper = mock(ProductCategoryMapper.class);
        OperatorMapper operatorMapper = mock(OperatorMapper.class);
        CompanySettingsMapper companySettingsMapper = mock(CompanySettingsMapper.class);
        ExpenseCategoryMapper expenseCategoryMapper = mock(ExpenseCategoryMapper.class);
        SlipMapper slipMapper = mock(SlipMapper.class);
        CustomerService customerService = mock(CustomerService.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        AuthService authService = mock(AuthService.class);

        when(productMapper.selectCount(null)).thenReturn(0L);
        when(categoryMapper.selectCount(null)).thenReturn(0L);
        when(operatorMapper.selectCount(null)).thenReturn(1L);
        when(companySettingsMapper.selectCount(null)).thenReturn(1L);
        when(expenseCategoryMapper.selectCount(null)).thenReturn(1L);
        when(categoryMapper.findAllOrdered()).thenReturn(List.of());
        when(operatorMapper.selectList(any())).thenReturn(List.<Operator>of());
        when(slipMapper.migrateLedgerConfirmedStatuses()).thenReturn(0);
        when(slipMapper.migrateDefaultStatuses()).thenReturn(0);
        when(customerService.migratePinyin()).thenReturn(0);
        when(jdbc.queryForObject(anyString(), org.mockito.ArgumentMatchers.eq(Integer.class)))
                .thenReturn(1);

        new DataInitializer(productMapper, categoryMapper, operatorMapper, companySettingsMapper,
                expenseCategoryMapper, slipMapper, customerService, jdbc, authService).run();

        ArgumentCaptor<ProductCategory> categories = ArgumentCaptor.forClass(ProductCategory.class);
        verify(categoryMapper, org.mockito.Mockito.times(12)).insert(categories.capture());
        assertThat(categories.getAllValues()).extracting(ProductCategory::getName).contains("タイヤ");

        ArgumentCaptor<Product> inserted = ArgumentCaptor.forClass(Product.class);
        verify(productMapper, org.mockito.Mockito.times(62)).insert(inserted.capture());
        Map<String, Product> byName = inserted.getAllValues().stream()
                .collect(Collectors.toMap(Product::getName, Function.identity()));

        assertThat(byName).hasSize(62).doesNotContainKey("テスト商品-削除予定");
        assertThat(byName.get("鉄くず").getUnitPrice()).isEqualByComparingTo(new BigDecimal("43"));
        assertThat(byName.get("上雑品").getUnitPrice()).isEqualByComparingTo(new BigDecimal("260"));
        assertThat(byName.get("ピカ銅").getUnitPrice()).isEqualByComparingTo(new BigDecimal("2140"));
        assertThat(byName.get("タイヤ小（12-13インチ）").getUnit()).isEqualTo("本");
        assertThat(byName.get("タイヤ小（14-15インチ）").getUnit()).isEqualTo("本");
        assertThat(byName.get("タイヤ大（16-17インチ）").getUnit()).isEqualTo("本");
        assertThat(byName.get("タイヤ小（18インチ以上）").getUnit()).isEqualTo("本");
        assertThat(byName.get("合金").getUnitPrice()).isEqualByComparingTo(new BigDecimal("350"));
        assertThat(byName.get("解体ステンレス").getUnitPrice())
                .isEqualByComparingTo(new BigDecimal("130"));

        // 官网から移管した基板2品目（V63・大王 2026-08-29 裁定）。
        // V63 は「products が既にある DB」にだけ足す（空の表に足すと DataInitializer の
        // 初期シードが丸ごと走らなくなる）ので、まっさらな DB ではここが唯一の播種経路。
        // ⚠️ 正式運用リセットは関係ない — `reset-for-golive.sh` の KEEP に products が
        // 入っており、あの手順で品目が消えることはない。
        assertThat(byName.get("基板A").getUnitPrice()).isEqualByComparingTo(new BigDecimal("800"));
        assertThat(byName.get("基板B").getUnitPrice()).isEqualByComparingTo(new BigDecimal("500"));

        assertThat(inserted.getAllValues()).filteredOn(p -> "COPPER_BASED".equals(p.getTaxMaterialClassification()))
                .extracting(Product::getName).containsExactlyInAnyOrder(
                        "ピカ銅", "銅A", "銅B", "赤釜", "雑線（銅率：70%）", "雑線（銅率：50%）",
                        "一本線（銅率：80%以上）", "三本線（銅率：60%以上）", "真鍮A（付物無）", "砲金", "メッキ砲金");
        assertThat(inserted.getAllValues()).filteredOn(p -> "OTHER_METAL".equals(p.getTaxMaterialClassification()))
                .extracting(Product::getName).containsExactlyInAnyOrder(
                        "鉄くず", "鉄ガス切材", "H鋼", "鉄くず（コイル）", "鉄くず（いっとかん）", "鉛",
                        "アルミサッシ", "アルミガラA（付物無）", "アルミホイール", "アルミ缶",
                        "ステンレスA（付物無）", "解体ステンレス");
        assertThat(inserted.getAllValues()).filteredOn(p -> "NOT_APPLICABLE".equals(p.getTaxMaterialClassification()))
                .extracting(Product::getName).containsExactlyInAnyOrder(
                        "タイヤ小（12-13インチ）", "タイヤ小（14-15インチ）", "タイヤ大（16-17インチ）", "タイヤ小（18インチ以上）");
        assertThat(inserted.getAllValues()).filteredOn(p -> "UNCLASSIFIED".equals(p.getTaxMaterialClassification()))
                .hasSize(35).extracting(Product::getName)
                .contains("雑線A", "雑線B", "モーターA", "基板A", "基板B", "合金", "銅C（付物ある）");
    }

    @Test
    @DisplayName("固定名と異なる新規・混合品目を名称の部分一致で分類しない")
    void doesNotGuessNewProductNames() {
        assertThat(FixedProductTaxMaterialDefaults.classificationFor("銅A付着物多量"))
                .isEqualTo("UNCLASSIFIED");
        assertThat(FixedProductTaxMaterialDefaults.classificationFor("アルミ銅混合物"))
                .isEqualTo("UNCLASSIFIED");
        assertThat(FixedProductTaxMaterialDefaults.classificationFor(null)).isEqualTo("UNCLASSIFIED");
    }
}
