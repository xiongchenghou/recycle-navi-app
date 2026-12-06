package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ProductCreateRequest;
import com.scrapmetalrecycling.dto.ProductDTO;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.mapper.FavoriteProductMapper;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 品目マスタ・ガバナンステスト（F4 Part1）
 *
 * - 自動登録品目のレビュー導線（一覧・承認）
 * - 名称変更の監査痕跡（PriceHistory に RENAME 行）
 * - category / category_id の同期（ProductService が単一の書き手）
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductService マスタガバナンス（F4）")
class ProductServiceGovernanceTest {

    @Mock private ProductMapper productMapper;
    @Mock private ProductCategoryMapper categoryMapper;
    @Mock private PriceHistoryMapper priceHistoryMapper;
    @Mock private MarketPriceMapper marketPriceMapper;
    @Mock private FavoriteProductMapper favoriteProductMapper;
    /** V44: 公開価格に紐づく商品の物理削除ガード */
    @Mock private com.scrapmetalrecycling.mapper.ControlledProductMapper controlledProductMapper;
    /** V44: 改価の入口は Excel 紧急モードの門（423）を通る。ここでは通す側に固定する */
    @Mock private PriceWriteGateService priceWriteGate;
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbc;

    @InjectMocks private ProductService service;

    private Product product(Long id, String name) {
        return Product.builder()
                .id(id).name(name)
                .unitPrice(new BigDecimal("100"))
                .dustRate(new BigDecimal("5"))
                .category("鉄類")
                .build();
    }

    private PriceHistory capturedHistory() {
        ArgumentCaptor<PriceHistory> captor = ArgumentCaptor.forClass(PriceHistory.class);
        verify(priceHistoryMapper).insert(captor.capture());
        return captor.getValue();
    }

    private Product capturedUpdate() {
        ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
        verify(productMapper).updateById(captor.capture());
        return captor.getValue();
    }

    /**
     * 最後に書き戻された姿。
     *
     * <p>「直しながら承認」は書き戻しが 2 回になる（update() が項目を反映して 1 回、
     * そのあと auto_created を落として 1 回）。監査の実装を二重に持たないために
     * update() をそのまま通しているので、回数ではなく<b>最終状態</b>を見る。</p>
     */
    private Product lastCapturedUpdate() {
        ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
        verify(productMapper, atLeastOnce()).updateById(captor.capture());
        return captor.getValue();
    }

    // ================================================================
    // 1a: 自動登録品目のレビュー導線
    // ================================================================

    @Nested
    @DisplayName("自動登録品目のレビュー")
    class AutoCreatedReview {

        @Test
        @DisplayName("レビュー待ち一覧は auto_created の品目を出所伝票番号つきで返す")
        void listsAutoCreatedWithOriginSlipNo() {
            Product ghost = product(9L, "鉄クヅ");   // 「鉄クズ」の打ち間違い
            ghost.setAutoCreated(true);
            ghost.setCreatedFromSlipNo(38901);
            ghost.setCategory("未分類");
            when(productMapper.findAutoCreated()).thenReturn(List.of(ghost));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            List<ProductDTO> result = service.getAutoCreated();

            assertThat(result).hasSize(1);
            assertThat(result.get(0).getName()).isEqualTo("鉄クヅ");
            assertThat(result.get(0).getAutoCreated()).isTrue();
            assertThat(result.get(0).getCreatedFromSlipNo()).isEqualTo(38901);
            assertThat(result.get(0).getCategory()).isEqualTo("未分類");
        }

        @Test
        @DisplayName("そのまま承認すると auto_created だけが落ちる（名称・分類・単価は触らない）")
        void confirmClearsFlagOnly() {
            Product ghost = product(9L, "特殊鋼");
            ghost.setAutoCreated(true);
            ghost.setCreatedFromSlipNo(38901);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO result = service.confirmAutoCreated(9L, null, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getAutoCreated()).isFalse();
            assertThat(saved.getName()).isEqualTo("特殊鋼");
            assertThat(saved.getCategory()).isEqualTo("鉄類");
            assertThat(saved.getUnitPrice()).isEqualByComparingTo("100");
            // 出所の伝票番号は消さない（後から「どこで混入したか」を辿れる）
            assertThat(saved.getCreatedFromSlipNo()).isEqualTo(38901);
            assertThat(result.getAutoCreated()).isFalse();
        }

        @Test
        @DisplayName("そのままの承認は価格履歴を書かない（値動きではない）")
        void confirmDoesNotWritePriceHistory() {
            Product ghost = product(9L, "特殊鋼");
            ghost.setAutoCreated(true);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            service.confirmAutoCreated(9L, null, "田中");

            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("空の patch は「そのまま承認」と同じ（誤って {} を送っても直したことにならない）")
        void confirmWithEmptyPatchIsSameAsPlainConfirm() {
            Product ghost = product(9L, "特殊鋼");
            ghost.setAutoCreated(true);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            service.confirmAutoCreated(9L, new ProductDTO(), "田中");

            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
            assertThat(capturedUpdate().getName()).isEqualTo("特殊鋼");
        }

        @Test
        @DisplayName("既存品目と同じ名前へ直そうとしたら、読める理由で断る（500 にしない）")
        void confirmRejectsRenameToExistingName() {
            // この帯の最頻ケース。自動作成された品目はほとんどが既存品目の別表記
            // （鉄クヅ / 鉄クズ）なので、「正しい名前に直す」＝既存名に一致させる、になりやすい。
            // products.name は UNIQUE なので、素通しすると DB 例外がそのまま 500 になって
            // 画面には理由の分からない失敗しか出ない
            Product ghost = product(9L, "鉄クヅ");
            ghost.setAutoCreated(true);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            Product existing = product(3L, "鉄クズ");
            when(productMapper.selectOne(any())).thenReturn(existing);

            ProductDTO patch = new ProductDTO();
            patch.setName("鉄クズ");

            assertThatThrownBy(() -> service.confirmAutoCreated(9L, patch, "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("鉄クズ")
                    .hasMessageContaining("既に別の品目");

            // 断ったのだから、承認も改名も起きていない
            verify(productMapper, never()).updateById(any(Product.class));
            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("直しながら承認できる — 名称と分類を直した上で auto_created が落ちる")
        void confirmAppliesPatchThenClearsFlag() {
            // 伝票入力の打ち間違いで生えた幽霊品目を、その場で正しい名前と分類に直す
            Product ghost = product(9L, "鉄クヅ");
            ghost.setAutoCreated(true);
            ghost.setCategory("未分類");
            ghost.setCreatedFromSlipNo(38901);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO patch = new ProductDTO();
            patch.setName("鉄クズ");
            patch.setCategory("鉄類");

            ProductDTO result = service.confirmAutoCreated(9L, patch, "田中");

            Product saved = lastCapturedUpdate();
            assertThat(saved.getName()).isEqualTo("鉄クズ");
            assertThat(saved.getCategory()).isEqualTo("鉄類");
            // 直したうえで、もう一度「承認」を押しに戻らなくてよい
            assertThat(saved.getAutoCreated()).isFalse();
            assertThat(saved.getCreatedFromSlipNo()).isEqualTo(38901);
            assertThat(result.getAutoCreated()).isFalse();
        }

        @Test
        @DisplayName("直しながらの承認でも改名の痕跡は残る（監査は update と同じ経路を通す）")
        void confirmWithRenameStillWritesRenameHistory() {
            Product ghost = product(9L, "鉄クヅ");
            ghost.setAutoCreated(true);
            when(productMapper.selectById(9L)).thenReturn(ghost);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO patch = new ProductDTO();
            patch.setName("鉄クズ");

            service.confirmAutoCreated(9L, patch, "田中");

            ArgumentCaptor<PriceHistory> captor = ArgumentCaptor.forClass(PriceHistory.class);
            verify(priceHistoryMapper).insert(captor.capture());
            assertThat(captor.getValue().getChangeType()).isEqualTo("RENAME");
            assertThat(captor.getValue().getChangeReason()).contains("鉄クヅ").contains("鉄クズ");
            assertThat(captor.getValue().getOperatorName()).isEqualTo("田中");
        }

        @Test
        @DisplayName("手動作成の品目には自動登録の印が付かない")
        void manualCreateIsNotFlagged() {
            ProductCreateRequest req = new ProductCreateRequest();
            req.setName("銅一号");
            req.setUnitPrice(new BigDecimal("1200"));
            req.setCategory("銅類");
            when(productMapper.selectCount(any())).thenReturn(0L);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            service.create(req);

            ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
            verify(productMapper).insert(captor.capture());
            assertThat(captor.getValue().getAutoCreated()).isFalse();
            assertThat(captor.getValue().getCreatedFromSlipNo()).isNull();
        }
    }

    // ================================================================
    // 1b: 名称変更の監査痕跡
    // ================================================================

    @Nested
    @DisplayName("名称変更の監査")
    class RenameAudit {

        @Test
        @DisplayName("改名すると RENAME の監査行が旧名→新名つきで残る")
        void renameWritesAuditTrace() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄スクラップ");
            service.update(1L, dto, "田中");

            PriceHistory audit = capturedHistory();
            assertThat(audit.getChangeType()).isEqualTo("RENAME");
            assertThat(audit.getChangeReason()).isEqualTo("名称変更: 鉄クズ → 鉄スクラップ");
            assertThat(audit.getProductId()).isEqualTo(1L);
            assertThat(audit.getOperatorName()).isEqualTo("田中");
            // 改名は値動きではないので、単価・ダスト率は変化なしとして記録する
            assertThat(audit.getOldPrice()).isEqualByComparingTo(audit.getNewPrice());
            assertThat(audit.getOldDustRate()).isEqualByComparingTo(audit.getNewDustRate());
        }

        @Test
        @DisplayName("同名での更新は監査行を書かない")
        void sameNameWritesNothing() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄クズ");
            service.update(1L, dto, "田中");

            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("名称未指定の部分更新は監査行を書かない")
        void nameOmittedWritesNothing() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setSortOrder(50);
            service.update(1L, dto, "田中");

            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }
    }

    // ================================================================
    // 1c: 品目更新に権限ゲートは無い（2026-07-31 オーナー決定で改名制限を撤廃）
    //
    //   以前（V12/F4）は名称変更だけ ADMIN 限定だった。品目名の打ち間違いを
    //   直せるのが管理者だけでは現場が止まるため、制限そのものを撤廃した。
    //   ここで固定するのは「誰でも改名できる」ことと
    //   「それでも RENAME 監査行は必ず書かれる」ことの両方。
    // ================================================================

    @Nested
    @DisplayName("品目更新に権限ゲートは無い（改名も含めて誰でもできる・監査は残る）")
    class UpdatePermissionByOperation {

        @Test
        @DisplayName("一般操作員でも単価は変更できる（伝票入力のインライン編集は日常業務）")
        void operatorCanChangeUnitPrice() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new BigDecimal("120"));
            ProductDTO result = service.update(1L, dto, "田中");

            assertThat(result.getUnitPrice()).isEqualByComparingTo("120");
            assertThat(capturedUpdate().getUnitPrice()).isEqualByComparingTo("120");
        }

        @Test
        @DisplayName("一般操作員の単価変更でも価格履歴は残る（監査は権限に関係なく書く）")
        void operatorPriceChangeStillAudited() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new BigDecimal("120"));
            service.update(1L, dto, "田中");

            PriceHistory audit = capturedHistory();
            assertThat(audit.getChangeType()).isEqualTo("MANUAL");
            assertThat(audit.getOldPrice()).isEqualByComparingTo("100");
            assertThat(audit.getNewPrice()).isEqualByComparingTo("120");
            assertThat(audit.getOperatorName()).isEqualTo("田中");
        }

        @Test
        @DisplayName("改価に理由を添えられる — 競合追随の根拠を履歴に残す")
        void priceChangeCarriesReason() {
            // 一括調整には元から理由欄が在ったのに単品には無く、履歴に数字だけが並んで
            // 「なぜ動かしたのか」が後から分からなかった。競合価格の画面から追随するときに要る
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new BigDecimal("120"));
            dto.setChangeReason("大畑商事 真鍮/黄銅 ¥1,450 追随");
            service.update(1L, dto, "田中");

            assertThat(capturedHistory().getChangeReason()).isEqualTo("大畑商事 真鍮/黄銅 ¥1,450 追随");
        }

        @Test
        @DisplayName("理由を送らなければ従来どおり null（無理に埋めない）")
        void priceChangeWithoutReasonStaysNull() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new BigDecimal("120"));
            service.update(1L, dto, "田中");

            assertThat(capturedHistory().getChangeReason()).isNull();
        }

        @Test
        @DisplayName("一般操作員はダスト率・分類・並び順も変更できる")
        void operatorCanChangeOtherFields() {
            Product p = product(1L, "鉄クズ");
            when(productMapper.selectById(1L)).thenReturn(p);
            when(categoryMapper.selectOne(any())).thenReturn(
                    ProductCategory.builder().id(3L).name("銅類").build());
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setDustRate(new BigDecimal("8"));
            dto.setCategory("銅類");
            dto.setSortOrder(70);
            service.update(1L, dto, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getDustRate()).isEqualByComparingTo("8");
            assertThat(saved.getCategory()).isEqualTo("銅類");
            assertThat(saved.getSortOrder()).isEqualTo(70);
        }

        @Test
        @DisplayName("一般操作員も改名できる（403 にしない）— かつ RENAME 監査行は残る")
        void anyOperatorCanRenameAndItIsStillAudited() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クヅ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄クズ");
            ProductDTO result = service.update(1L, dto, "田中");

            // 1) 改名そのものが通る
            assertThat(result.getName()).isEqualTo("鉄クズ");
            assertThat(capturedUpdate().getName()).isEqualTo("鉄クズ");

            // 2) 権限ゲートを外しても痕跡は必ず書く（誰がいつ何を何に変えたか）
            PriceHistory audit = capturedHistory();
            assertThat(audit.getChangeType()).isEqualTo("RENAME");
            assertThat(audit.getChangeReason()).isEqualTo("名称変更: 鉄クヅ → 鉄クズ");
            assertThat(audit.getOperatorName()).isEqualTo("田中");
        }

        @Test
        @DisplayName("操作者名が分からない経路でも改名は通る（監査行は operator=null で残す）")
        void renameWorksWithoutOperatorName() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄スクラップ");
            service.update(1L, dto);   // 2引数版（operatorName 無し）

            assertThat(capturedUpdate().getName()).isEqualTo("鉄スクラップ");
            PriceHistory audit = capturedHistory();
            assertThat(audit.getChangeType()).isEqualTo("RENAME");
            assertThat(audit.getOperatorName()).isNull();
        }

        @Test
        @DisplayName("改名と単価変更を同時に行える（RENAME → MANUAL の2行）")
        void renameAndRepriceTogether() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄スクラップ");
            dto.setUnitPrice(new BigDecimal("150"));
            service.update(1L, dto, "管理者");

            ArgumentCaptor<PriceHistory> captor = ArgumentCaptor.forClass(PriceHistory.class);
            verify(priceHistoryMapper, times(2)).insert(captor.capture());
            assertThat(captor.getAllValues()).extracting(PriceHistory::getChangeType)
                    .containsExactly("RENAME", "MANUAL");

            Product saved = capturedUpdate();
            assertThat(saved.getName()).isEqualTo("鉄スクラップ");
            assertThat(saved.getUnitPrice()).isEqualByComparingTo("150");
        }

        @Test
        @DisplayName("同名を送っただけの更新は改名ではない（監査行を書かない）")
        void sameNameIsNotARename() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setName("鉄クズ");
            dto.setUnitPrice(new BigDecimal("110"));
            service.update(1L, dto, "田中");

            assertThat(capturedUpdate().getUnitPrice()).isEqualByComparingTo("110");
            ArgumentCaptor<PriceHistory> captor = ArgumentCaptor.forClass(PriceHistory.class);
            verify(priceHistoryMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getChangeType()).isEqualTo("MANUAL");
        }
    }

    // ================================================================
    // 1e: 作成日（V12/F4）
    // ================================================================

    @Nested
    @DisplayName("品目の作成日")
    class CreatedAt {

        @Test
        @DisplayName("DTO は作成日を載せる（レビュー画面の「作成日」欄）")
        void dtoCarriesCreatedAt() {
            Product ghost = product(9L, "鉄クヅ");
            ghost.setAutoCreated(true);
            ghost.setCreatedAt(LocalDateTime.of(2026, 7, 30, 14, 5));
            when(productMapper.findAutoCreated()).thenReturn(List.of(ghost));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            List<ProductDTO> result = service.getAutoCreated();

            assertThat(result.get(0).getCreatedAt())
                    .isEqualTo(LocalDateTime.of(2026, 7, 30, 14, 5));
        }

        @Test
        @DisplayName("V12 以前の品目は作成日が無い（null をそのまま返す・でっち上げない）")
        void legacyProductHasNullCreatedAt() {
            Product legacy = product(1L, "鉄クズ");
            when(productMapper.selectById(1L)).thenReturn(legacy);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            assertThat(service.getById(1L).getCreatedAt()).isNull();
        }

        @Test
        @DisplayName("手動作成の品目には作成日が入る")
        void manualCreateStampsCreatedAt() {
            ProductCreateRequest req = new ProductCreateRequest();
            req.setName("銅一号");
            req.setUnitPrice(new BigDecimal("1200"));
            req.setCategory("銅類");
            when(productMapper.selectCount(any())).thenReturn(0L);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            service.create(req);

            ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
            verify(productMapper).insert(captor.capture());
            assertThat(captor.getValue().getCreatedAt()).isNotNull();
        }
    }

    // ================================================================
    // 1d: category / category_id の同期
    // ================================================================

    @Nested
    @DisplayName("category と category_id の同期")
    class CategorySync {

        private ProductCategory cat(Long id, String name) {
            return ProductCategory.builder().id(id).name(name).build();
        }

        @Test
        @DisplayName("categoryId 指定時は分類名も ID 側に合わせる（IDが正）")
        void categoryIdWins() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(categoryMapper.selectById(7L)).thenReturn(cat(7L, "非鉄類"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategoryId(7L);
            dto.setCategory("いい加減な名前");   // ID と食い違う名前は採用しない
            service.update(1L, dto, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategoryId()).isEqualTo(7L);
            assertThat(saved.getCategory()).isEqualTo("非鉄類");
        }

        @Test
        @DisplayName("🔴 ★ の箱の名前は分類にしない: 保存は通り、分類は今のまま")
        void pinnedGroupNameIsNotACategory() {
            Product existing = product(1L, "鉄クズ");
            existing.setCategory("鉄類");
            when(productMapper.selectById(1L)).thenReturn(existing);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategory("★お気に入り");
            service.update(1L, dto, "田中");

            assertThat(capturedUpdate().getCategory()).isEqualTo("鉄類");
        }

        @Test
        @DisplayName("分類名のみ指定 + 同名の分類が存在 → categoryId が付く")
        void categoryNameResolvesId() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(categoryMapper.selectOne(any())).thenReturn(cat(3L, "銅類"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategory("銅類");
            service.update(1L, dto, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategory()).isEqualTo("銅類");
            assertThat(saved.getCategoryId()).isEqualTo(3L);
        }

        @Test
        @DisplayName("分類名のみ指定 + 同名の分類が無い → categoryId は null（推測しない・分類を作らない）")
        void unknownCategoryNameLeavesIdNull() {
            Product p = product(1L, "鉄クズ");
            p.setCategoryId(99L);   // 前の値が残っていても引きずらない
            when(productMapper.selectById(1L)).thenReturn(p);
            when(categoryMapper.selectOne(any())).thenReturn(null);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategory("まだ存在しない分類");
            service.update(1L, dto, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategory()).isEqualTo("まだ存在しない分類");
            assertThat(saved.getCategoryId()).isNull();
            verify(categoryMapper, never()).insert(any(ProductCategory.class));
        }

        @Test
        @DisplayName("実在しない categoryId は採用しない（幽霊参照を作らない）")
        void nonexistentCategoryIdRejected() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(categoryMapper.selectById(404L)).thenReturn(null);
            when(categoryMapper.selectOne(any())).thenReturn(null);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategoryId(404L);
            service.update(1L, dto, "田中");

            assertThat(capturedUpdate().getCategoryId()).isNull();
        }

        @Test
        @DisplayName("分類に触れない更新は category / category_id を書き換えない")
        void untouchedWhenNotSpecified() {
            Product p = product(1L, "鉄クズ");
            p.setCategoryId(3L);
            when(productMapper.selectById(1L)).thenReturn(p);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setSortOrder(20);
            service.update(1L, dto, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategory()).isEqualTo("鉄類");
            assertThat(saved.getCategoryId()).isEqualTo(3L);
        }

        @Test
        @DisplayName("一括分類移動も同じ解決規則を通る")
        void batchMoveUsesSameRule() {
            when(productMapper.selectById(1L)).thenReturn(product(1L, "鉄クズ"));
            when(categoryMapper.selectById(7L)).thenReturn(cat(7L, "非鉄類"));

            service.batchMoveCategory(List.of(1L), "食い違う名前", 7L, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategoryId()).isEqualTo(7L);
            assertThat(saved.getCategory()).isEqualTo("非鉄類");
        }
    }

    // ================================================================
    // 1e: 分類変更の監査（このシステムで唯一、痕跡が残っていなかったマスタ変更）
    // ================================================================

    @Nested
    @DisplayName("分類変更の監査")
    class CategoryAudit {

        private ProductCategory cat(Long id, String name) {
            return ProductCategory.builder().id(id).name(name).build();
        }

        @Test
        @DisplayName("分類を変えると誰がどこからどこへ移したかが残る")
        void categoryChangeLeavesTrace() {
            Product p = product(1L, "鉄クズ");   // 既定の分類は 鉄類
            when(productMapper.selectById(1L)).thenReturn(p);
            when(categoryMapper.selectById(7L)).thenReturn(cat(7L, "非鉄類"));
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategoryId(7L);
            service.update(1L, dto, "田中");

            PriceHistory h = capturedHistory();
            assertThat(h.getChangeType()).isEqualTo("CATEGORY");
            assertThat(h.getChangeReason()).contains("鉄類").contains("非鉄類");
            assertThat(h.getOperatorName()).isEqualTo("田中");
            // 値動きではないので価格は動かさない（RENAME 行と同じ形）
            assertThat(h.getOldPrice()).isEqualByComparingTo(h.getNewPrice());
        }

        @Test
        @DisplayName("同じ分類を指定し直しただけなら痕跡は残さない")
        void sameCategoryWritesNothing() {
            Product p = product(1L, "鉄クズ");
            when(productMapper.selectById(1L)).thenReturn(p);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());

            ProductDTO dto = new ProductDTO();
            dto.setCategory("鉄類");           // いまと同じ
            service.update(1L, dto, "田中");

            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("一括移動でも 1 件ごとに痕跡が残る")
        void batchMoveLeavesTracePerProduct() {
            Product a = product(1L, "鉄クズ");
            Product b = product(2L, "銅線");
            when(productMapper.selectById(1L)).thenReturn(a);
            when(productMapper.selectById(2L)).thenReturn(b);
            when(categoryMapper.selectById(7L)).thenReturn(cat(7L, "非鉄類"));

            service.batchMoveCategory(List.of(1L, 2L), "非鉄類", 7L, "田中");

            verify(priceHistoryMapper, times(2)).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("🔴 移動先の分類が存在しなければ 400（IllegalArgumentException）。1 件も動かさず、痕跡も残さない")
        void unknownTargetCategoryIsRejectedBeforeAnyChange() {
            when(categoryMapper.selectById(404L)).thenReturn(null);
            when(categoryMapper.selectOne(any())).thenReturn(null);

            assertThatThrownBy(() -> service.batchMoveCategory(List.of(1L, 2L), "存在しない類", 404L, "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("存在しない類");

            verify(productMapper, never()).updateById(any(Product.class));
            verify(priceHistoryMapper, never()).insert(any(PriceHistory.class));
        }

        @Test
        @DisplayName("id が無くても、名前が分類マスタに実在すればその行へ（category_id も必ず入る＝null に倒さない）")
        void nameOnlyResolvesToRealCategoryAndAlwaysSetsId() {
            Product a = product(1L, "鉄クズ");
            when(productMapper.selectById(1L)).thenReturn(a);
            when(categoryMapper.selectOne(any())).thenReturn(cat(9L, "非鉄類"));

            service.batchMoveCategory(List.of(1L), "非鉄類", null, "田中");

            Product saved = capturedUpdate();
            assertThat(saved.getCategoryId()).isEqualTo(9L);
            assertThat(saved.getCategory()).isEqualTo("非鉄類");
        }
    }

    @Nested
    @DisplayName("税務材質既定の監査")
    class TaxMaterialAudit {

        @Test
        @DisplayName("既定を変更すると理由と操作員を同一トランザクションの監査へ渡す")
        void changeRequiresAndAuditsReason() {
            Product p = product(1L, "ピカ銅");
            p.setTaxMaterialClassification("UNCLASSIFIED");
            when(productMapper.selectById(1L)).thenReturn(p);
            when(marketPriceMapper.findLatestAll()).thenReturn(List.of());
            ProductDTO dto = new ProductDTO();
            dto.setTaxMaterialClassification("COPPER_BASED");
            dto.setTaxMaterialChangeReason("銅を主成分とする品目のため");

            ProductDTO saved = service.update(1L, dto, "田中");

            assertThat(saved.getTaxMaterialClassification()).isEqualTo("COPPER_BASED");
            verify(jdbc).update(
                    org.mockito.ArgumentMatchers.contains("product_tax_material_audit"),
                    org.mockito.ArgumentMatchers.eq(1L),
                    org.mockito.ArgumentMatchers.eq("UNCLASSIFIED"),
                    org.mockito.ArgumentMatchers.eq("COPPER_BASED"),
                    org.mockito.ArgumentMatchers.eq("銅を主成分とする品目のため"),
                    org.mockito.ArgumentMatchers.eq("田中"));
        }

        @Test
        @DisplayName("理由なしの変更は品目も監査も書かない")
        void changeWithoutReasonIsRejected() {
            Product p = product(1L, "ピカ銅");
            p.setTaxMaterialClassification("UNCLASSIFIED");
            when(productMapper.selectById(1L)).thenReturn(p);
            ProductDTO dto = new ProductDTO();
            dto.setTaxMaterialClassification("COPPER_BASED");

            assertThatThrownBy(() -> service.update(1L, dto, "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("理由");
            verify(productMapper, never()).updateById(any(Product.class));
            verify(jdbc, never()).update(
                    org.mockito.ArgumentMatchers.anyString(),
                    org.mockito.ArgumentMatchers.<Object[]>any());
        }
    }
}
