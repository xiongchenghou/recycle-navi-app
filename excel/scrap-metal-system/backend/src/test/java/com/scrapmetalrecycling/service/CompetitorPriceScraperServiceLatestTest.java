package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CompetitorPriceDTO;
import com.scrapmetalrecycling.entity.CompetitorPrice;
import com.scrapmetalrecycling.entity.CompetitorProductMapping;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.CompetitorPriceMapper;
import com.scrapmetalrecycling.mapper.CompetitorProductMappingMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 画面へ返す行（{@code getLatestAll} / {@code getLatestByCompetitor}）。
 *
 * <p>2026-08-29 の最終査読が見つけた 2 つの critical をここで固定する。</p>
 *
 * <p><b>① 画面用の 7 項目が一度も詰められていなかった。</b>
 * {@code comparable} / {@code failedGates} / {@code normalizedPrice} / {@code prefecture} /
 * {@code taxBasis} / {@code priceForm} / {@code sourceUpdatedAt} はすべて null のまま返っており、
 * 前端は {@code !row.comparable} で<b>全行を C 区（比較の根拠にならない）へ落とし</b>、
 * 上部の「比較サマリ」カード（A+B しか数えない）が丸ごと消え、
 * C 区を開くと {@code item.failedGates.length} で {@code TypeError} になっていた。</p>
 *
 * <p><b>② 対照が Java の静的定数から来ていた。</b> その表にはサンビームの行が 1 つも無い。
 * 新栄は全品 LOWER_BOUND（PRICE_FORM ゲートを通れない）、大畑は大阪府（REGION ゲートを
 * 通れない）なので、<b>実際にアラートになり得るのはサンビームだけ</b>——
 * その唯一の相手が画面では恒久的に「対応品目なし」だった。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("競合価格: 画面へ返す行（対照・ゲート判定の同一経路）")
class CompetitorPriceScraperServiceLatestTest {

    @Mock
    private CompetitorPriceMapper competitorPriceMapper;
    @Mock
    private ProductMapper productMapper;
    @Mock
    private CompetitorProductMappingMapper competitorProductMappingMapper;

    private CompetitorPriceScraperService newService() {
        // alertMapper と competitorDailyReportService は読み出し経路が一切触らない
        return new CompetitorPriceScraperService(
                competitorPriceMapper, productMapper, null,
                competitorProductMappingMapper, null, CompetitorSettingTestSupport.allOn());
    }

    private Product product(long id, String name, String unitPrice, String unit) {
        return Product.builder().id(id).name(name)
                .unitPrice(new BigDecimal(unitPrice)).unit(unit).build();
    }

    /** 6 ゲートを全部通れる形の 1 行（神奈川・税込・確定値・今日更新・kg） */
    private CompetitorPrice comparablePrice(String code, String rawName, String price) {
        return CompetitorPrice.builder()
                .id(101L)
                .competitorCode(code)
                .productName(rawName)
                .mappedProductName("旧い列の値（読まれないはず）")
                .price(new BigDecimal(price))
                .previousPrice(new BigDecimal("2000"))
                .normalizedPrice(new BigDecimal(price))
                .priceDate(LocalDate.now())
                .prefecture("神奈川県")
                .taxBasis("INCLUSIVE")
                .priceForm("EXACT")
                .sourceUpdatedAt(LocalDate.now())
                .unit("kg")
                .build();
    }

    private CompetitorProductMapping mapping(String code, String rawName, Long ourProductId, String status) {
        return CompetitorProductMapping.builder()
                .competitorCode(code)
                .competitorProductName(rawName)
                .ourProductId(ourProductId)
                .confirmationStatus(status)
                .build();
    }

    // ========================================================================
    // C1: 7 項目が詰まること
    // ========================================================================

    @Test
    @DisplayName("確認済み・全ゲート通過の行は 7 項目が全部詰まり、comparable=true / failedGates 空")
    void confirmed_row_carries_all_seven_fields() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null))
                .thenReturn(List.of(mapping("SUNBEAM", "1号銅", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll())
                .thenReturn(List.of(comparablePrice("SUNBEAM", "1号銅", "2050")));

        CompetitorPriceDTO dto = service.getLatestAll().get(0);

        assertThat(dto.getComparable()).isTrue();
        assertThat(dto.getFailedGates()).isEmpty();
        assertThat(dto.getNormalizedPrice()).isEqualByComparingTo("2050");
        assertThat(dto.getPrefecture()).isEqualTo("神奈川県");
        assertThat(dto.getTaxBasis()).isEqualTo("INCLUSIVE");
        assertThat(dto.getPriceForm()).isEqualTo("EXACT");
        assertThat(dto.getSourceUpdatedAt()).isEqualTo(LocalDate.now());

        // 既存項目も従来どおり
        assertThat(dto.getId()).isEqualTo(101L);
        assertThat(dto.getPriceDate()).isEqualTo(LocalDate.now());
        assertThat(dto.getMappedProductName()).isEqualTo("銅A");
        assertThat(dto.getOurProductId()).isEqualTo(7L);
        assertThat(dto.getOurPrice()).isEqualByComparingTo("1810");
        assertThat(dto.getPriceDiff()).isEqualByComparingTo("240");
        assertThat(dto.getPriceChange()).isEqualByComparingTo("50");
    }

    @Test
    @DisplayName("未確認の対照でも 5 項目は詰まる。落ちたゲートは MAPPING として名指しする")
    void unconfirmed_row_still_carries_the_row_facts_and_names_the_failed_gate() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null))
                .thenReturn(List.of(mapping("SUNBEAM", "1号銅", 7L, "UNCONFIRMED")));
        when(competitorPriceMapper.findLatestAll())
                .thenReturn(List.of(comparablePrice("SUNBEAM", "1号銅", "2050")));

        CompetitorPriceDTO dto = service.getLatestAll().get(0);

        assertThat(dto.getComparable()).isFalse();
        assertThat(dto.getFailedGates()).containsExactly("MAPPING");
        // 「なぜ比較できないか」を説明するのに要る事実は、比較できなくても出す
        assertThat(dto.getPrefecture()).isEqualTo("神奈川県");
        assertThat(dto.getTaxBasis()).isEqualTo("INCLUSIVE");
        assertThat(dto.getPriceForm()).isEqualTo("EXACT");
        assertThat(dto.getNormalizedPrice()).isEqualByComparingTo("2050");
        assertThat(dto.getSourceUpdatedAt()).isNotNull();
        // 未確認でも「どの自社品目の候補か」は見せる（画面の参考表示）
        assertThat(dto.getMappedProductName()).isEqualTo("銅A");
    }

    @Test
    @DisplayName("対照表に無い行でも failedGates は null にならない（前端が length で落ちない）")
    void unmapped_row_never_returns_null_failed_gates() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of());
        when(competitorProductMappingMapper.selectList(null)).thenReturn(List.of());
        when(competitorPriceMapper.findLatestAll())
                .thenReturn(List.of(comparablePrice("SUNBEAM", "謎の品目", "2050")));

        CompetitorPriceDTO dto = service.getLatestAll().get(0);

        assertThat(dto.getComparable()).isFalse();
        assertThat(dto.getFailedGates()).isNotNull().containsExactly("MAPPING");
        assertThat(dto.getMappedProductName()).isNull();
        assertThat(dto.getOurProductId()).isNull();
        assertThat(dto.getOurPrice()).isNull();
        assertThat(dto.getPriceDiff()).isNull();
    }

    @Test
    @DisplayName("「CONFIRMED なのに自社品目が無い」対照は未確認扱い —「比較できます」と嘘をつかない")
    void confirmed_mapping_without_a_target_product_is_not_comparable() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of());
        when(competitorProductMappingMapper.selectList(null))
                .thenReturn(List.of(mapping("SUNBEAM", "雑品(ブレーカー）", null, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll())
                .thenReturn(List.of(comparablePrice("SUNBEAM", "雑品(ブレーカー）", "300")));

        CompetitorPriceDTO dto = service.getLatestAll().get(0);

        assertThat(dto.getComparable()).isFalse();
        assertThat(dto.getFailedGates()).contains("MAPPING");
        assertThat(dto.getMappedProductName()).isNull();
    }

    @Test
    @DisplayName("落ちたゲートは行ごとに全部並べる（大阪府 + 下限表示 = REGION と PRICE_FORM）")
    void failed_gates_are_listed_per_row() {
        CompetitorPriceScraperService service = newService();
        CompetitorPrice p = comparablePrice("OHATA", "並銅(なみどう)", "2200");
        p.setPrefecture("大阪府");
        p.setPriceForm("LOWER_BOUND");

        when(productMapper.selectList(null)).thenReturn(List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null))
                .thenReturn(List.of(mapping("OHATA", "並銅(なみどう)", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestAll()).thenReturn(List.of(p));

        CompetitorPriceDTO dto = service.getLatestAll().get(0);

        assertThat(dto.getComparable()).isFalse();
        assertThat(dto.getFailedGates()).containsExactlyInAnyOrder("REGION", "PRICE_FORM");
    }

    @Test
    @DisplayName("getLatestByCompetitor も同じ経路 — 片方だけ直して食い違う形にしない")
    void by_competitor_uses_the_same_resolution() {
        CompetitorPriceScraperService service = newService();
        when(productMapper.selectList(null)).thenReturn(List.of(product(7L, "銅A", "1810", "kg")));
        when(competitorProductMappingMapper.selectList(null))
                .thenReturn(List.of(mapping("SUNBEAM", "1号銅", 7L, "CONFIRMED")));
        when(competitorPriceMapper.findLatestByCompetitor("SUNBEAM"))
                .thenReturn(List.of(comparablePrice("SUNBEAM", "1号銅", "2050")));

        CompetitorPriceDTO dto = service.getLatestByCompetitor("SUNBEAM").get(0);

        assertThat(dto.getComparable()).isTrue();
        assertThat(dto.getFailedGates()).isEmpty();
        assertThat(dto.getNormalizedPrice()).isEqualByComparingTo("2050");
        assertThat(dto.getMappedProductName()).isEqualTo("銅A");
        assertThat(dto.getOurProductId()).isEqualTo(7L);
    }

    // ========================================================================
    // C2: 対照は DB だけが決める
    // ========================================================================

    @Nested
    @DisplayName("対照の権威は competitor_product_mappings（Java の静的定数ではない）")
    class MappingAuthority {

        @Test
        @DisplayName("サンビームの行にも自社品目と自社価格が付く（旧 Java 定数には 1 行も無かった相手）")
        void sunbeam_rows_get_a_real_our_product() {
            CompetitorPriceScraperService service = newService();
            when(productMapper.selectList(null)).thenReturn(List.of(product(41L, "雑線A", "600", "kg")));
            when(competitorProductMappingMapper.selectList(null))
                    .thenReturn(List.of(mapping("SUNBEAM", "雑線A", 41L, "CONFIRMED")));
            when(competitorPriceMapper.findLatestAll())
                    .thenReturn(List.of(comparablePrice("SUNBEAM", "雑線A", "709")));

            CompetitorPriceDTO dto = service.getLatestAll().get(0);

            assertThat(dto.getMappedProductName()).isEqualTo("雑線A");
            assertThat(dto.getOurProductId()).isEqualTo(41L);
            assertThat(dto.getOurPrice()).isEqualByComparingTo("600");
            assertThat(dto.getComparable()).isTrue();
        }

        @Test
        @DisplayName("行に控えてある mapped_product_name 列は読まない（対照表が唯一の権威）")
        void stale_snapshot_column_is_not_trusted() {
            CompetitorPriceScraperService service = newService();
            CompetitorPrice p = comparablePrice("OHATA", "タイヤ付アルミホイール小(リム径15インチ未満)", "500");
            p.setMappedProductName("アルミホイール");   // 旧 Java 定数が曖昧一致で書いた値

            when(productMapper.selectList(null)).thenReturn(List.of(product(9L, "アルミホイール", "180", "kg")));
            // オーナーは「対応先を確定できない」と裁定した（V65 t1）——自社品目は付けない
            when(competitorProductMappingMapper.selectList(null)).thenReturn(List.of(
                    mapping("OHATA", "タイヤ付アルミホイール小(リム径15インチ未満)", null, "NOT_APPLICABLE")));
            when(competitorPriceMapper.findLatestAll()).thenReturn(List.of(p));

            CompetitorPriceDTO dto = service.getLatestAll().get(0);

            assertThat(dto.getMappedProductName()).isNull();
            assertThat(dto.getOurPrice()).isNull();
            assertThat(dto.getComparable()).isFalse();
        }

        @Test
        @DisplayName("対照表の引き当ては完全一致だけ — 曖昧一致で勝手な対応を生やさない")
        void mapping_lookup_is_exact_not_fuzzy() {
            CompetitorPriceScraperService service = newService();
            when(productMapper.selectList(null)).thenReturn(List.of(product(34L, "真鍮A（付物無）", "800", "kg")));
            // 対照表にあるのは「真鍮」。今日取れたのは「真鍮コイン(メダル)」——
            // 含む・含まれるで寄せると、人が確認していない対応が黙って生まれる
            when(competitorProductMappingMapper.selectList(null))
                    .thenReturn(List.of(mapping("SUNBEAM", "真鍮", 34L, "CONFIRMED")));
            when(competitorPriceMapper.findLatestAll())
                    .thenReturn(List.of(comparablePrice("SUNBEAM", "真鍮コイン(メダル)", "700")));

            CompetitorPriceDTO dto = service.getLatestAll().get(0);

            assertThat(dto.getMappedProductName()).isNull();
            assertThat(dto.getComparable()).isFalse();
        }
    }

    // ========================================================================
    // C2: ズレ検知も 3 社すべてを見る
    // ========================================================================

    @Nested
    @DisplayName("対照表のズレ検知（driftFor）")
    class DriftCoverage {

        private CompetitorPriceScraperService.MappingIndex indexWithSunbeam(
                CompetitorPriceScraperService service) {
            when(productMapper.selectList(null)).thenReturn(List.of(
                    product(41L, "雑線A", "600", "kg"),
                    product(1L, "鉄くず", "43", "kg")));
            when(competitorProductMappingMapper.selectList(null)).thenReturn(List.of(
                    mapping("SUNBEAM", "雑線A", 41L, "CONFIRMED"),
                    mapping("SUNBEAM", "鉄くず", 1L, "CONFIRMED"),
                    mapping("SUNBEAM", "超硬", null, "NOT_APPLICABLE")));
            return service.loadMappingIndex();
        }

        @Test
        @DisplayName("サンビームも対象になる（旧実装は静的定数が空なので黙って戻っていた）")
        void sunbeam_is_now_watched() {
            CompetitorPriceScraperService service = newService();
            var index = indexWithSunbeam(service);

            assertThat(service.mappingTableFor("SUNBEAM", index))
                    .containsEntry("雑線A", "雑線A")
                    .containsEntry("鉄くず", "鉄くず")
                    .containsEntry("超硬", null);   // 対応なし明示は値 null

            // 相手が「雑線A」を「雑電線A」へ改名した日: 対照は黙って切れるので、数えて出す
            var drift = service.driftFor("SUNBEAM", List.of("鉄くず", "雑電線A"), index);

            assertThat(drift.hasDrift()).isTrue();
            assertThat(drift.mappedButNotScraped()).contains("雑線A");
            assertThat(drift.scrapedButUnmapped()).contains("雑電線A");
        }

        @Test
        @DisplayName("対応なし明示（超硬）が今日も出ているだけでは鳴らさない")
        void deliberately_unmapped_names_stay_silent() {
            CompetitorPriceScraperService service = newService();
            var index = indexWithSunbeam(service);

            var drift = service.driftFor("SUNBEAM", List.of("雑線A", "鉄くず", "超硬"), index);

            assertThat(drift.hasDrift()).isFalse();
        }

        @Test
        @DisplayName("対照表に 1 行も無い相手は対象外（毎日「全部知らない品名です」と鳴らさない）")
        void competitor_without_any_mapping_row_is_skipped() {
            CompetitorPriceScraperService service = newService();
            var index = indexWithSunbeam(service);

            var drift = service.driftFor("SHINEI", List.of("鉄くず", "1号銅"), index);

            assertThat(drift.hasDrift()).isFalse();
        }
    }
}
