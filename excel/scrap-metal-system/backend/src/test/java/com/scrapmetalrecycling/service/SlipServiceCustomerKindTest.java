package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import jakarta.validation.Validation;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 開単で選んだ客の種別（大王 2026-10-14・裁定 Q2/Q3）。
 *
 * <ul>
 *   <li>Q3: 伝票の区分の控え（V42）は 選んだ種別 &gt; 档案の種別 &gt; 名前からの推定</li>
 *   <li>Q2: 档案の種別が空のときだけ選んだ値を写し、変更履歴に「開単で記入」(SLIP_ENTRY) を残す。既にある種別は変えない</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 開単で選んだ客の種別（Q2/Q3）")
class SlipServiceCustomerKindTest {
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
    @Mock private ShipmentService shipmentService;
    @InjectMocks private SlipService slipService;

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
            ((Slip) inv.getArgument(0)).setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            ((SlipItem) inv.getArgument(0)).setId(100L);
            return 1;
        });
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
    }

    private CreateSlipRequest request(Long customerId, String name, String chosenKind) {
        return CreateSlipRequest.builder()
                .customerId(customerId)
                .customerName(name)
                .plateNo("1234")
                .operatorName("操作員X")
                .skipNotification(true)
                .customerKind(chosenKind)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productId(1L).productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100")).emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25")).build()))
                .build();
    }

    private void customer(long id, String name, String storedKind) {
        when(customerMapper.selectById(id)).thenReturn(Customer.builder().id(id).name(name).customerKind(storedKind).build());
    }

    private Slip inserted() {
        ArgumentCaptor<Slip> c = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(c.capture());
        return c.getValue();
    }

    @Test
    @DisplayName("Q3: 選んだ種別が名前の推定に勝つ（個人名でも「法人」を選べば控えは法人）／档案の空欄へ写す")
    void chosenKindWinsOverNameGuess() {
        customer(7L, "山田太郎", null);
        slipService.create(request(7L, "山田太郎", "CORPORATE"));
        assertThat(inserted().getCustomerCategory()).isEqualTo("CORPORATE");
        verify(customerMapper).fillCustomerKindIfBlank(eq(7L), eq("CORPORATE"), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("Q3: 選んでいなければ档案の種別（株式会社の名でも档案が「その他」ならその他）。档案には触らない")
    void storedKindWinsOverNameGuess() {
        customer(7L, "株式会社テスト", "SOLE_PROPRIETOR");
        slipService.create(request(7L, "株式会社テスト", null));
        assertThat(inserted().getCustomerCategory()).isEqualTo("SOLE_PROPRIETOR");
        verify(customerMapper, never()).fillCustomerKindIfBlank(anyLong(), anyString(), any());
    }

    @Test
    @DisplayName("選んでおらず档案も空なら従来どおり名前から推す")
    void noChoiceNoStoredFallsBackToNameGuess() {
        customer(7L, "株式会社テスト", null);
        slipService.create(request(7L, "株式会社テスト", null));
        assertThat(inserted().getCustomerCategory()).isEqualTo("CORPORATE");
    }

    @Test
    @DisplayName("新客（顧客なし）で選んだ種別は控えに載り、档案の補完は走らない")
    void newCustomerChosenKindOnSnapshotOnly() {
        slipService.create(request(null, "山田太郎", "SOLE_PROPRIETOR"));
        assertThat(inserted().getCustomerCategory()).isEqualTo("SOLE_PROPRIETOR");
        verify(customerMapper, never()).fillCustomerKindIfBlank(anyLong(), anyString(), any());
    }

    @Test
    @DisplayName("Q2: 档案が空で写せたときだけ変更履歴へ「開単で記入」(SLIP_ENTRY) を 1 行。写せなければ（既に種別あり）書かない")
    void traceOnlyWhenFilled() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        org.springframework.test.util.ReflectionTestUtils.setField(slipService, "counterJdbc", jdbc);
        customer(7L, "山田太郎", null);
        when(customerMapper.fillCustomerKindIfBlank(eq(7L), eq("CORPORATE"), any())).thenReturn(1);
        slipService.create(request(7L, "山田太郎", "CORPORATE"));
        verify(jdbc).update(argThat((String sql) -> sql.startsWith("INSERT INTO customer_events")),
                eq(7L), eq(CustomerService.CONTACT_INFO_CHANGE),
                argThat((Object c) -> c.toString().contains("\"source\":\"SLIP_ENTRY\"") && c.toString().contains("\"field\":\"customerKind\"")
                        && c.toString().contains("\"to\":\"CORPORATE\"")),
                eq("操作員X"), any());

        clearInvocations(jdbc, slipMapper);
        when(customerMapper.fillCustomerKindIfBlank(eq(7L), eq("CORPORATE"), any())).thenReturn(0);
        slipService.create(request(7L, "山田太郎", "CORPORATE"));
        verify(jdbc, never()).update(argThat((String sql) -> sql.startsWith("INSERT INTO customer_events")),
                any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("update: 選び直した種別で控えを書き換え、档案の空欄へ写す")
    void updateUsesChosenKind() {
        when(slipMapper.selectById(30L)).thenReturn(Slip.builder()
                .id(30L).slipNo(40300).transactionDate(LocalDateTime.of(2026, 10, 14, 10, 0))
                .customerId(7L).customerName("山田太郎").customerCategory("INDIVIDUAL")
                .totalAmount(new BigDecimal("2500")).status("SAVED").slipType("PURCHASE").paymentMethod("CASH").build());
        slipService.update(30L, request(7L, "山田太郎", "CORPORATE"));
        ArgumentCaptor<Slip> c = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).updateById(c.capture());
        assertThat(c.getValue().getCustomerCategory()).isEqualTo("CORPORATE");
        verify(customerMapper).fillCustomerKindIfBlank(eq(7L), eq("CORPORATE"), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("update: 選んでいなければ档案の種別（株式会社の名でも档案が「その他」ならその他）")
    void updateWithoutChoiceUsesStoredKind() {
        when(slipMapper.selectById(30L)).thenReturn(Slip.builder()
                .id(30L).slipNo(40300).transactionDate(LocalDateTime.of(2026, 10, 14, 10, 0))
                .customerId(7L).customerName("株式会社テスト").customerCategory("CORPORATE")
                .totalAmount(new BigDecimal("2500")).status("SAVED").slipType("PURCHASE").paymentMethod("CASH").build());
        customer(7L, "株式会社テスト", "SOLE_PROPRIETOR");
        slipService.update(30L, request(7L, "株式会社テスト", null));
        ArgumentCaptor<Slip> c = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).updateById(c.capture());
        assertThat(c.getValue().getCustomerCategory()).isEqualTo("SOLE_PROPRIETOR");
    }

    @Test
    @DisplayName("🔴 Q3 補足（大王 10-14）: VBA（Excel）の新規伝票は档案の種別を見ず、従来どおり名前から推す")
    void vbaCreateIgnoresStoredKind() {
        when(slipMapper.selectOne(any())).thenReturn(null);
        when(customerMapper.selectOne(any())).thenReturn(
                Customer.builder().id(37820L).name("（株）クラフト").customerKind("SOLE_PROPRIETOR").build());
        slipService.createFromVba(CreateSlipRequest.builder()
                .slipNo(40500).customerName("(株)クラフト").plateNo("1484").operatorName("操作員X").slipType("PURCHASE")
                .items(request(null, "x", null).getItems()).build());
        assertThat(inserted().getCustomerCategory()).isEqualTo("CORPORATE");
        verify(customerMapper, never()).fillCustomerKindIfBlank(anyLong(), anyString(), any());
    }

    @Test
    @DisplayName("🔴 Q3 補足（大王 10-14）: VBA（Excel）の再送も档案の種別を見ない")
    void vbaResendIgnoresStoredKind() {
        when(slipMapper.selectOne(any())).thenReturn(Slip.builder()
                .id(5L).slipNo(40500).version(1).status("PRINTED").slipType("PURCHASE").customerName("（株）クラフト")
                .transactionDate(LocalDateTime.of(2026, 7, 1, 10, 0)).totalAmount(new BigDecimal("2500")).build());
        customer(37820L, "（株）クラフト", "SOLE_PROPRIETOR");
        slipService.syncFromVba(CreateSlipRequest.builder()
                .slipNo(40500).customerId(37820L).customerName("(株)クラフト").plateNo("1484").operatorName("操作員X")
                .transactionDateTime("2026-07-01 10:00:00").updateIfExists(true)
                .items(request(null, "x", null).getItems()).build());
        ArgumentCaptor<Slip> c = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).updateById(c.capture());
        assertThat(c.getValue().getCustomerCategory()).isEqualTo("CORPORATE");
    }

    @Test
    @DisplayName("Q2「只补空白」: 写す SQL は档案の種別が空（IS NULL）で統合済みでない行だけ")
    void fillSqlOnlyTouchesBlankKind() throws Exception {
        String sql = String.join(" ", CustomerMapper.class
                .getMethod("fillCustomerKindIfBlank", Long.class, String.class, LocalDateTime.class)
                .getAnnotation(org.apache.ibatis.annotations.Update.class).value());
        assertThat(sql).contains("customer_kind IS NULL").contains("merged_into_customer_id IS NULL");
    }

    @Test
    @DisplayName("3 値以外の種別は入口で断る")
    void rejectsUnknownKind() {
        try (var f = Validation.buildDefaultValidatorFactory()) {
            var v = f.getValidator();
            assertThat(v.validateProperty(request(7L, "x", "FOO"), "customerKind")).hasSize(1);
            assertThat(v.validateProperty(request(7L, "x", "SOLE_PROPRIETOR"), "customerKind")).isEmpty();
            assertThat(v.validateProperty(request(7L, "x", null), "customerKind")).isEmpty();
        }
    }
}
