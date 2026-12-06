package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 顧客管理画面の検索経路における旧名・旧車号の解決（F4 追補）
 *
 * <p><strong>なぜこのテストが要るのか。</strong> 統合ウィザードは操作員に
 * 「旧顧客名・旧車番でも統合先が検索できます」と約束する。ところが以前の修正は
 * {@code GET /customers/search?q=} が通る {@code searchByNamePaged / countByName}
 * だけを配線しており、<strong>顧客管理画面が実際に叩く経路ではなかった</strong>。
 * 画面は {@code customerApi.advancedSearchPaged} → {@code ?name=&page=} を送るため
 * {@code advancedSearchPaged} に落ちる。そこは未配線で、旧名検索は0件だった。</p>
 *
 * <p>ここでは <strong>名前または車号を受け取る全ブランチ</strong>を1経路1テストで
 * 押さえる。{@code ?q=} 経路は {@link CustomerServiceMergeSearchTest} が担当。</p>
 *
 * <p><strong>フィルタ併用の契約</strong>: 旧識別子ヒットも
 * region / plateClass / plateKana / 期間 のフィルタを<strong>統合先の現在値</strong>で
 * 満たさなければ返さない。フィルタを掛けたのにそれを破る行が出るほうが操作員を驚かせる。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CustomerService 顧客管理画面の検索と旧識別子（F4 追補）")
class CustomerServiceAdvancedSearchMergeTest {

    /**
     * Mockito だけで動くので、Spring を起こした別の試験が先に走らないと LambdaQueryWrapper が
     * 「can not find lambda cache [Customer]」で落ちる（単独で走らせると 9 件 error・2026-11-20 CI で実際に撞いた）。
     * {@link CustomerPhotoClearTest} と同じく自分で表の情報を作る。
     */
    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Customer.class);
    }

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    /** Phase 0（vehicle-plate-customer-matching）: 未スタブなら空 List/Map を返すので既存期待値に影響しない */
    @Mock private com.scrapmetalrecycling.mapper.CustomerHistoryMapper customerHistoryMapper;

    @InjectMocks private CustomerService customerService;

    /** 実際に再現した事例: 「山田運輸(旧)」(車番3456) を「山田運輸株式会社」(id 7257) に統合 */
    private static final Long TARGET_ID = 7257L;
    private static final String TARGET_NAME = "山田運輸株式会社";
    private static final String FORMER_NAME = "山田運輸(旧)";
    private static final String FORMER_PLATE = "3456";

    private Customer customer(Long id, String name, String plateNo) {
        return Customer.builder()
                .id(id).name(name).plateNo(plateNo).region("北区")
                .plateClass("300").plateKana("あ")
                .lastTransactionAt(LocalDateTime.of(2026, 6, 1, 10, 0))
                .build();
    }

    private Customer target() {
        return customer(TARGET_ID, TARGET_NAME, "7890");
    }

    private CustomerFormerIdentity formerIdentity() {
        return CustomerFormerIdentity.builder()
                .id(1L).customerId(TARGET_ID)
                .formerName(FORMER_NAME).formerPlateNo(FORMER_PLATE).formerRegion("北区")
                .sourceCustomerId(99L)
                .build();
    }

    /** MyBatis Plus の selectPage をページ結果に見立てる（total は直接ヒット数） */
    @SuppressWarnings("unchecked")
    private void directPage(List<Customer> records, long total) {
        when(customerMapper.selectPage(any(), any())).thenAnswer(inv -> {
            IPage<Customer> p = inv.getArgument(0);
            p.setRecords(records);
            p.setTotal(total);
            return p;
        });
    }

    /** 旧識別子ヒットの生存判定に使う selectList（フィルタ通過IDを返す） */
    private void gateReturns(Customer... survivors) {
        when(customerMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(new ArrayList<>(List.of(survivors)));
    }

    private CustomerDTO onlyHit(List<CustomerDTO> results) {
        assertThat(results).hasSize(1);
        return results.get(0);
    }

    private void assertResolvedToTarget(CustomerDTO hit) {
        assertThat(hit.getId()).isEqualTo(TARGET_ID);
        assertThat(hit.getName()).isEqualTo(TARGET_NAME);          // 現在の名前で返る
        assertThat(hit.getMatchedFormerIdentity()).isTrue();
        assertThat(hit.getFormerName()).isEqualTo(FORMER_NAME);
        assertThat(hit.getFormerPlateNo()).isEqualTo(FORMER_PLATE);
    }

    // ================================================================
    // ブランチ1: advancedSearchPaged — 顧客管理画面が実際に叩く経路
    // GET /customers/search?name=&page=&size=
    // ================================================================

    @Nested
    @DisplayName("advancedSearchPaged（顧客管理画面 / ?name=&page=）")
    class AdvancedPaged {

        @Test
        @DisplayName("旧顧客名で検索すると統合先が「旧: ○○」つきで返る（再現した不具合そのもの）")
        void formerNameResolvesToTarget() {
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();   // 直接ヒット無し = 重複排除で落ちない

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertResolvedToTarget(onlyHit(list));
        }

        @Test
        @DisplayName("total は返却行数と一致する（0件表示のまま行だけ出る、を防ぐ）")
        void totalMatchesReturnedRows() {
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertThat(((Number) result.get("total")).longValue()).isEqualTo(list.size());
            assertThat(((Number) result.get("total")).longValue()).isEqualTo(1L);
            assertThat(((Number) result.get("totalPages")).longValue()).isEqualTo(1L);
        }

        @Test
        @DisplayName("旧車号でも統合先が返る")
        void formerPlateResolvesToTarget() {
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(null, FORMER_PLATE))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();

            Map<String, Object> result = customerService.advancedSearchPaged(
                    FORMER_PLATE, null, null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            CustomerDTO hit = onlyHit(list);
            assertResolvedToTarget(hit);
            assertThat(hit.getPlateNo()).isEqualTo("7890");   // 現在の車号
        }

        @Test
        @DisplayName("統合先が直接ヒットにも出る場合は重複しない（件数も増えない）")
        void noDuplicateWhenTargetAlsoDirectHit() {
            Customer live = target();
            directPage(List.of(live), 1);
            when(formerIdentityMapper.searchByFormerIdentity("山田運輸", null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(live);
            // フィルタも通り、直接ヒット述語にも一致する → 旧識別子側からは落とす
            gateReturns(live);

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, "山田運輸", null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertThat(list).hasSize(1);
            assertThat(list.get(0).getMatchedFormerIdentity()).isNull();   // 直接ヒット側の行
            assertThat(((Number) result.get("total")).longValue()).isEqualTo(1L);
        }

        @Test
        @DisplayName("併用フィルタ（地域）を満たさない統合先は返さない — フィルタを破る行を出さない")
        void formerHitRespectsOtherFilters() {
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();   // 地域フィルタで統合先が脱落 = 生存0件

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, "南区", null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertThat(list).isEmpty();
            assertThat(((Number) result.get("total")).longValue()).isZero();
        }

        @Test
        @DisplayName("併用フィルタを満たす統合先は返る（フィルタ併用でも旧名検索は死なない）")
        void formerHitSurvivesMatchingFilters() {
            Customer live = target();
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(live);
            // 1回目=非識別フィルタ通過, 2回目=直接ヒット判定（不一致）
            when(customerMapper.selectList(any(LambdaQueryWrapper.class)))
                    .thenReturn(new ArrayList<>(List.of(live)), new ArrayList<Customer>());

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, "北区", null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertResolvedToTarget(onlyHit(list));
        }

        @Test
        @DisplayName("統合済み顧客そのものは結果に出ない（辿り先が現役でない）")
        void mergedSourceNeverAppearsAsItself() {
            Customer chained = target();
            chained.setMergedIntoCustomerId(9999L);
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(chained);

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertThat(list).isEmpty();
            assertThat(((Number) result.get("total")).longValue()).isZero();
        }

        @Test
        @DisplayName("旧識別子ヒットはページを跨いでも1回だけ出る（total と整合）")
        void formerHitPagesConsistently() {
            Customer d1 = customer(1L, "山田工業", "1111");
            Customer d2 = customer(2L, "山田建材", "2222");
            when(customerMapper.selectPage(any(), any())).thenAnswer(inv -> {
                IPage<Customer> p = inv.getArgument(0);
                p.setTotal(2);
                p.setRecords(p.offset() == 0 ? List.of(d1, d2) : List.of());
                return p;
            });
            when(formerIdentityMapper.searchByFormerIdentity("山田", null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();

            Map<String, Object> page1 = customerService.advancedSearchPaged(
                    null, "山田", null, null, null, null, null, null, null, null, 1, 2, null);
            Map<String, Object> page2 = customerService.advancedSearchPaged(
                    null, "山田", null, null, null, null, null, null, null, null, 2, 2, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> l1 = (List<CustomerDTO>) page1.get("list");
            @SuppressWarnings("unchecked")
            List<CustomerDTO> l2 = (List<CustomerDTO>) page2.get("list");

            assertThat(l1).extracting(CustomerDTO::getId).containsExactly(1L, 2L);
            assertThat(l2).extracting(CustomerDTO::getId).containsExactly(TARGET_ID);
            assertThat(l2.get(0).getMatchedFormerIdentity()).isTrue();
            assertThat(((Number) page1.get("total")).longValue()).isEqualTo(3L);
            assertThat(((Number) page1.get("totalPages")).longValue()).isEqualTo(2L);
        }

        @Test
        @DisplayName("名前も車号も無ければ旧識別子は引かない（絞り込み無しの誤爆防止）")
        void noIdentityInputSkipsFormerLookup() {
            directPage(List.of(), 0);

            customerService.advancedSearchPaged(
                    null, null, "北区", null, null, null, null, null, null, null, 0, 20, null);

            verify(formerIdentityMapper, never()).searchByFormerIdentity(any(), any());
        }
    }

    // ================================================================
    // ブランチ2: advancedSearch（非ページング） — ShipmentForm の顧客補完
    // GET /customers/search?name=
    // ================================================================

    @Nested
    @DisplayName("advancedSearch（非ページング / ?name=）")
    class AdvancedPlain {

        @Test
        @DisplayName("旧顧客名で統合先が返る")
        void formerNameResolvesToTarget() {
            when(customerMapper.advancedSearch(isNull(), eq(FORMER_NAME), isNull(), isNull(), isNull()))
                    .thenReturn(List.of());
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());

            assertResolvedToTarget(onlyHit(
                    customerService.advancedSearch(null, FORMER_NAME, null, null, null)));
        }

        @Test
        @DisplayName("統合先が直接ヒット済みなら重複しない")
        void noDuplicateWhenTargetAlsoDirectHit() {
            when(customerMapper.advancedSearch(isNull(), eq("山田運輸"), isNull(), isNull(), isNull()))
                    .thenReturn(List.of(target()));
            when(formerIdentityMapper.searchByFormerIdentity("山田運輸", null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());

            List<CustomerDTO> results =
                    customerService.advancedSearch(null, "山田運輸", null, null, null);

            assertThat(results).hasSize(1);
            assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
        }

        @Test
        @DisplayName("併用フィルタ（地域）を満たさない統合先は返さない")
        void formerHitRespectsRegionFilter() {
            when(customerMapper.advancedSearch(isNull(), eq(FORMER_NAME), eq("南区"), isNull(), isNull()))
                    .thenReturn(List.of());
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();   // 地域フィルタで脱落

            assertThat(customerService.advancedSearch(null, FORMER_NAME, "南区", null, null))
                    .isEmpty();
        }

        @Test
        @DisplayName("名前も車号も無ければ旧識別子は引かない")
        void noIdentityInputSkipsFormerLookup() {
            when(customerMapper.advancedSearch(isNull(), isNull(), eq("北区"), isNull(), isNull()))
                    .thenReturn(List.of());

            customerService.advancedSearch(null, null, "北区", null, null);

            verify(formerIdentityMapper, never()).searchByFormerIdentity(any(), any());
        }
    }

    // ================================================================
    // ブランチ3: searchByRegionAndKeyword — GET /customers/search?q=&region=
    // ================================================================

    @Nested
    @DisplayName("searchByRegionAndKeyword（?q= と ?region= の併用）")
    class RegionAndKeyword {

        @Test
        @DisplayName("旧顧客名で統合先が返る")
        void formerNameResolvesToTarget() {
            when(customerMapper.searchByRegionAndKeyword("北区", FORMER_NAME)).thenReturn(List.of());
            when(formerIdentityMapper.searchByKeyword(FORMER_NAME))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns(target());   // 地域フィルタ通過

            assertResolvedToTarget(onlyHit(
                    customerService.searchByRegionAndKeyword("北区", FORMER_NAME)));
        }

        @Test
        @DisplayName("地域が違えば旧識別子ヒットも返さない")
        void formerHitRespectsRegionFilter() {
            when(customerMapper.searchByRegionAndKeyword("南区", FORMER_NAME)).thenReturn(List.of());
            when(formerIdentityMapper.searchByKeyword(FORMER_NAME))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();   // 地域で脱落

            assertThat(customerService.searchByRegionAndKeyword("南区", FORMER_NAME)).isEmpty();
        }

        @Test
        @DisplayName("統合先が直接ヒット済みなら重複しない")
        void noDuplicateWhenTargetAlsoDirectHit() {
            when(customerMapper.searchByRegionAndKeyword("北区", "山田運輸"))
                    .thenReturn(List.of(target()));
            when(formerIdentityMapper.searchByKeyword("山田運輸"))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns(target());

            List<CustomerDTO> results = customerService.searchByRegionAndKeyword("北区", "山田運輸");

            assertThat(results).hasSize(1);
            assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
        }
    }

    // ================================================================
    // ブランチ4: searchByPlateNo / findByExactPlateNo（既配線・回帰防止）
    // GET /customers/by-plate, /customers/by-plate-exact
    // ================================================================

    @Nested
    @DisplayName("by-plate / by-plate-exact（既配線の回帰防止）")
    class ByPlate {

        @Test
        @DisplayName("旧車号で統合先が返る")
        void formerPlateResolvesToTarget() {
            when(customerMapper.findByExactPlateNo(FORMER_PLATE)).thenReturn(List.of());
            when(formerIdentityMapper.searchByFormerIdentity(null, FORMER_PLATE))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());

            assertResolvedToTarget(onlyHit(customerService.searchByPlateNo(FORMER_PLATE)));
        }

        @Test
        @DisplayName("by-plate-exact も同じ解決を通る（別名エンドポイント）")
        void exactAliasSharesResolution() {
            when(customerMapper.findByExactPlateNo(FORMER_PLATE)).thenReturn(List.of());
            when(formerIdentityMapper.searchByFormerIdentity(null, FORMER_PLATE))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());

            assertResolvedToTarget(onlyHit(customerService.findByExactPlateNo(FORMER_PLATE)));
        }

        @Test
        @DisplayName("現車号で直接ヒットした統合先は旧識別子で重複しない")
        void noDuplicateWhenTargetAlsoDirectHit() {
            when(customerMapper.findByExactPlateNo("7890")).thenReturn(List.of(target()));
            when(formerIdentityMapper.searchByFormerIdentity(null, "7890"))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());

            List<CustomerDTO> results = customerService.searchByPlateNo("7890");

            assertThat(results).hasSize(1);
            assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
        }
    }

    // ================================================================
    // 識別子を受け取らないブランチ: 旧識別子解決は「無いのが正しい」
    // ================================================================

    @Nested
    @DisplayName("識別子入力の無いブランチ（getAllPaged / by-region）")
    class NoIdentityBranches {

        @Test
        @DisplayName("getAllPaged は旧識別子を引かない（統合済みは SQL 側で除外済み）")
        void getAllPagedSkipsFormerLookup() {
            directPage(List.of(customer(1L, "山田工業", "1111")), 1);

            Map<String, Object> result = customerService.getAllPaged(1, 20, null);

            assertThat(((Number) result.get("total")).longValue()).isEqualTo(1L);
            verify(formerIdentityMapper, never()).searchByFormerIdentity(any(), any());
            verify(formerIdentityMapper, never()).searchByKeyword(any());
        }

        @Test
        @DisplayName("by-region は旧識別子を引かない（地域は本人性の手がかりではない）")
        void searchByRegionSkipsFormerLookup() {
            when(customerMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

            customerService.searchByRegion("北区");

            verify(formerIdentityMapper, never()).searchByFormerIdentity(any(), any());
            verify(formerIdentityMapper, never()).searchByKeyword(any());
        }
    }

    // ================================================================
    // F8-B2: 取引区分ビュー（仕入先／売り先の絞り込み）
    // ================================================================

    @Nested
    @DisplayName("取引区分ビュー（F8-B2 / isSalesPartner）")
    class PartnerView {

        /**
         * wrapper に積まれた条件の数を数える。
         * SQL 文字列（getTargetSql）は MyBatis Plus の lambda キャッシュを要求し、
         * Mapper が本物でない単体テストでは解決できない。条件が「増えたか」だけを見る。
         */
        @SuppressWarnings("unchecked")
        private int capturedSegmentCount() {
            org.mockito.ArgumentCaptor<LambdaQueryWrapper<Customer>> captor =
                    org.mockito.ArgumentCaptor.forClass(LambdaQueryWrapper.class);
            verify(customerMapper).selectPage(any(), captor.capture());
            return captor.getValue().getExpression().getNormal().size();
        }

        @Test
        @DisplayName("売り先ビュー: 述語が1つ増える（統合済み除外だけの素の状態より多い）")
        void salesViewAddsPredicate() {
            directPage(List.of(), 0);
            customerService.advancedSearchPaged(
                    null, null, null, null, null, null, null, Boolean.TRUE, null, null, 0, 20, null);
            int withFilter = capturedSegmentCount();

            org.mockito.Mockito.reset(customerMapper);
            directPage(List.of(), 0);
            customerService.advancedSearchPaged(
                    null, null, null, null, null, null, null, null, null, null, 0, 20, null);
            int withoutFilter = capturedSegmentCount();

            assertThat(withFilter)
                    .as("isSalesPartner を渡したら述語が増えること")
                    .isGreaterThan(withoutFilter);
        }

        @Test
        @DisplayName("仕入先ビュー: false でも述語が積まれる（未指定と区別する）")
        void purchaseViewAddsPredicate() {
            directPage(List.of(), 0);
            customerService.advancedSearchPaged(
                    null, null, null, null, null, null, null, Boolean.FALSE, null, null, 0, 20, null);
            int withFilter = capturedSegmentCount();

            org.mockito.Mockito.reset(customerMapper);
            directPage(List.of(), 0);
            customerService.advancedSearchPaged(
                    null, null, null, null, null, null, null, null, null, null, 0, 20, null);

            assertThat(withFilter).isGreaterThan(capturedSegmentCount());
        }

        @Test
        @DisplayName("旧名ヒットの顧客も区分フィルタに従う — 4箇所目の配線が落ちると失敗する")
        void formerIdentityHitsRespectPartnerFilter() {
            // 直接ヒット無し。旧名で統合先が引けるが、その統合先は売り先ビューの述語で落ちる。
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();   // ゲート通過 0 件 = 区分で落ちた状態

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, null, null, null, null, null, Boolean.TRUE, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertThat(list)
                    .as("売り先ビューなのに仕入先の統合先が混ざってはいけない")
                    .isEmpty();
            assertThat(((Number) result.get("total")).longValue()).isZero();
        }

        @Test
        @DisplayName("区分を指定しなければ旧名ヒットは従来どおり返る（回帰）")
        void formerIdentityHitsUnaffectedWhenViewNotSelected() {
            directPage(List.of(), 0);
            when(formerIdentityMapper.searchByFormerIdentity(FORMER_NAME, null))
                    .thenReturn(List.of(formerIdentity()));
            when(customerMapper.selectById(TARGET_ID)).thenReturn(target());
            gateReturns();

            Map<String, Object> result = customerService.advancedSearchPaged(
                    null, FORMER_NAME, null, null, null, null, null, null, null, null, 0, 20, null);

            @SuppressWarnings("unchecked")
            List<CustomerDTO> list = (List<CustomerDTO>) result.get("list");
            assertResolvedToTarget(onlyHit(list));
        }
    }
}
