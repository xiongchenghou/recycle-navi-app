package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 新品自動登録の追跡テスト（F4 Part1a）
 *
 * 仕入伝票で未知の品目名が来ると品目マスタに行が生まれる。この経路は
 * 止められない（止めると現場の入力が止まる）ので、代わりに
 * auto_created / created_from_slip_no を刻んで後からレビューできるようにする。
 * 販売伝票は既存品目を参照できるが、自由入力名から仕入品目を自動作成しない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 新品自動登録の追跡（F4）")
class SlipServiceAutoProductTest {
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
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenReturn(1);
        lenient().when(slipMapper.nextSlipNo()).thenReturn(38901);
    }

    private CreateSlipRequest requestWith(String productName) {
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .operatorName("op")
                .skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName(productName)
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();
    }

    private CreateSlipRequest saleRequestWith(String productName) {
        CreateSlipRequest request = requestWith(productName);
        request.setSlipType("SALE");
        return request;
    }

    private Product capturedInsertedProduct() {
        ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
        verify(productMapper).insert(captor.capture());
        return captor.getValue();
    }

    @Test
    @DisplayName("未知の品目名は auto_created=true と出所伝票番号つきで登録される")
    void unknownProductIsFlaggedAndTraceable() {
        when(productMapper.selectOne(any())).thenReturn(null);

        slipService.create(requestWith("鉄クヅ"));   // 「鉄クズ」の打ち間違い

        Product created = capturedInsertedProduct();
        assertThat(created.getName()).isEqualTo("鉄クヅ");
        assertThat(created.getAutoCreated()).isTrue();
        assertThat(created.getCreatedFromSlipNo()).isEqualTo(38901);
        // 既存の自動登録既定値は維持（レビュー時に「未分類・ダスト0」が目印になる）
        assertThat(created.getCategory()).isEqualTo("未分類");
        assertThat(created.getDustRate()).isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("自動登録された品目はレビュー一覧に載る（auto_created で拾える）")
    void autoCreatedProductIsListable() {
        when(productMapper.selectOne(any())).thenReturn(null);
        slipService.create(requestWith("鉄クヅ"));
        Product created = capturedInsertedProduct();

        // findAutoCreated の抽出条件（auto_created = true）に合致する
        assertThat(created.getAutoCreated()).isTrue();
    }

    @Test
    @DisplayName("既存の品目名に一致した場合は新規登録も印付けもしない")
    void existingProductIsNotReflagged() {
        Product blessed = Product.builder()
                .id(42L).name("鉄クズ")
                .unitPrice(new BigDecimal("25"))
                .dustRate(new BigDecimal("5"))
                .autoCreated(false)
                .build();
        when(productMapper.selectOne(any())).thenReturn(blessed);

        slipService.create(requestWith("鉄クズ"));

        verify(productMapper, never()).insert(any(Product.class));
        verify(productMapper, never()).updateById(any(Product.class));
        // 承認済み品目が再び未承認へ戻ることはない
        assertThat(blessed.getAutoCreated()).isFalse();
    }

    @Test
    @DisplayName("販売の未知名は明細に残すが仕入品目マスタを自動作成しない")
    void saleUnknownProductDoesNotPollutePurchaseMaster() {
        when(productMapper.selectOne(any())).thenReturn(null);

        slipService.create(saleRequestWith("クロム特号"));

        verify(productMapper, never()).insert(any(Product.class));
        verify(productMapper, never()).updateById(any(Product.class));
        ArgumentCaptor<SlipItem> itemCaptor = ArgumentCaptor.forClass(SlipItem.class);
        verify(slipItemMapper).insert(itemCaptor.capture());
        assertThat(itemCaptor.getValue().getProductId()).isNull();
        assertThat(itemCaptor.getValue().getProductName()).isEqualTo("クロム特号");
    }

    @Test
    @DisplayName("販売でも既存品目名なら承認済みマスタのIDを結び付ける")
    void saleExistingProductKeepsCatalogReference() {
        Product existing = Product.builder()
                .id(84L).name("クロム")
                .unitPrice(new BigDecimal("300"))
                .dustRate(BigDecimal.ZERO)
                .autoCreated(false)
                .build();
        when(productMapper.selectOne(any())).thenReturn(existing);

        slipService.create(saleRequestWith("クロム"));

        verify(productMapper, never()).insert(any(Product.class));
        ArgumentCaptor<SlipItem> itemCaptor = ArgumentCaptor.forClass(SlipItem.class);
        verify(slipItemMapper).insert(itemCaptor.capture());
        assertThat(itemCaptor.getValue().getProductId()).isEqualTo(84L);
    }

    @Test
    @DisplayName("productId が指定されていれば品目マスタを触らない")
    void explicitProductIdSkipsMasterWrite() {
        CreateSlipRequest req = CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .operatorName("op")
                .skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productId(42L)
                        .productName("鉄クズ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();

        slipService.create(req);

        verify(productMapper, never()).insert(any(Product.class));
    }

    // ================================================================
    // B3: 欠番防止 — 採番は明細検証の後
    // ================================================================

    @Test
    @DisplayName("明細検証で落ちたときは伝票番号を消費しない（欠番防止の本丸）")
    void validationFailureDoesNotBurnSlipNo() {
        // 皮重 > 総重量 → 正味重量が負 → 400。現場で日常的に起きる打ち間違い。
        CreateSlipRequest req = CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .operatorName("op")
                .skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("鉄クズ")
                        .grossWeight(new BigDecimal("10"))
                        .emptyWeight(new BigDecimal("20"))
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();

        assertThatThrownBy(() -> slipService.create(req))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("正味重量が負です");

        // nextval() はロールバックで戻らないため、呼んだ時点で番号は永久に失われる。
        verify(slipMapper, never()).nextSlipNo();
        verify(slipMapper, never()).insert(any(Slip.class));
    }

    @Test
    @DisplayName("自動登録した品目には採番後に出所伝票番号を書き戻す")
    void autoCreatedProductGetsSlipNoBackfilled() {
        when(productMapper.selectOne(any())).thenReturn(null);

        slipService.create(requestWith("鉄クヅ"));

        // 採番より前に insert するため、insert 時点では null。採番後に updateById で埋める。
        ArgumentCaptor<Product> captor = ArgumentCaptor.forClass(Product.class);
        verify(productMapper).updateById(captor.capture());
        assertThat(captor.getValue().getCreatedFromSlipNo()).isEqualTo(38901);
    }
}
