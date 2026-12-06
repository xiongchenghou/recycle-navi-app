package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeAll;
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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * M3（保存の冪等キー / V21）と UPD（updateById 返り値ガード）のテスト。
 *
 * <h2>M3 が守るもの</h2>
 * 「サーバーは保存済み・ブラウザはエラー」→ 操作員が再送 → 同じ取引が2枚 という
 * 二重発行を、タブ単位の冪等キーで塞ぐ。2枚目は現金も出納帳も汚さないが、
 * 伝票統計と税理士の仕入CSVが1件多くなり、欠番監視では検出できない。
 *
 * <h2>UPD が守るもの</h2>
 * V17 の楽観ロック導入後、updateById は競合時に例外ではなく 0 行を返す。
 * 返り値を見ない呼び出しは「出納帳・在庫・監査ログだけ書けて伝票状態は古いまま」
 * という分裂を黙って作る — 0 なら投げてトランザクションごと巻き戻す。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 冪等キー(M3/V21) と updateById ガード(UPD)")
class SlipServiceIdempotencyAndGuardTest {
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
    private ShipmentService shipmentService;

    @Mock
    private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;

    /** 作廃時に補打キューの死に行を閉じる（SlipService.closePrintTasksForVoidedSlip） */
    @Mock
    private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;

    @Mock
    private PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    /**
     * 改単の経路は {@code LambdaUpdateWrapper<Slip>} を組む。列名の解決は MyBatis-Plus の JVM 静的キャッシュ頼みで、
     * 純 Mockito のこの類は自分で張らないと「先に走った別の類が張ってくれた」ときしか通らない
     * （単独実行・fork の割り振りが変わった CI で {@code can not find lambda cache for this entity [Slip]}・#1758 で実際に赤）。
     */
    @BeforeAll
    static void initTableInfo() {
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(
                        new com.baomidou.mybatisplus.core.MybatisConfiguration(), ""), Slip.class);
    }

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
        // 競合していない状態を既定にする。競合系テストは個別に thenReturn(0) で上書き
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

    private CreateSlipRequest baseRequest() {
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("操作員X")
                .paymentMethod("CASH")
                .skipNotification(true)
                .items(List.of(simpleItem()))
                .build();
    }

    private Slip slipInDb(Long id, Integer slipNo, String status) {
        return Slip.builder()
                .id(id).slipNo(slipNo)
                .transactionDate(LocalDateTime.of(2026, 8, 2, 10, 0))
                .customerId(1L).customerName("テスト顧客")
                .plateNo("1234").operatorName("操作員X")
                .totalAmount(new BigDecimal("2500"))
                .taxAmount(new BigDecimal("227"))
                .status(status).slipType("PURCHASE")
                .paymentMethod("CASH")
                .version(0)
                .build();
    }

    // ====================================================================
    //  M3: 冪等キー
    // ====================================================================

    @Nested
    @DisplayName("M3: 保存の冪等キー（二重発行防止）")
    class IdempotencyKey {

        @Test
        @DisplayName("同じキーの伝票が既にあれば新規作成せず既存を返す（再送＝2枚目を作らない）")
        void resendWithSameKeyReturnsExistingSlip() {
            Slip existing = slipInDb(7L, 90005, "SAVED");
            existing.setClientRequestKey("tab-abc-123");
            when(slipMapper.selectOne(any())).thenReturn(existing);

            CreateSlipRequest request = baseRequest();
            request.setClientRequestKey("tab-abc-123");

            SlipDTO dto = slipService.create(request);

            assertThat(dto.getSlipNo())
                    .as("返るのは1枚目の伝票そのもの")
                    .isEqualTo(90005);
            verify(slipMapper, never()).insert(any(Slip.class));
            verify(slipAuditService, never()).logAction(any(), eq("CREATE"), any(), any());
        }

        @Test
        @DisplayName("初回保存はキーを実体に焼き付けて insert する（同時二重送信は一意インデックスが弾く）")
        void firstSaveBakesKeyIntoRow() {
            when(slipMapper.selectOne(any())).thenReturn(null);

            CreateSlipRequest request = baseRequest();
            request.setClientRequestKey("tab-abc-123");

            slipService.create(request);

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getClientRequestKey())
                    .as("キーが行に無いと、次の再送で引き当てられない")
                    .isEqualTo("tab-abc-123");
        }

        @Test
        @DisplayName("キー無し（VBA・旧クライアント）は引き当ても焼き付けもしない")
        void withoutKeyBehavesAsBefore() {
            slipService.create(baseRequest());

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getClientRequestKey()).isNull();
            // 採番候補の重複確認は1回必要。キー引き当て分の余計な selectOne は走らない。
            verify(slipMapper, times(1)).selectOne(any());
        }
    }

    // ====================================================================
    //  UPD: updateById ガード
    // ====================================================================

    @Nested
    @DisplayName("UPD: updateById が 0 行なら分裂状態を作らず 409 として投げる")
    class UpdateGuard {

        @Test
        @DisplayName("delete(): 競合で 0 行なら投げる（出納帳取消だけ残して伝票が VOID にならない事故を防ぐ）")
        void deleteThrowsOnConflict() {
            when(slipMapper.selectById(5L)).thenReturn(slipInDb(5L, 90001, "SAVED"));
            when(slipMapper.updateById(any(Slip.class))).thenReturn(0);

            assertThatThrownBy(() -> slipService.delete(5L, "理由", "操作員X"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("他の端末で更新されています");
        }

        @Test
        @DisplayName("markAsPrinted(): 競合で 0 行なら投げる（印刷済みの見かけと DB 状態の分裂を防ぐ）")
        void markAsPrintedThrowsOnConflict() {
            when(slipMapper.selectById(5L)).thenReturn(slipInDb(5L, 90001, "SAVED"));
            when(slipMapper.updateById(any(Slip.class))).thenReturn(0);

            assertThatThrownBy(() -> slipService.markAsPrinted(5L, "CASH"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("他の端末で更新されています");
        }

        @Test
        @DisplayName("batchVoid(): 競合は skip ではなく全件中止（既に実行済みの出納帳取消ごと巻き戻すため）")
        void batchVoidAbortsEntirelyOnConflict() {
            when(slipMapper.selectById(7L)).thenReturn(slipInDb(7L, 90001, "SAVED"));
            when(slipMapper.selectById(8L)).thenReturn(slipInDb(8L, 90002, "SAVED"));
            when(slipMapper.updateById(any(Slip.class))).thenReturn(0);

            assertThatThrownBy(() -> slipService.batchVoid(List.of(7L, 8L), "一括作廃", "操作員X"))
                    .as("skip して続行すると『出納帳は消えたのに伝票は VOID でない』ままコミットされる")
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("1件も作廃していません");
        }

        @Test
        @DisplayName("batchVoid(): 競合時、売掛金派生出荷の削除は1件も実行されていない"
                + "（即時独立コミットのため全体巻き戻しでも取り消せない副作用）")
        void batchVoidDoesNotLeakArRemovalOnConflict() {
            Slip sale1 = slipInDb(7L, 90001, "SAVED");
            sale1.setSlipType("SALE");
            Slip sale2 = slipInDb(8L, 90002, "SAVED");
            sale2.setSlipType("SALE");
            when(slipMapper.selectById(7L)).thenReturn(sale1);
            when(slipMapper.selectById(8L)).thenReturn(sale2);
            // 1件目は成功、2件目で競合
            when(slipMapper.updateById(any(Slip.class))).thenReturn(1).thenReturn(0);

            assertThatThrownBy(() -> slipService.batchVoid(List.of(7L, 8L), "一括作廃", "操作員X"))
                    .hasMessageContaining("1件も作廃していません");

            verify(shipmentService, never()).removeDerivedShipmentBySlipId(anyLong());
        }

        @Test
        @DisplayName("batchVoid(): 全件成功したときだけ、ループの後で売掛金派生出荷を削除する")
        void batchVoidRemovesArDerivedShipmentsAfterAllSucceed() {
            Slip sale = slipInDb(7L, 90001, "SAVED");
            sale.setSlipType("SALE");
            when(slipMapper.selectById(7L)).thenReturn(sale);

            int count = slipService.batchVoid(List.of(7L), "一括作廃", "操作員X");

            assertThat(count).isEqualTo(1);
            verify(shipmentService).removeDerivedShipmentBySlipId(7L);
        }

        @Test
        @DisplayName("batchVoid(): 記帳取消（CMS側）の競合も型で選別され、全件中止になる"
                + "（素の IllegalStateException だと generic catch に吞まれ 500 で死んでいた）")
        void batchVoidAbortsOnCmsSideConflict() {
            Slip confirmed = slipInDb(7L, 90001, "LEDGER_CONFIRMED");
            when(slipMapper.selectById(7L)).thenReturn(confirmed);
            when(cashManagementService.cancelLedgerBySlipId(7L))
                    .thenThrow(new com.scrapmetalrecycling.exception.SlipConflictException(
                            "この伝票は他の端末で更新されています。"));

            assertThatThrownBy(() -> slipService.batchVoid(List.of(7L), "一括作廃", "操作員X"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("1件も作廃していません");
        }
    }

    // ====================================================================
    //  L6 派生: update() は customerId 無指定で既存リンクを外さない
    // ====================================================================

    @Nested
    @DisplayName("L6派生: update() の顧客リンクは「無指定は既存維持」")
    class CustomerLinkKeep {

        private CreateSlipRequest updateRequest(Long customerId) {
            CreateSlipRequest request = baseRequest();
            request.setCustomerId(customerId);
            request.setVersion(0);
            return request;
        }

        @Test
        @DisplayName("customerId=null の再保存で既存リンクが NULL に解绑されない")
        void nullCustomerIdKeepsExistingLink() {
            when(slipMapper.selectById(5L)).thenReturn(slipInDb(5L, 90001, "SAVED"));

            slipService.update(5L, updateRequest(null));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(captor.capture());
            assertThat(captor.getValue().getCustomerId())
                    .as("Web に『顧客リンクを外す』操作は無い。null は常に『知らない』であって『外せ』ではない")
                    .isEqualTo(1L);
        }

        @Test
        @DisplayName("明示的に別の顧客を指定すれば従来どおり差し替わる")
        void explicitCustomerIdStillReplaces() {
            when(slipMapper.selectById(5L)).thenReturn(slipInDb(5L, 90001, "SAVED"));

            slipService.update(5L, updateRequest(2L));

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(captor.capture());
            assertThat(captor.getValue().getCustomerId()).isEqualTo(2L);
        }

        @Test
        @DisplayName("無指定維持でも顧客統計の差分補償は維持したリンク先で走る（消えない）")
        void statsCompensationUsesKeptLink() {
            when(slipMapper.selectById(5L)).thenReturn(slipInDb(5L, 90001, "SAVED"));

            slipService.update(5L, updateRequest(null));

            verify(customerMapper).revertTransactionStats(eq(1L), any());
            verify(customerMapper).updateTransactionStats(eq(1L), any(), any());
        }
    }

    // ====================================================================
    //  P04 契約: 在庫 OUTBOUND は NESTED（同じ接続の savepoint）
    // ====================================================================

    @Nested
    @DisplayName("P04 契約: SALE 付帯の在庫 OUTBOUND は伝票トランザクションを巻き込まない")
    class OutboundTransactionBoundary {

        @Test
        @DisplayName("InventoryService の SALE 付帯 2 経路は NESTED（savepoint）")
        void outboundWritesAreNestedSavepoints() throws NoSuchMethodException {
            // モックにはトランザクションが無いので隔離そのものは単体で再現できない。
            // 退行の引き金だけを固定する: 注解が外れる（REQUIRED）と SlipService 側の
            // try/catch は効かなくなり「在庫作成の失敗で伝票ごと消え、番号が永久欠番」に戻る。
            // REQUIRES_NEW に戻すと 2 本目の接続を要求し、同時保存でプールが自己デッドロックする。
            for (String name : java.util.List.of("createOutboundFromSaleSlip", "refreshOutboundFromSaleSlip")) {
                var m = InventoryService.class.getMethod(name, Slip.class);
                var tx = m.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
                assertThat(tx).as("%s: メソッドレベル @Transactional が必要", name).isNotNull();
                assertThat(tx.propagation()).as(name)
                        .isEqualTo(org.springframework.transaction.annotation.Propagation.NESTED);
            }
        }
    }
}
