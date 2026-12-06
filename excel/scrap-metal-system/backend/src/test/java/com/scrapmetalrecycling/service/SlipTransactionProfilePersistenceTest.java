package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Order snapshots must survive session re-selection and must never trust a submitted address as identity. */
@ExtendWith(MockitoExtension.class)
class SlipTransactionProfilePersistenceTest {

    /** Mockito だけで動くので、Spring を起こした別の試験が先に走らないと LambdaQueryWrapper が
     * 「can not find lambda cache [Slip]」で落ちる（この類だけを 1 JVM で走らせると error・2026-11-20 実測）。
     * {@link CustomerPhotoClearTest} と同じく自分で表の情報を作る。 */
    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }
    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private NotificationService notificationService;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private PurchasePayableMapper purchasePayableMapper;
    @Mock private CashClosingRepository cashClosingRepository;
    @Mock private CounterSignatureService counterSignatures;
    @Mock private SlipContinuationService continuations;
    @Mock private CounterSessionService counterSessions;
    @InjectMocks private SlipService service;

    @BeforeEach void writesSucceed() {
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip slip = inv.getArgument(0); slip.setId(30L); return 1;
        });
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
    }

    private CreateSlipRequest request() {
        return CreateSlipRequest.builder().customerName("クライアント名").plateNo("1234")
                .operatorName("架空係員").paymentMethod("CASH").skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productId(1L)
                        .productName("鉄").grossWeight(BigDecimal.TEN).unitPrice(BigDecimal.TEN).build()))
                .build();
    }

    private ObjectNode choice(String rev, String name, String address) {
        var value = new ObjectMapper().createObjectNode().put("choiceRev", rev)
                .put("accountSelectionVersion", "account-1").put("identityVersion", "identity-1")
                .put("vehicleVersion", "vehicle-1").put("chosenByOperatorId", 1)
                .put("chosenAt", "2026-10-03T12:00:00");
        value.putObject("name").put("source", "REGISTERED").put("value", name);
        value.putObject("address").put("source", "CUSTOM").put("value", address);
        return value;
    }

    private Slip saved(ObjectNode choice) {
        return Slip.builder().id(30L).slipNo(100030).transactionDate(LocalDateTime.of(2026, 10, 3, 12, 0))
                .customerName(choice.path("name").path("value").asText())
                .transactionAddress(choice.path("address").path("value").asText())
                .transactionProfileChoice(choice.toString()).slipType("PURCHASE").status("SAVED")
                .paymentMethod("CASH").totalAmount(BigDecimal.valueOf(100)).version(0).build();
    }

    @Test void createPersistsOnlyTheServerVerifiedChoiceAndReturnsStructuredJson() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ReflectionTestUtils.setField(service, "counterJdbc", jdbc);
        ObjectNode trusted = choice("choice-1", "登録名", "本次住所");
        CreateSlipRequest request = request(); request.setTransactionAddress("未検証住所");
        try (var profile = mockStatic(CounterTransactionProfileService.class);
             var separate = mockStatic(CounterSeparateVisitorService.class);
             var sessions = mockStatic(CounterSessionService.class)) {
            profile.when(() -> CounterTransactionProfileService.snapshotForSave(jdbc, null, request, null, null)).thenReturn(trusted);
            var result = service.create(request);
            var captor = org.mockito.ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getCustomerName()).isEqualTo("登録名");
            assertThat(captor.getValue().getTransactionAddress()).isEqualTo("本次住所");
            assertThat(captor.getValue().getTransactionProfileChoice()).isEqualTo(trusted.toString());
            assertThat(result.getTransactionProfileChoice()).isEqualTo(trusted);
            assertThat(result.getTransactionAddress()).isEqualTo("本次住所");
            verify(customerMapper, never()).updateById(any(com.scrapmetalrecycling.entity.Customer.class));
        }
    }

    @Test void ordinaryCreateDoesNotAdoptAnArbitraryClientAddress() {
        CreateSlipRequest request = request(); request.setTransactionAddress("未検証住所");
        var result = service.create(request);
        assertThat(result.getTransactionAddress()).isNull();
        assertThat(result.getTransactionProfileChoice()).isNull();
    }

    /** 2026-10-13 大王: 新規客は表示選択を通らないので、受付の伝票なのに住所が空で「记录なし」と出ていた（JW-101173） */
    @Test void counterCreateWithoutAChoiceKeepsTheMasterAddressConfirmedAtTheCounter() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ReflectionTestUtils.setField(service, "counterJdbc", jdbc);
        CreateSlipRequest request = request(); request.setCustomerId(47L);
        request.setCounterSessionId(java.util.UUID.randomUUID()); request.setTransactionAddress("未検証住所");
        when(customerMapper.selectById(47L)).thenReturn(com.scrapmetalrecycling.entity.Customer.builder()
                .id(47L).name("新規客").address(" 愛知県架空市一丁目1番地 ").build());
        try (var profile = mockStatic(CounterTransactionProfileService.class);
             var separate = mockStatic(CounterSeparateVisitorService.class);
             var pending = mockStatic(CounterPendingIdentityService.class);
             var sessions = mockStatic(CounterSessionService.class)) {
            profile.when(() -> CounterTransactionProfileService.snapshotForSave(any(), any(), any(), any(), any())).thenReturn(null);
            sessions.when(() -> CounterSessionService.verifiedOtherPerson(any(), any(), any())).thenReturn(null);
            var result = service.create(request);
            var captor = org.mockito.ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getTransactionAddress()).isEqualTo("愛知県架空市一丁目1番地");
            assertThat(captor.getValue().getTransactionProfileChoice()).isNull();
            assertThat(result.getTransactionAddress()).isEqualTo("愛知県架空市一丁目1番地");
        }
    }

    /** 受付を通らない伝票は従来どおり控えない（主档の今の住所は画面の札が「档案住址」として出す） */
    @Test void ordinaryCreateDoesNotCopyTheMasterAddress() {
        CreateSlipRequest request = request(); request.setCustomerId(47L);
        when(customerMapper.selectById(47L)).thenReturn(com.scrapmetalrecycling.entity.Customer.builder()
                .id(47L).name("既存客").address("愛知県架空市一丁目1番地").build());
        assertThat(service.create(request).getTransactionAddress()).isNull();
    }

    @Test void updateWithoutNewRevisionRetainsThisOrdersOwnNameAddressAndChoice() {
        ObjectNode original = choice("choice-1", "元の取引名", "元の取引住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        CreateSlipRequest request = request(); request.setCustomerName("元の取引名"); request.setTransactionAddress("別の受付住所");
        var result = service.update(30L, request);
        assertThat(result.getCustomerName()).isEqualTo("元の取引名");
        assertThat(result.getTransactionAddress()).isEqualTo("元の取引住所");
        assertThat(result.getTransactionProfileChoice()).isEqualTo(original);
    }

    /** 裁定 13（2026-10-02）・大王 10-27（車号 2618「改了名字打印还是旧的」）: 保存後に PC が欄で直した氏名は再保存で黙って捨てない */
    @Test void resavingKeepsThisOrdersChoiceButAdoptsTheNameThePcTyped() {
        ObjectNode original = choice("choice-1", "元の取引名", "元の取引住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        CreateSlipRequest request = request(); request.setCustomerName("直した 取引名"); request.setTransactionAddress("別の受付住所");
        var result = service.update(30L, request);
        assertThat(result.getCustomerName()).isEqualTo("直した 取引名");
        assertThat(result.getTransactionAddress()).isEqualTo("元の取引住所");
        var stored = result.getTransactionProfileChoice();
        assertThat(stored.path("choiceRev").asText()).isEqualTo("choice-1");
        assertThat(stored.path("name").path("source").asText()).isEqualTo("CUSTOM");
        assertThat(stored.path("name").path("value").asText()).isEqualTo("直した 取引名");
        assertThat(stored.path("address")).isEqualTo(original.path("address"));
    }

    @Test void aBlankNameOnResaveKeepsThisOrdersName() {
        ObjectNode original = choice("choice-1", "元の取引名", "元の取引住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        CreateSlipRequest request = request(); request.setCustomerName("  ");
        assertThat(service.update(30L, request).getCustomerName()).isEqualTo("元の取引名");
    }

    @Test void resavingTheSameRevisionDoesNotReplaceThisOrdersChoice() {
        ObjectNode original = choice("choice-1", "元の取引名", "元の取引住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        CreateSlipRequest request = request(); request.setCustomerName("元の取引名"); request.setCounterProfileChoiceRev("choice-1");
        var result = service.update(30L, request);
        assertThat(result.getTransactionProfileChoice()).isEqualTo(original);
    }

    @Test void aNewRevisionRequiresServerValidationAgainstThisOrderAndItsVersion() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ReflectionTestUtils.setField(service, "counterJdbc", jdbc);
        ObjectNode original = choice("choice-1", "元の取引名", "元の取引住所");
        ObjectNode revised = choice("choice-2", "訂正名", "訂正住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        CreateSlipRequest request = request(); request.setCounterProfileChoiceRev("choice-2");
        try (var profile = mockStatic(CounterTransactionProfileService.class);
             var separate = mockStatic(CounterSeparateVisitorService.class);
             var sessions = mockStatic(CounterSessionService.class)) {
            sessions.when(() -> CounterSessionService.lockCustomersBeforeSlip(jdbc,30L,request.getCustomerId())).thenReturn(saved(original).getCustomerId());
            profile.when(() -> CounterTransactionProfileService.snapshotForSave(jdbc, null, request, 30L, 0))
                    .thenReturn(revised);
            var result = service.update(30L, request);
            profile.verify(() -> CounterTransactionProfileService.snapshotForSave(jdbc, null, request, 30L, 0), atLeastOnce());
            profile.verify(() -> CounterTransactionProfileService.snapshotForSave(jdbc, null, request), never());
            assertThat(result.getCustomerName()).isEqualTo("訂正名");
            assertThat(result.getTransactionAddress()).isEqualTo("訂正住所");
            assertThat(result.getTransactionProfileChoice()).isEqualTo(revised);
        }
    }

    @Test void ordinaryPrintDataUsesTheSavedTransactionAddress() {
        var original = choice("choice-1", "元の取引名", "元の取引住所");
        when(slipMapper.selectById(30L)).thenReturn(saved(original));
        assertThat(service.getPrintData(30L).getTransactionAddress()).isEqualTo("元の取引住所");
    }
}
