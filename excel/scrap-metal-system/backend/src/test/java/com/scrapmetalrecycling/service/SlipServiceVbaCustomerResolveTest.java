package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * VBA 経路の顧客解決 — <b>V35 デプロイの前提条件</b>。
 *
 * <p>V35 はマスタの顧客名から登録番号を専用列へ移すが、Excel 側の顧客名は
 * 書き換わらないので、VBA は「リプロ(T3810039041326)」を送り続ける。
 * 照合が番号を知らないままだと、マスタに当たらず<b>幽霊顧客を自動作成</b>し、
 * 以後その社の伝票は締日も実績も無い空の行へ積まれる（本物のカードは凍る）。
 * デプロイ前査読の再生実測: 週あたり幽霊 +36 行・上限約 902 社。</p>
 *
 * <p>V32 の品目側で同じ機構が実際に発火した（id 1021-1028 の 8 件、V38 が後始末）。
 * このテストは顧客側で同じことを二度と起こさないための固定。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("VBA 顧客解決: 登録番号つきの名前でも幽霊顧客を作らない")
class SlipServiceVbaCustomerResolveTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    private CreateSlipRequest vbaRequest(String customerName) {
        // VBA の実 payload と同じ形: customerId は無い（SyncToWeb.bas は送れない）
        return CreateSlipRequest.builder()
                .slipNo(40500)
                .customerName(customerName)
                .plateNo("1484")
                .operatorName("操作員X")
                .slipType("PURCHASE")
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productId(1L)
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();
    }

    private Customer master(long id, String name) {
        return Customer.builder()
                .id(id)
                .name(name)
                .plateNo("1484")
                .invoiceRegistration("T3810039041326")
                .totalTransactions(472)
                .totalAmount(BigDecimal.ZERO)
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
    }

    @Test
    @DisplayName("🔴 裁定 226: VBA の販売は客の累計へ税込の額を足す（作廃で戻す額と同じ）")
    void vbaSaleAddsTaxIncludedAmountToCustomerStats() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        Customer buyer = master(38952L, "売り先商事");
        buyer.setIsSalesPartner(true);
        when(customerMapper.selectOne(any())).thenReturn(buyer);
        CreateSlipRequest request = vbaRequest("売り先商事");
        request.setSlipType("SALE");
        request.setTaxRate(new BigDecimal("10"));

        slipService.createFromVba(request);

        ArgumentCaptor<Slip> slip = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(slip.capture());
        assertThat(slip.getValue().getSlipType()).isEqualTo("SALE");
        assertThat(slip.getValue().getTotalAmount()).isEqualByComparingTo("2750");
        ArgumentCaptor<BigDecimal> added = ArgumentCaptor.forClass(BigDecimal.class);
        verify(customerMapper).updateTransactionStats(eq(38952L), any(), added.capture());
        assertThat(added.getValue()).isEqualByComparingTo("2750");
    }

    @Test
    @DisplayName("V35 後のマスタ（番号なし）に、番号つきの VBA 名が 2 段目の照合で当たる")
    void numberLadenNameHitsCleanedMaster() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        // 1 回目 = 原文どおり → 外れる / 2 回目 = 番号を外した名前 → マスタに当たる
        when(customerMapper.selectOne(any()))
                .thenReturn(null)
                .thenReturn(master(38952L, "リプロ"));

        slipService.createFromVba(vbaRequest("リプロ(T3810039041326)"));

        verify(customerMapper, times(2)).selectOne(any());
        verify(customerMapper, never()).insert(any(Customer.class));  // 幽霊を作らない
        ArgumentCaptor<Slip> slip = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(slip.capture());
        assertThat(slip.getValue().getCustomerId()).isEqualTo(38952L);
        // 控えの顧客名にも番号を残さない — V37 が掃除した GROUP BY を翌日から割らない
        assertThat(slip.getValue().getCustomerName()).isEqualTo("リプロ");
    }

    @Test
    @DisplayName("V35 が保留した行（番号が名前に残る）は 1 段目の照合で当たる")
    void heldBackMasterStillMatchesVerbatim() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        // 14 桁の打ち間違いは V35 が触らない → マスタも入力も番号つきのまま一致
        Customer heldBack = master(43900L, "（有）イシダ工業（T10210020346911）");
        when(customerMapper.selectOne(any())).thenReturn(heldBack);

        slipService.createFromVba(vbaRequest("(有)イシダ工業(T10210020346911)"));

        verify(customerMapper, times(1)).selectOne(any());  // 2 段目は不要
        verify(customerMapper, never()).insert(any(Customer.class));
    }

    @Test
    @DisplayName("本当に新規の顧客は「掃除後の名前 + 専用列に番号」で生まれる")
    void autoCreateStripsNameAndFillsRegistration() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(null);

        slipService.createFromVba(vbaRequest("(株)新規商店(T1234567890123)"));

        ArgumentCaptor<Customer> created = ArgumentCaptor.forClass(Customer.class);
        verify(customerMapper).insert(created.capture());
        // V35 が既存行にやったことを、新しい行には生まれた時点でやっておく
        assertThat(created.getValue().getName()).isEqualTo("（株）新規商店");
        assertThat(created.getValue().getInvoiceRegistration()).isEqualTo("T1234567890123");
    }

    @Test
    @DisplayName("番号を含まない従来の名前は従来どおり 1 回の照合で決まる（回帰）")
    void plainNameBehavesAsBefore() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(master(37820L, "（株）クラフト"));

        slipService.createFromVba(vbaRequest("(株)クラフト"));

        verify(customerMapper, times(1)).selectOne(any());
        verify(customerMapper, never()).insert(any(Customer.class));
    }

    /**
     * {@code findExistingVbaCustomer} を直接呼ぶ（{@code createFromVba} 経由ではない）。
     *
     * <p>{@code createFromVba} は customerId 未確定のとき、この private メソッドを
     * 最大2回（直接 + 見つからなければ {@code resolveVbaCustomer} 経由でもう一度）呼ぶ。
     * その二重構造のせいで、{@code any()} の連番スタブだけを使うと「1段目の照合が
     * たまたま再試行で当たった」と「3手目が本当に当たった」を外側から区別できない
     * （どちらも物理呼び出し回数が一致してしまう）。private メソッドを直接呼ぶことで、
     * この1メソッド内の1〜3手目だけを切り出して見る（{@code CompetitorProductNameTest}
     * と同じ reflection の作法）。</p>
     */
    private Customer invokeFindExistingVbaCustomer(CreateSlipRequest request) throws Exception {
        Method m = SlipService.class.getDeclaredMethod("findExistingVbaCustomer", CreateSlipRequest.class);
        m.setAccessible(true);
        return (Customer) m.invoke(slipService, request);
    }

    /**
     * 3手目（{@code InvoiceRegistrationNormalizer.stripLegacyChunk}）の固定。
     *
     * <p>V35 の錨（{@code JapaneseNameNormalizer.stripInvoiceRegistration}）は半角13桁
     * ちょうどしか見ないため、14桁の打ち間違いは保留され1〜2段目のどちらにも当たらない。
     * 画面から「名前に残った旧番号を外す」を実行した顧客に対し、Excel は翌日も
     * 旧名（14桁の打ち間違いつき）を送り続けるので、3手目が無いと幽霊顧客が毎日生える。</p>
     */
    @Test
    @DisplayName("V35 が保留する14桁の打ち間違いでも、3手目の広い掃除で掃除済みマスタに当たる")
    void legacyChunkThirdAttemptHitsCleanedMasterOnFourteenDigitTypo() throws Exception {
        // 1回目 = 原文どおり(14桁つき) → 外れる
        // 2段目(V35の錨)は14桁を保留するため matchCustomerName と一致しスキップされる（呼ばれない）
        // 3回目 = stripLegacyChunk 後の掃除済み名前 → マスタに当たる
        when(customerMapper.selectOne(any()))
                .thenReturn(null)
                .thenReturn(master(43900L, "（有）イシダ工業"));

        Customer resolved = invokeFindExistingVbaCustomer(
                vbaRequest("（有）イシダ工業（T10210020346911）"));

        assertThat(resolved).isNotNull();
        assertThat(resolved.getId()).isEqualTo(43900L);
        verify(customerMapper, times(2)).selectOne(any());
        verify(customerMapper, never()).insert(any(Customer.class));  // 幽霊を作らない
    }

    /**
     * {@code updateExistingFromVba} が {@code createFromVba}（:1327〜）と同じ形へ揃ったことの固定。
     *
     * <p>揃える前は再送のたびに番号つきの顧客名が控え（{@code slips.customer_name}）へ
     * 書き戻り、V37 が掃除した「取引先ランキングが番号あり/なしで割れる」状態へ戻っていた。</p>
     */
    @Test
    @DisplayName("updateExistingFromVba は控えの顧客名から番号を外して保存する")
    void updateExistingFromVbaStripsInvoiceRegistrationFromCustomerNameSnapshot() {
        when(slipMapper.updateById(any(Slip.class))).thenReturn(1);

        Slip existing = Slip.builder()
                .id(5L).slipNo(40500).version(1)
                .status("PRINTED")
                .slipType("PURCHASE")
                .customerName("リプロ(T3810039041326)")
                .transactionDate(LocalDateTime.of(2026, 7, 1, 10, 0))
                .totalAmount(new BigDecimal("2375"))
                .build();
        when(slipMapper.selectOne(any())).thenReturn(existing);

        // customerId を明示することで顧客解決（3手目含む）を経由させず、
        // customerName の控えの取り扱いだけを切り出して見る。
        // ⚠️ ここは createFromVba(:1330) と同じ JapaneseNameNormalizer.stripInvoiceRegistration
        // を使う経路なので、V35 の錨がそもそも見ない全角数字ではなく、半角数字（VBA が
        // 実際に送ってくる形）で番号を書くこと。
        CreateSlipRequest request = CreateSlipRequest.builder()
                .slipNo(40500)
                .customerId(38952L)
                .customerName("リプロ(T3810039041326)") // 番号つきの控えを再送
                .plateNo("1484")
                .operatorName("操作員X")
                .transactionDateTime("2026-07-01 10:00:00")
                .updateIfExists(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productId(1L)
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();

        slipService.syncFromVba(request);

        ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).updateById(captor.capture());
        assertThat(captor.getValue().getCustomerName()).isEqualTo("リプロ");
    }

    // ========== 第四段: 旧識別子（改名・換車・統合）からの反査 ==========
    //
    // Excel の顧客表は Web の主档に追随しない（vba-pull を呼ぶ VBA は存在しない）。
    // Web で車号を 1→2 に直した翌日も Excel は (張三, 1) を送り続ける。三段が外れた後に
    // 自動作成へ落ちると、毎日 1 人ずつ同名の幽霊顧客が生える。統合の敗者行の (旧名, 旧号)
    // なら唯一索引に弾かれて伝票が消える（本番 82 行）。旧識別子表はどちらも指している。

    @Test
    @DisplayName("四段目: 現名・現車号で外れても旧識別子が現役の 1 人を指せば、その人に掛けて幽霊を作らない")
    void fourthAttemptResolvesThroughFormerIdentity() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.findLiveCustomerIdsByFormerIdentity(any(), eq("1484"))).thenReturn(List.of(43269L));
        when(customerMapper.selectById(43269L)).thenReturn(master(43269L, "北村金属（株）"));

        slipService.createFromVba(vbaRequest("北村金属"));

        ArgumentCaptor<Slip> slip = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(slip.capture());
        assertThat(slip.getValue().getCustomerId()).isEqualTo(43269L);
        verify(customerMapper, never()).insert(any(Customer.class));
    }

    @Test
    @DisplayName("四段目: 旧識別子が 2 人以上を指すなら誰にも掛けず、幽霊も作らず、伝票は客人未定で残す")
    void ambiguousFormerIdentityLeavesSlipUnassigned() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.findLiveCustomerIdsByFormerIdentity(any(), eq("1484"))).thenReturn(List.of(1L, 2L));

        slipService.createFromVba(vbaRequest("西田金属"));

        ArgumentCaptor<Slip> slip = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(slip.capture());
        assertThat(slip.getValue().getCustomerId()).isNull();          // 推測して誰かに掛けない（REQ 62-2）
        verify(customerMapper, never()).insert(any(Customer.class));   // 幽霊も作らない
        verify(customerMapper, never()).selectById(any());             // 候補のどれかを勝手に選ばない
        verify(slipAuditService).logAction(any(Slip.class), eq("VBA_CUSTOMER_AMBIGUOUS"), isNull(), eq("操作員X"));
    }

    @Test
    @DisplayName("自動作成が唯一索引に弾かれたら、同じ鍵の幽霊行から統合先へ辿って掛け直す（伝票を消さない）")
    void duplicateKeyOnAutoCreateFollowsMergeChain() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.insert(any(Customer.class)))
                .thenThrow(new org.springframework.dao.DuplicateKeyException("uk_customer_plate_full"));
        Customer ghost = master(9001L, "東光金属");
        ghost.setMergedIntoCustomerId(77L);
        when(customerMapper.findByPlateKey(any(), any(), any(), eq("1484"), eq("東光金属"), any()))
                .thenReturn(List.of(ghost));
        when(customerMapper.selectById(77L)).thenReturn(master(77L, "東光金属（株）"));

        slipService.createFromVba(vbaRequest("東光金属"));

        ArgumentCaptor<Slip> slip = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(slip.capture());
        assertThat(slip.getValue().getCustomerId()).isEqualTo(77L);
    }

    @Test
    @DisplayName("唯一索引に弾かれて辿る先も無ければ、元の例外をそのまま上げる（黙って別人に掛けない）")
    void duplicateKeyWithoutSurvivorIsRethrown() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.insert(any(Customer.class)))
                .thenThrow(new org.springframework.dao.DuplicateKeyException("uk_customer_plate_full"));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> slipService.createFromVba(vbaRequest("誰か")))
                .isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
        verify(slipMapper, never()).insert(any(Slip.class));
    }
}
