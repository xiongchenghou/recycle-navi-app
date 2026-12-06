package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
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
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 楽観ロック(V17)の初期バージョン配管テスト（SLIP-1）
 *
 * <p>建票応答に version が載らないと、前端はそれを保持できず、次の更新で送り返せない。
 * update() の「version が来ていれば検査する」というガードは前方互換のため null を素通し
 * させるので、結果として<b>建てた本人の再保存だけ楽観ロックが効かない</b>という穴になる。
 * A が建て → B が取引履歴から直し → A が再保存、で B の修正が無言で消えていた。</p>
 *
 * <p>ここで固定するのは3点:</p>
 * <ol>
 *   <li>create() の返す version が null ではなく 0 であること（DB DEFAULT 任せにしない）</li>
 *   <li>その版数をそのまま送り返せば競合にならないこと（往復が成立する）</li>
 *   <li>その版数が古くなっていれば 409 で弾かれること（＝穴が塞がっている証明）</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 楽観ロックの初期バージョン(SLIP-1)")
class SlipServiceOptimisticLockTest {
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
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        // update() の writeSlipNameColumns が LambdaUpdateWrapper を使う。他の試験が先に流れないと
        // 「can not find lambda cache」で落ちる（順番に依存していた・単独実行で再現）
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(
                        new com.baomidou.mybatisplus.core.MybatisConfiguration(), ""), Slip.class);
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
        // 実機ではインターセプタが version 条件を付ける。ここでは「衝突していない＝1行」を既定にする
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

    /** DB 上の伝票（version は「誰がどこまで触ったか」を表す） */
    private Slip slipInDb(Integer version) {
        return Slip.builder()
                .id(5L).slipNo(90001)
                .transactionDate(LocalDateTime.of(2026, 7, 31, 10, 0))
                .customerId(1L).customerName("テスト顧客")
                .totalAmount(new BigDecimal("2500"))
                .status("SAVED").slipType("PURCHASE")
                .paymentMethod("CASH")
                .version(version)
                .build();
    }

    private Slip capturedInsertedSlip() {
        ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper, times(1)).insert(captor.capture());
        return captor.getValue();
    }

    @Test
    @DisplayName("create(): 返す version は null ではなく 0（前端が次の更新で送り返せる）")
    void createReturnsInitialVersionZero() {
        SlipDTO dto = slipService.create(baseRequest());

        assertThat(dto.getVersion())
                .as("null だと前端は版数を保持できず、更新時に送れないため楽観ロックが無効化される")
                .isNotNull()
                .isEqualTo(0);
        assertThat(capturedInsertedSlip().getVersion())
                .as("DB DEFAULT 任せにせず、insert する実体そのものに 0 を載せる")
                .isEqualTo(0);
    }

    @Test
    @DisplayName("建票直後の再保存: 受け取った version をそのまま送れば競合にならない")
    void updateWithVersionReturnedByCreatePasses() {
        SlipDTO created = slipService.create(baseRequest());

        // 誰も触っていない状態の DB
        when(slipMapper.selectById(5L)).thenReturn(slipInDb(created.getVersion()));

        CreateSlipRequest update = baseRequest();
        update.setVersion(created.getVersion());

        assertThatCode(() -> slipService.update(5L, update)).doesNotThrowAnyException();
        verify(slipMapper, times(1)).updateById(any(Slip.class));
    }

    @Test
    @DisplayName("建票 → 他端末が先に更新 → こちらが保存: 版数不一致を 409 として弾く")
    void staleVersionFromCreateIsRejected() {
        SlipDTO created = slipService.create(baseRequest());

        // B 端末が取引履歴から開いて先に保存した後の DB（version が進んでいる）
        when(slipMapper.selectById(5L)).thenReturn(slipInDb(9));

        CreateSlipRequest update = baseRequest();
        update.setVersion(created.getVersion());   // 建票時に受け取った版数をそのまま送る

        assertThatThrownBy(() -> slipService.update(5L, update))
                .as("create が version を返さないと null が送られ、競合検査ごと素通りしていた")
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("他の端末で更新されています");

        // 明細に触れる前に弾くこと（更新も走らない）
        verify(slipMapper, never()).updateById(any(Slip.class));
    }

    @Test
    @DisplayName("VBA同期経路はこの修正の対象外（version を触らない）")
    void vbaCreatePathIsUntouched() {
        when(slipMapper.selectOne(any())).thenReturn(null);

        slipService.createFromVba(CreateSlipRequest.builder()
                .slipNo(49999)
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("操作員X")
                .items(List.of(simpleItem()))
                .build());

        assertThat(capturedInsertedSlip().getVersion())
                .as("Excel は version を持たない。修正は Web 作成経路(createInternal)だけに閉じている")
                .isNull();
    }
}
