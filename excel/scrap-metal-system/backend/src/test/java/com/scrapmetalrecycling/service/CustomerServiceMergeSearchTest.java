package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 統合後の顧客検索テスト（F4 Part3）
 *
 * <p>統合すると統合元は通常検索から消えるが、現場は旧名・旧車号で探し続ける。
 * その入力が統合先（本人）に解決され、UIが「旧: ○○」と示せることを担保する。</p>
 *
 * <p>⚠️ 検証対象は <strong>searchByNamePaged / countByName</strong>。
 * CustomerController の {@code /customers/search?q=} が実際に通る経路がこれで、
 * 以前の非ページング版 searchByName は本番から一度も呼ばれていなかった
 * （＝旧名検索は実質死んでいた）。テストが production 経路を通ることを守る。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CustomerService 統合後の検索（F4）")
class CustomerServiceMergeSearchTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    /** Phase 0（vehicle-plate-customer-matching）: 未スタブなら空 List/Map を返すので既存期待値に影響しない */
    @Mock private com.scrapmetalrecycling.mapper.CustomerHistoryMapper customerHistoryMapper;

    @InjectMocks private CustomerService customerService;

    private static final int PAGE_SIZE = 50;

    private Customer customer(Long id, String name, String plateNo) {
        return Customer.builder()
                .id(id).name(name).plateNo(plateNo).region("北区")
                .lastTransactionAt(LocalDateTime.of(2026, 6, 1, 10, 0))
                .build();
    }

    private CustomerFormerIdentity formerIdentity(Long targetId, String name, String plateNo) {
        return CustomerFormerIdentity.builder()
                .id(1L).customerId(targetId)
                .formerName(name).formerPlateNo(plateNo).formerRegion("北区")
                .sourceCustomerId(1L)
                .build();
    }

    /** 直接ヒット（件数 + 1ページ目）をまとめて仕込む */
    private void directHits(String keyword, Customer... customers) {
        when(customerMapper.countByName(keyword)).thenReturn(customers.length);
        when(customerMapper.searchByNamePaged(eq(keyword), anyInt(), anyInt()))
                .thenReturn(List.of(customers));
    }

    private List<CustomerDTO> search(String keyword) {
        return customerService.searchByNamePaged(keyword, 0, PAGE_SIZE);
    }

    @Test
    @DisplayName("旧名で検索すると統合先が「旧: ○○」の印つきで返る")
    void formerNameResolvesToTarget() {
        directHits("田中商店");
        when(formerIdentityMapper.searchByKeyword("田中商店"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中商店"))).thenReturn(List.of());

        List<CustomerDTO> results = search("田中商店");

        assertThat(results).hasSize(1);
        CustomerDTO hit = results.get(0);
        assertThat(hit.getId()).isEqualTo(2L);                 // 統合先が返る
        assertThat(hit.getName()).isEqualTo("田中商事");        // 現在の名前
        assertThat(hit.getMatchedFormerIdentity()).isTrue();
        // 契約されたフィールド名: formerName / formerPlateNo
        assertThat(hit.getFormerName()).isEqualTo("田中商店");   // 「旧: 田中商店」
        assertThat(hit.getFormerPlateNo()).isEqualTo("1234");
    }

    @Test
    @DisplayName("旧名ヒットは総件数にも数えられる（件数と返却集合が一致する）")
    void formerNameHitsAreCounted() {
        directHits("田中商店");
        when(formerIdentityMapper.searchByKeyword("田中商店"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中商店"))).thenReturn(List.of());

        assertThat(customerService.countByName("田中商店")).isEqualTo(1);
        assertThat(search("田中商店")).hasSize(1);
    }

    @Test
    @DisplayName("旧車号で検索しても統合先が返る")
    void formerPlateNoResolvesToTarget() {
        when(customerMapper.findByExactPlateNo("1234")).thenReturn(List.of());
        when(formerIdentityMapper.searchByFormerIdentity(null, "1234"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));

        List<CustomerDTO> results = customerService.searchByPlateNo("1234");

        assertThat(results).hasSize(1);
        assertThat(results.get(0).getId()).isEqualTo(2L);
        assertThat(results.get(0).getPlateNo()).isEqualTo("5678");   // 現在の車号
        assertThat(results.get(0).getMatchedFormerIdentity()).isTrue();
        assertThat(results.get(0).getFormerPlateNo()).isEqualTo("1234");
    }

    @Test
    @DisplayName("🔴 0 で探して合併前の 0 で当たった客は、車牌を 0 と言う（大王 2026-11-06「0 号就只搜 0 号」）。伝票の 0 号では広げない")
    void zeroPlateFormerHitShowsZeroAndDoesNotWidenBySlips() {
        when(customerMapper.findByExactPlateNo("0")).thenReturn(List.of(customer(3L, "徒歩の客", "0")));
        when(formerIdentityMapper.searchByFormerIdentity(null, "0"))
                .thenReturn(List.of(formerIdentity(2L, "和光の旧名", "0")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "和光の今", "8801"));

        List<CustomerDTO> results = customerService.searchByPlateNo("0");

        assertThat(results).extracting(CustomerDTO::getId).containsExactly(3L, 2L);
        assertThat(results.get(1).getPlateNo()).isEqualTo("8801");       // 档案は変えない
        assertThat(results.get(1).getSlipPlateNo()).isEqualTo("0");      // 車牌の席は探した 0
        assertThat(results.get(1).getMatchedFormerIdentity()).isTrue();  // 「旧」の札は残す（191）
        assertThat(results.get(0).getSlipPlateNo()).isNull();            // 档案が 0 の客は档案のまま
        org.mockito.Mockito.verify(customerMapper, org.mockito.Mockito.never()).findSlipPlateUsers("0");   // 0 号の伝票では候補を広げない（187）
    }

    @Test
    @DisplayName("通常検索で既に出ている顧客は旧識別子で重複しない（件数も1のまま）")
    void noDuplicateWhenAlreadyPresent() {
        directHits("田中", customer(2L, "田中商事", "5678"));
        when(formerIdentityMapper.searchByKeyword("田中"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        // 統合先自身が名前検索の述語にも一致する = 直接ヒット側で既に出ている
        when(customerMapper.filterIdsMatchingName(any(), eq("田中"))).thenReturn(List.of(2L));

        List<CustomerDTO> results = search("田中");

        assertThat(results).hasSize(1);
        // 通常検索でのヒットなので旧識別子の印は付かない
        assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
        assertThat(customerService.countByName("田中")).isEqualTo(1);
    }

    @Test
    @DisplayName("通常検索の結果に旧識別子ヒットを足す（両方返る・件数も合う）")
    void combinesDirectAndFormerMatches() {
        directHits("田中", customer(3L, "田中運輸", "9999"));
        when(formerIdentityMapper.searchByKeyword("田中"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中"))).thenReturn(List.of());

        List<CustomerDTO> results = search("田中");

        assertThat(results).extracting(CustomerDTO::getId).containsExactly(3L, 2L);
        assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
        assertThat(results.get(1).getMatchedFormerIdentity()).isTrue();
        assertThat(customerService.countByName("田中")).isEqualTo(2);
    }

    @Test
    @DisplayName("ページングしても旧名ヒットが重複せず、ページ跨ぎで1回だけ出る")
    void formerHitsPageWithoutDuplication() {
        // 直接ヒット2件 + 旧名ヒット1件 = 合計3件を size=2 で分割
        Customer direct1 = customer(3L, "田中運輸", "9999");
        Customer direct2 = customer(4L, "田中建材", "8888");
        when(customerMapper.countByName("田中")).thenReturn(2);
        when(customerMapper.searchByNamePaged("田中", 2, 0)).thenReturn(List.of(direct1, direct2));
        when(customerMapper.searchByNamePaged("田中", 2, 2)).thenReturn(List.of());
        when(formerIdentityMapper.searchByKeyword("田中"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中"))).thenReturn(List.of());

        List<CustomerDTO> page0 = customerService.searchByNamePaged("田中", 0, 2);
        List<CustomerDTO> page1 = customerService.searchByNamePaged("田中", 1, 2);

        assertThat(page0).extracting(CustomerDTO::getId).containsExactly(3L, 4L);
        assertThat(page1).extracting(CustomerDTO::getId).containsExactly(2L);
        assertThat(page1.get(0).getMatchedFormerIdentity()).isTrue();
        // 件数は返却集合の総数と一致する（2 + 1）
        assertThat(customerService.countByName("田中")).isEqualTo(3);
    }

    @Test
    @DisplayName("同じ統合先を指す旧識別子が複数あっても1件にまとまる")
    void multipleFormerIdentitiesForSameTargetCollapse() {
        directHits("田中");
        when(formerIdentityMapper.searchByKeyword("田中")).thenReturn(List.of(
                formerIdentity(2L, "田中商店", "1234"),
                formerIdentity(2L, "田中商会", "4321")));
        when(customerMapper.selectById(2L)).thenReturn(customer(2L, "田中商事", "5678"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中"))).thenReturn(List.of());

        assertThat(search("田中")).hasSize(1);
        assertThat(customerService.countByName("田中")).isEqualTo(1);
    }

    @Test
    @DisplayName("統合先がさらに統合されている場合は結果に出さない（辿り先が現役でない）")
    void chainedMergeTargetIsNotReturned() {
        Customer alreadyMerged = customer(2L, "田中商事", "5678");
        alreadyMerged.setMergedIntoCustomerId(9L);
        directHits("田中商店");
        when(formerIdentityMapper.searchByKeyword("田中商店"))
                .thenReturn(List.of(formerIdentity(2L, "田中商店", "1234")));
        when(customerMapper.selectById(2L)).thenReturn(alreadyMerged);

        assertThat(search("田中商店")).isEmpty();
        assertThat(customerService.countByName("田中商店")).isZero();
    }

    @Test
    @DisplayName("旧識別子に一致が無ければ通常検索の結果だけを返す")
    void noFormerIdentityMatchesLeavesResultsUnchanged() {
        directHits("鈴木", customer(5L, "鈴木商店", "1111"));
        when(formerIdentityMapper.searchByKeyword("鈴木")).thenReturn(List.of());

        List<CustomerDTO> results = search("鈴木");

        assertThat(results).hasSize(1);
        assertThat(results.get(0).getId()).isEqualTo(5L);
        assertThat(results.get(0).getMatchedFormerIdentity()).isNull();
    }

    @Test
    @DisplayName("統合済み顧客は SQL 側で除外されるので検索結果に現れない")
    void mergedCustomerExcludedFromSearch() {
        // CustomerMapper.searchByNamePaged は merged_into_customer_id IS NULL を持つ
        // （MergeSqlScopeTest がSQL文字列で固定）。サービス層は返ってきた分だけを扱う。
        directHits("田中商店");
        when(formerIdentityMapper.searchByKeyword(anyString())).thenReturn(List.of());

        assertThat(search("田中商店")).isEmpty();
    }

    // ================================================================
    // 連鎖統合（A→B→C）後の検索
    // ================================================================

    @Test
    @DisplayName("A→B→C の後、A の旧名で検索すると最終の統合先 C に解決される")
    void chainedMergeResolvesFormerNameToFinalTarget() {
        // 統合時に customer_former_identities.customer_id が B から C へ
        // 付け替えられている前提（CustomerMergeService.repointCustomerFormerIdentities）。
        // 付け替えが無いと customer_id=B のまま残り、B は統合済みなので
        // Mapper の JOIN 条件で弾かれ、「データは C にあるのに0件」になる。
        CustomerFormerIdentity inherited = CustomerFormerIdentity.builder()
                .id(1L).customerId(3L)          // ← C に引き継がれている
                .formerName("田中商店").formerPlateNo("1234").formerRegion("北区")
                .sourceCustomerId(1L)
                .build();
        directHits("田中商店");
        when(formerIdentityMapper.searchByKeyword("田中商店")).thenReturn(List.of(inherited));
        when(customerMapper.selectById(3L)).thenReturn(customer(3L, "田中グループ", "9999"));
        when(customerMapper.filterIdsMatchingName(any(), eq("田中商店"))).thenReturn(List.of());

        List<CustomerDTO> results = search("田中商店");

        assertThat(results).hasSize(1);
        assertThat(results.get(0).getId()).isEqualTo(3L);            // C が返る
        assertThat(results.get(0).getName()).isEqualTo("田中グループ");
        assertThat(results.get(0).getFormerName()).isEqualTo("田中商店");
    }

    @Test
    @DisplayName("A→B→C の後、A の旧車号で検索しても最終の統合先 C に解決される")
    void chainedMergeResolvesFormerPlateToFinalTarget() {
        CustomerFormerIdentity inherited = CustomerFormerIdentity.builder()
                .id(1L).customerId(3L)
                .formerName("田中商店").formerPlateNo("1234").formerRegion("北区")
                .sourceCustomerId(1L)
                .build();
        when(customerMapper.findByExactPlateNo("1234")).thenReturn(List.of());
        when(formerIdentityMapper.searchByFormerIdentity(null, "1234")).thenReturn(List.of(inherited));
        when(customerMapper.selectById(3L)).thenReturn(customer(3L, "田中グループ", "9999"));

        List<CustomerDTO> results = customerService.searchByPlateNo("1234");

        assertThat(results).hasSize(1);
        assertThat(results.get(0).getId()).isEqualTo(3L);
        assertThat(results.get(0).getFormerPlateNo()).isEqualTo("1234");
    }

    @Test
    @DisplayName("統合済みの印は DTO にも載る（統合先IDと統合日時）")
    void mergedFieldsExposedOnDto() {
        Customer merged = customer(1L, "田中商店", "1234");
        merged.setMergedIntoCustomerId(2L);
        merged.setMergedAt(LocalDateTime.of(2026, 7, 31, 9, 0));
        when(customerMapper.selectById(1L)).thenReturn(merged);

        CustomerDTO dto = customerService.getById(1L);

        assertThat(dto.getMergedIntoCustomerId()).isEqualTo(2L);
        assertThat(dto.getMergedAt()).isEqualTo(LocalDateTime.of(2026, 7, 31, 9, 0));
    }
}
