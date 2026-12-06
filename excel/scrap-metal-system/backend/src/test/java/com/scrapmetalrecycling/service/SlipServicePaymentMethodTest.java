package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.*;

/**
 * SlipService 支払方法（paymentMethod）配管テスト（V7 / F1会計基盤）
 *
 * 対象:
 *   - 既定値 CASH / 明示値の永続化 / 不正値の拒否
 *   - 仕入は明示値 > CASH（顧客既定は注文の選択ではない）
 *   - D2: 旧UI互換 — markAsPrinted/executeActions の paymentType=TRANSFER ミラー
 *   - VBA経路の既定 CASH / 明示受け入れ
 *   - DTOスナップショット出力
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 支払方法配管テスト")
class SlipServicePaymentMethodTest {

    /** Mockito だけで動くので、Spring を起こした別の試験が先に走らないと LambdaQueryWrapper が
     * 「can not find lambda cache [Slip]」で落ちる（この類だけを 1 JVM で走らせると error・2026-11-20 実測）。
     * {@link CustomerPhotoClearTest} と同じく自分で表の情報を作る。 */
    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private NotificationService notificationService;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CashLedgerEntryMapper cashLedgerEntryMapper;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private CashManagementService cashManagementService;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @Mock private ShipmentService shipmentService;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
        // V17 楽観ロック: update() は updateById の戻り行数 0 を競合(409)とみなす
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
    }

    private CreateSlipRequest.CreateSlipItemRequest simpleItem() {
        return CreateSlipRequest.CreateSlipItemRequest.builder()
                .productId(1L)
                .productName("鉄スクラップ")
                .grossWeight(new BigDecimal("100"))
                .emptyWeight(BigDecimal.ZERO)
                .dustRate(BigDecimal.ZERO)
                .weightDeduction(BigDecimal.ZERO)
                .unitPrice(new BigDecimal("25"))
                .build();
    }

    private CreateSlipRequest baseRequest(String paymentMethod, Long customerId) {
        return CreateSlipRequest.builder()
                .customerId(customerId)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("操作員X")
                .paymentMethod(paymentMethod)
                .skipNotification(true)
                .items(List.of(simpleItem()))
                .build();
    }

    private Slip capturedInsertedSlip() {
        ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper, times(1)).insert(captor.capture());
        return captor.getValue();
    }

    // ====================================================================
    // create() — 既定値・明示値・検証
    // ====================================================================

    @Nested
    @DisplayName("create(): 既定CASH・明示値・不正値拒否・顧客既定から独立")
    class CreateTests {

        @Test
        @DisplayName("paymentMethod省略 + 顧客なし → CASH")
        void testDefaultCash() {
            SlipDTO dto = slipService.create(baseRequest(null, null));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("CASH");
            assertThat(dto.getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("明示 MONTHLY → そのまま永続化 + DTO反映")
        void testExplicitMonthly() {
            SlipDTO dto = slipService.create(baseRequest("MONTHLY", null));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(dto.getPaymentMethod()).isEqualTo("MONTHLY");
        }

        @Test
        @DisplayName("不正値 CHECK → IllegalArgumentException (HTTP 400)")
        void testInvalidMethodRejected() {
            assertThatThrownBy(() -> slipService.create(baseRequest("CHECK", null)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("paymentMethod");

            verify(slipMapper, never()).insert(any(Slip.class));
        }

        @Test
        @DisplayName("省略時は顧客既定 MONTHLY を採らず CASH")
        void testCustomerDefaultDoesNotOverrideCash() {
            when(customerMapper.selectById(7L)).thenReturn(
                    Customer.builder().id(7L).name("法人顧客")
                            .defaultPaymentMethod("MONTHLY").build());

            slipService.create(baseRequest(null, 7L));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("D1: 明示 TRANSFER は顧客既定 MONTHLY より優先（顧客行は種別判定で1回だけ引く）")
        void testExplicitOverridesCustomerDefault() {
            when(customerMapper.selectById(7L)).thenReturn(
                    Customer.builder().id(7L).name("法人顧客")
                            .defaultPaymentMethod("MONTHLY").build());

            slipService.create(baseRequest("TRANSFER", 7L));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("TRANSFER");
            // M1 以降、顧客行は「売り先フラグ」の判定のために必ず 1 回だけ引かれる。
            // 「明示値優先」は DB を引かないことではなく、引いた既定を採用しないことで示す。
            // 支払方法と種別で 2 回引かないことも同時に固定する（重複クエリの再発防止）。
            verify(customerMapper, times(1)).selectById(7L);
            assertThat(capturedInsertedSlip().getSlipType()).isEqualTo("PURCHASE");
        }

        @Test
        @DisplayName("D1: 顧客既定が未設定なら CASH")
        void testCustomerWithoutDefaultFallsBackToCash() {
            when(customerMapper.selectById(8L)).thenReturn(
                    Customer.builder().id(8L).name("個人顧客").build());

            slipService.create(baseRequest(null, 8L));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("CASH");
        }

@Test
        @DisplayName("M1: 顧客の売り先フラグ → SALE（顧客名は一切見ない）")
        void testSalesPartnerFlagResolvesSale() {
            when(customerMapper.selectById(9L)).thenReturn(
                    Customer.builder().id(9L).name("北村金属(株)")
                            .isSalesPartner(true).build());

            slipService.create(baseRequest(null, 9L));

            // 旧実装は顧客名が 6 件のハードコード一覧と完全一致したときだけ SALE にしていたため、
            // 「北村金属(株)」27件¥375,173,511 のような表記ゆれは全て仕入に落ちていた。
            assertThat(capturedInsertedSlip().getSlipType()).isEqualTo("SALE");
        }

@Test
        @DisplayName("M1: SALE は顧客既定が MONTHLY でも paymentMethod=CASH に固定")
        void testSaleForcesCashEvenForMonthlyCustomer() {
            when(customerMapper.selectById(9L)).thenReturn(
                    Customer.builder().id(9L).name("東光金属")
                            .defaultPaymentMethod("MONTHLY")
                            .isSalesPartner(true).build());

            slipService.create(baseRequest(null, 9L));

            Slip inserted = capturedInsertedSlip();
            assertThat(inserted.getSlipType()).isEqualTo("SALE");
            // 売り伝票は記帳できず買掛金にもならない。月結が載ると帳の口径が読めなくなる
            assertThat(inserted.getPaymentMethod()).isEqualTo("CASH");
        }

@Test
        @DisplayName("M1: slipType は大文字化して検証 — 'sale' は受理、未知値は400")
        void testSlipTypeIsNormalizedAndValidated() {
            // 小文字は後段の "SALE".equals(...) を全て素通りして仕入扱いになり、
            // 画面と DTO だけが「売」に見える。最も見つけにくい壊れ方なので大文字化する。
            CreateSlipRequest lower = baseRequest(null, null);
            lower.setSlipType("sale");
            slipService.create(lower);
            assertThat(capturedInsertedSlip().getSlipType()).isEqualTo("SALE");

            CreateSlipRequest bogus = baseRequest(null, null);
            bogus.setSlipType("URIAGE");
            assertThatThrownBy(() -> slipService.create(bogus))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("slipType");
        }
    }

    // ====================================================================
    // update() — 明示更新・無指定は維持
    // ====================================================================

    @Nested
    @DisplayName("update(): 明示更新・無指定は既存維持")
    class UpdateTests {

        private Slip savedSlip(String paymentMethod) {
            return Slip.builder()
                    .id(30L).slipNo(40300)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerId(1L).customerName("テスト顧客")
                    .totalAmount(new BigDecimal("2500"))
                    .status("SAVED").slipType("PURCHASE")
                    .paymentMethod(paymentMethod)
                    .build();
        }

        @Test
        @DisplayName("明示 MONTHLY で更新される")
        void testUpdateExplicit() {
            when(slipMapper.selectById(30L)).thenReturn(savedSlip("CASH"));

            slipService.update(30L, baseRequest("MONTHLY", 1L));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("MONTHLY");
        }

        @Test
        @DisplayName("無指定なら既存 TRANSFER を維持")
        void testUpdateKeepsExisting() {
            when(slipMapper.selectById(30L)).thenReturn(savedSlip("TRANSFER"));

            slipService.update(30L, baseRequest(null, 1L));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("TRANSFER");
        }

        @Test
        @DisplayName("不正値は拒否（検証は取得より先 — 何も変更されない）")
        void testUpdateInvalidRejected() {
            assertThatThrownBy(() -> slipService.update(30L, baseRequest("PAYPAY", 1L)))
                    .isInstanceOf(IllegalArgumentException.class);

            verify(slipMapper, never()).selectById(30L);
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

@Test
        @DisplayName("M1: slipType 無指定の更新は既存 SALE を維持（黙って仕入に反転させない）")
        void testUpdateWithoutSlipTypeKeepsExistingSale() {
            Slip sale = savedSlip("CASH");
            sale.setSlipType("SALE");
            when(slipMapper.selectById(30L)).thenReturn(sale);

            // baseRequest は slipType を持たない = VBA・旧クライアントからの更新に相当
            slipService.update(30L, baseRequest(null, 1L));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            // 反転すると売り（お金が入る）が仕入（お金が出る）になり、締めの誤差が金額の2倍になる
            assertThat(captor.getValue().getSlipType()).isEqualTo("SALE");
        }

@Test
        @DisplayName("M1: 明示 PURCHASE で誤判定した SALE 伝票を訂正できる")
        void testUpdateCanCorrectSaleToPurchase() {
            Slip sale = savedSlip("CASH");
            sale.setSlipType("SALE");
            when(slipMapper.selectById(30L)).thenReturn(sale);

            CreateSlipRequest req = baseRequest("MONTHLY", 1L);
            req.setSlipType("PURCHASE");
            slipService.update(30L, req);

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            // 旧 update() は setSlipType を一度も呼ばず、誤判定を Web から直す手段が無かった
            assertThat(captor.getValue().getSlipType()).isEqualTo("PURCHASE");
            // PURCHASE に戻れば支払方法の明示指定も通る（SALE のときは CASH に固定される）
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("MONTHLY");
        }

        @Test
        @DisplayName("5円取整(買い専用)は旧SALE伝票(tax_rate NULL)の更新には効かない"
                + "（大王の裁定 2026-08-21 — このガードが無いと売りの受取額が黙って減る）")
        void testLegacySaleSlipUpdateNotRoundedToFive() {
            // V25 より前に記録された売り伝票: tax_rate は NULL のまま、slip_type は SALE
            Slip legacySale = savedSlip("CASH");
            legacySale.setSlipType("SALE");
            legacySale.setTaxRate(null);
            when(slipMapper.selectById(30L)).thenReturn(legacySale);

            // 95.3kg × 25円 = floor(2382.5) = 2382（5の倍数ではない → 取整されると2380になってしまう）
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(1L)
                    .productName("アルミ")
                    .grossWeight(new BigDecimal("95.3"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();
            CreateSlipRequest req = CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("操作員X")
                    .skipNotification(true)
                    .items(List.of(item))
                    .build();

            slipService.update(30L, req);

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            // 取整されていれば2380になる。売りは対象外なので2382のまま（既存の内税フォールバックの口径も不変）
            assertThat(captor.getValue().getTotalAmount()).isEqualByComparingTo("2382");
        }
    }

    // ====================================================================
    // createFromVba() — 既定CASH・明示受け入れ
    // ====================================================================

    @Nested
    @DisplayName("createFromVba(): 既定CASH・明示受け入れ")
    class VbaTests {

        private CreateSlipRequest vbaRequest(String paymentMethod) {
            return CreateSlipRequest.builder()
                    .slipNo(40400)
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("操作員X")
                    .paymentMethod(paymentMethod)
                    .items(List.of(simpleItem()))
                    .build();
        }

        @Test
        @DisplayName("VBA同期は省略時 CASH（顧客既定は参照しない）")
        void testVbaDefaultCash() {
            when(slipMapper.selectOne(any())).thenReturn(null);

            slipService.createFromVba(vbaRequest(null));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("VBA同期で明示 TRANSFER を受け入れる")
        void testVbaExplicitTransfer() {
            when(slipMapper.selectOne(any())).thenReturn(null);

            slipService.createFromVba(vbaRequest("TRANSFER"));

            assertThat(capturedInsertedSlip().getPaymentMethod()).isEqualTo("TRANSFER");
        }
    }

    // ====================================================================
    // D2 — 旧UI互換: paymentType=TRANSFER ミラー
    // ====================================================================

    @Nested
    @DisplayName("D2: paymentType=TRANSFER → paymentMethod ミラー")
    class PaymentTypeMirrorTests {

        private Slip savedSlip(Long id, String status, String paymentMethod) {
            return Slip.builder()
                    .id(id).slipNo(40500)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerId(1L).customerName("テスト顧客")
                    .totalAmount(new BigDecimal("2500"))
                    .status(status).slipType("PURCHASE")
                    .paymentMethod(paymentMethod)
                    .build();
        }

        @Test
        @DisplayName("markAsPrinted(TRANSFER): CASH伝票 → paymentMethod=TRANSFER にミラー")
        void testMarkPrintedMirrorsTransfer() {
            when(slipMapper.selectById(40L)).thenReturn(savedSlip(40L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(40L, "TRANSFER");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("TRANSFER");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("TRANSFER");
        }

        @Test
        @DisplayName("W3: markAsPrinted(TRANSFER) は MONTHLY 伝票も上書きする（Fix7b 撤去）")
        void testMarkPrintedOverridesMonthly() {
            // ダイアログが3値になり「MONTHLYを表現できない」前提が消えたため、
            // 「既に MONTHLY なら上書きしない」という回避を外した。
            // 誤タップ対策は画面側（伝票の現在値を既定選択にする）が担う。
            when(slipMapper.selectById(41L)).thenReturn(savedSlip(41L, "SAVED", "MONTHLY"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(41L, "TRANSFER");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("TRANSFER");
        }

        @Test
        @DisplayName("markAsPrinted(CASH): paymentMethod はそのまま")
        void testMarkPrintedCashNoMirror() {
            when(slipMapper.selectById(42L)).thenReturn(savedSlip(42L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(42L, "CASH");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("executeActions(print, TRANSFER): ミラーが効く")
        void testExecuteActionsMirrorsTransfer() {
            when(slipMapper.selectById(43L)).thenReturn(savedSlip(43L, "SAVED", null));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.executeActions(43L, Map.of("print", true, "paymentType", "TRANSFER"));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, atLeastOnce()).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("TRANSFER");
        }

        @Test
        @DisplayName("Fix7b: 記帳前の TRANSFER→CASH 戻しが payment_method に反映される（双方向ミラー）")
        void testMarkPrintedRevertsToCashBeforeConfirm() {
            // 印刷時に誤ってTRANSFERにした後、記帳前にCASHへ戻すケース
            Slip slip = savedSlip(44L, "PRINTED", "TRANSFER");
            slip.setPaymentType("TRANSFER");
            when(slipMapper.selectById(44L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(44L, "CASH");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("CASH");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("Fix7a: 記帳済み（LEDGER_CONFIRMED）伝票はミラーしない（警告のみ・paymentTypeは更新）")
        void testNoMirrorAfterLedgerConfirmed() {
            Slip slip = savedSlip(45L, "LEDGER_CONFIRMED", "CASH");
            slip.setPaymentType("CASH");
            when(slipMapper.selectById(45L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(45L, "TRANSFER");

            // paymentType（表示用の旧フィールド）は更新されるが、
            // 権威フィールド paymentMethod は台帳スナップショットとの整合を守り不変
            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("TRANSFER");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("W3: markAsPrinted(CASH) は MONTHLY 伝票を現金へ降格できる（現場で決まり直すため）")
        void testCashDowngradesMonthly() {
            // 「月結のつもりだったが、結局その場で現金を払った」を表現できる必要がある。
            // 裏返すと、既定選択の無いダイアログを作るとこの経路で月結が静かに消える。
            // 画面が既定選択を出していることが、この振る舞いの安全装置。
            when(slipMapper.selectById(46L)).thenReturn(savedSlip(46L, "SAVED", "MONTHLY"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(46L, "CASH");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("CASH");
        }

@Test
        @DisplayName("W3: markAsPrinted(MONTHLY): CASH伝票 → paymentMethod=MONTHLY にミラー")
        void testMarkPrintedMirrorsMonthly() {
            when(slipMapper.selectById(48L)).thenReturn(savedSlip(48L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(48L, "MONTHLY");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("MONTHLY");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("MONTHLY");
        }

@Test
        @DisplayName("W3: 記帳済み伝票は MONTHLY でもミラーしない（Fix7a は 3値化後も生きている）")
        void testMonthlyDoesNotMirrorAfterLedgerConfirmed() {
            Slip slip = savedSlip(49L, "LEDGER_CONFIRMED", "CASH");
            slip.setPaymentType("CASH");
            when(slipMapper.selectById(49L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(49L, "MONTHLY");

            // 出納帳の payment_method スナップショットは記帳時点の値が権威。
            // ここでずらすと「現金として点鈔に入った行」が画面上だけ月結になる。
            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("MONTHLY");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("CASH");
        }

@Test
        @DisplayName("W3: 顧客未登録でも非現金へのミラーは止めない（止めると点鈔が伝票額ぶんずれる）")
        void testMonthlyMirrorAllowedWithoutCustomer() {
            Slip slip = savedSlip(50L, "SAVED", "CASH");
            slip.setCustomerId(null);
            when(slipMapper.selectById(50L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(50L, "TRANSFER");

            // 買掛金が立たない事実は記帳時に upsertPayableForSlip が警告として返す。
            // ここで CASH に握り潰すと、現金が出ていない伝票が理論残高に算入される。
            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("TRANSFER");
        }
    }

    // ====================================================================
    // Fix12 — 物理削除時の買掛金残骸処理
    // ====================================================================

    @Nested
    @DisplayName("Fix12: 物理削除は買掛金を孤児にしない")
    class PermanentDeletePayableTests {

        private Slip voidSlip(Long id, int slipNo) {
            return Slip.builder()
                    .id(id).slipNo(slipNo)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerId(9L).customerName("法人顧客A")
                    .totalAmount(new BigDecimal("300000"))
                    .status("VOID").slipType("PURCHASE")
                    .paymentMethod("TRANSFER")
                    .build();
        }

        @Test
        @DisplayName("未払い（paid=0）の買掛金 → 物理削除時に CANCELLED")
        void testPermanentDeleteCancelsUnpaidPayable() {
            Slip slip = voidSlip(60L, 40950);
            when(slipMapper.selectById(60L)).thenReturn(slip);
            com.scrapmetalrecycling.entity.PurchasePayable payable =
                    com.scrapmetalrecycling.entity.PurchasePayable.builder()
                            .id(95L).slipId(60L).status("UNPAID")
                            .amount(new BigDecimal("300000")).paidAmount(BigDecimal.ZERO)
                            .build();
            when(purchasePayableMapper.findBySlipId(60L)).thenReturn(payable);

            slipService.permanentDelete(60L, "管理者");

            ArgumentCaptor<com.scrapmetalrecycling.entity.PurchasePayable> captor =
                    ArgumentCaptor.forClass(com.scrapmetalrecycling.entity.PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CANCELLED");
            verify(slipMapper, times(1)).deleteById(60L);
        }

        @Test
        @DisplayName("一部支払済み（paid>0）の買掛金 → 保持 + 警告（記帳取消経路と同じ規約）")
        void testPermanentDeleteKeepsPaidPayable() {
            Slip slip = voidSlip(61L, 40951);
            when(slipMapper.selectById(61L)).thenReturn(slip);
            com.scrapmetalrecycling.entity.PurchasePayable payable =
                    com.scrapmetalrecycling.entity.PurchasePayable.builder()
                            .id(96L).slipId(61L).status("PARTIAL")
                            .amount(new BigDecimal("300000")).paidAmount(new BigDecimal("100000"))
                            .build();
            when(purchasePayableMapper.findBySlipId(61L)).thenReturn(payable);

            slipService.permanentDelete(61L, "管理者");

            verify(purchasePayableMapper, never()).updateById(
                    any(com.scrapmetalrecycling.entity.PurchasePayable.class));
            verify(slipMapper, times(1)).deleteById(61L);
        }

        @Test
        @DisplayName("買掛金なし（CASH伝票等） → 従来通り削除のみ")
        void testPermanentDeleteWithoutPayable() {
            Slip slip = voidSlip(62L, 40952);
            when(slipMapper.selectById(62L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(62L)).thenReturn(null);

            slipService.permanentDelete(62L, "管理者");

            verify(purchasePayableMapper, never()).updateById(
                    any(com.scrapmetalrecycling.entity.PurchasePayable.class));
            verify(slipMapper, times(1)).deleteById(62L);
        }
    }

    // ====================================================================
    // DTOスナップショット
    // ====================================================================

    @Nested
    @DisplayName("DTO: paymentMethod スナップショット出力")
    class DtoTests {

        @Test
        @DisplayName("getById: paymentMethod を返す")
        void testGetByIdIncludesPaymentMethod() {
            Slip slip = Slip.builder()
                    .id(50L).slipNo(40600)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerName("テスト顧客")
                    .totalAmount(new BigDecimal("2500"))
                    .status("SAVED").slipType("PURCHASE")
                    .paymentMethod("MONTHLY")
                    .build();
            when(slipMapper.selectById(50L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.getById(50L);

            assertThat(dto.getPaymentMethod()).isEqualTo("MONTHLY");
        }

        @Test
        @DisplayName("旧データ(paymentMethod=null)は CASH として返す")
        void testNullMethodNormalizedInDto() {
            Slip slip = Slip.builder()
                    .id(51L).slipNo(40601)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerName("テスト顧客")
                    .totalAmount(new BigDecimal("2500"))
                    .status("SAVED").slipType("PURCHASE")
                    .build();
            when(slipMapper.selectById(51L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.getById(51L);

            assertThat(dto.getPaymentMethod()).isEqualTo("CASH");
        }
    }

    // ====================================================================
    // 支払区分(paymentType)のホワイトリスト
    // ====================================================================

    @Nested
    @DisplayName("支払区分は CASH/MONTHLY/TRANSFER のみ受け付ける（payment_method と同一）")
    class PaymentTypeWhitelistTests {

        private Slip savedSlip(Long id, String status, String paymentMethod) {
            return Slip.builder()
                    .id(id).slipNo(40400)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerId(1L).customerName("テスト顧客")
                    .totalAmount(new BigDecimal("2500"))
                    .status(status).slipType("PURCHASE")
                    .paymentMethod(paymentMethod)
                    .build();
        }

        @Test
        @DisplayName("markAsPrinted: 不正な支払区分は 400 で、伝票には一切触れない")
        void testMarkPrintedRejectsUnknownType() {
            assertThatThrownBy(() -> slipService.markAsPrinted(40L, "PAYPAY"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("paymentType は CASH/MONTHLY/TRANSFER");

            // 検証は取得より前 — 状態を読みにも行かない
            verify(slipMapper, never()).selectById(anyLong());
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("executeActions: 不正な支払区分は 400 で、印刷も記帳も走らない")
        void testExecuteActionsRejectsUnknownType() {
            assertThatThrownBy(() -> slipService.executeActions(43L,
                    Map.of("print", true, "paymentType", "QR")))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("paymentType は CASH/MONTHLY/TRANSFER");

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("W3: 支払区分の白名単は支払方法の白名単と同一集合である")
        void testWhitelistsAreTheSameSet() {
            // 2つの白名単が分岐すると、片方でしか表現できない支払方法が生まれ、
            // 「MONTHLY は上書きしない」のような回避コードが必ず戻ってくる。
            // MONTHLY が支払区分として通ることを、実際に伝票へ書けることで確認する。
            when(slipMapper.selectById(47L)).thenReturn(savedSlip(47L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(47L, "MONTHLY");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isEqualTo("MONTHLY");
            assertThat(captor.getValue().getPaymentMethod()).isEqualTo("MONTHLY");
        }

        @Test
        @DisplayName("null は「未指定」として従来どおり通す")
        void testNullPaymentTypeStillAllowed() {
            when(slipMapper.selectById(40L)).thenReturn(savedSlip(40L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.markAsPrinted(40L, null);

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isNull();
        }

        @Test
        @DisplayName("空文字は null と同じ扱い（未指定）")
        void testBlankPaymentTypeTreatedAsNull() {
            when(slipMapper.selectById(40L)).thenReturn(savedSlip(40L, "SAVED", "CASH"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(40L, "");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentType()).isNull();
        }
    }
}
