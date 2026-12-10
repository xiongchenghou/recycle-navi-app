package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;

import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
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
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 作廃(VOID)伝票が外へ出て行く経路を止める門番のテスト（通知3経路 ＋ 紙）。
 *
 * <p><b>直した欠陥</b>: {@code executeActions} は print 枝にだけ状態遷移ガードを持ち、
 * email / line / slack の3枝は {@code slip.getStatus()} を一度も見ていなかった。
 * 飛ぶ件名は「伝票 No.XXX が作成されました」— 取り消した取引が新規成立として社外へ出る。
 * 受け手側に作廃と分かる手がかりが無く、取消通知も別に出ないので後から打ち消せない。</p>
 *
 * <p><b>画面側で塞げない理由</b>: タブで開いたまま別画面で作廃するとタブストアが古いままで、
 * 画面の VOID 条件をすり抜けてボタンが押せる。API 直叩きも同様。後端が最終防護層。</p>
 *
 * <p>このクラスは「送らない」だけでなく「作廃でなければ従来どおり送る」も同数だけ持つ
 * — 過剰ブロックの回帰は「送れない」という静かな障害になり、気付くのが遅れるため。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 作廃伝票のガード（通知・印刷）")
class SlipServiceVoidGuardTest {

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
    private NotificationService notificationService;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private CashManagementService cashManagementService;

    @Mock
    private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private ShipmentService shipmentService;

    @Mock
    private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        lenient().when(slipItemMapper.selectList(any())).thenReturn(List.of());
        lenient().when(notificationService.buildSlipMessagePublic(any())).thenReturn("本文");
        lenient().when(notificationService.notifySlipCreatedChannel(any(), eq("EMAIL"))).thenReturn(true);
        lenient().when(notificationService.notifySlipCreatedChannel(any(), eq("LINE"))).thenReturn(true);
        lenient().when(notificationService.notifySlipCreatedChannel(any(), eq("SLACK"))).thenReturn(true);
    }

    private Slip slipWithStatus(String status) {
        Slip slip = Slip.builder()
                .id(7L)
                .slipNo(40001)
                .transactionDate(LocalDateTime.of(2026, 8, 8, 10, 0))
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .totalNetWeight(new BigDecimal("100"))
                .totalAmount(new BigDecimal("2500"))
                .taxAmount(new BigDecimal("227"))
                .status(status)
                .slipType("PURCHASE")
                .build();
        when(slipMapper.selectById(7L)).thenReturn(slip);
        return slip;
    }

    @Nested
    @DisplayName("作廃伝票からは送らない")
    class VoidSlipBlocked {

        @Test
        @DisplayName("メール: 送信せず、理由を画面に返す")
        void testEmailBlockedOnVoid() {
            slipWithStatus("VOID");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("email", true));

            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("EMAIL"));
            // 前端は未知の値をそのまま「送信失敗: 〜」に載せるので、日本語で理由が読める
            assertThat(result.get("email")).isEqualTo("作廃伝票のため送信しません");
        }

        @Test
        @DisplayName("LINE: 送信せず、理由を画面に返す")
        void testLineBlockedOnVoid() {
            slipWithStatus("VOID");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("line", true));

            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("LINE"));
            assertThat(result.get("line")).isEqualTo("作廃伝票のため送信しません");
        }

        @Test
        @DisplayName("Slack: 送信せず、理由を画面に返す")
        void testSlackBlockedOnVoid() {
            slipWithStatus("VOID");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("slack", true));

            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("SLACK"));
            assertThat(result.get("slack")).isEqualTo("作廃伝票のため送信しません");
        }

        @Test
        @DisplayName("3経路まとめて指定しても1つも漏れない（本文の組み立てすら走らない）")
        void testAllChannelsBlockedTogether() {
            slipWithStatus("VOID");

            Map<String, Object> result = slipService.executeActions(
                    7L, Map.of("email", true, "line", true, "slack", true));

            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("EMAIL"));
            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("LINE"));
            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("SLACK"));
            verify(notificationService, never()).buildSlipMessagePublic(any());
            assertThat(result)
                    .containsEntry("email", "作廃伝票のため送信しません")
                    .containsEntry("line", "作廃伝票のため送信しません")
                    .containsEntry("slack", "作廃伝票のため送信しません");
        }
    }

    @Nested
    @DisplayName("テスト伝票からはどのチャネルでも送らない")
    class TestSlipBlocked {

        @org.junit.jupiter.params.ParameterizedTest(name = "{0} / {1}")
        @org.junit.jupiter.params.provider.CsvSource({
                "SAVED,email", "SAVED,line", "SAVED,slack",
                "PRINTED,email", "PRINTED,line", "PRINTED,slack",
                "LEDGER_CONFIRMED,slack"})
        void testSlipIsReportedAsTest(String status, String channel) {
            slipWithStatus(status).setIsTest(true);

            Map<String, Object> result = slipService.executeActions(7L, Map.of(channel, true));

            verify(notificationService, never()).notifySlipCreatedChannel(any(), anyString());
            assertThat(result.get(channel)).isEqualTo("test");
        }
    }

    @Nested
    @DisplayName("作廃でなければ従来どおり送る（過剰ブロックの回帰止め）")
    class LiveSlipStillSends {

        @Test
        @DisplayName("SAVED: メールは送られる")
        void testEmailSentOnSaved() {
            slipWithStatus("SAVED");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("email", true));

            verify(notificationService, times(1)).notifySlipCreatedChannel(any(), eq("EMAIL"));
            assertThat(result.get("email")).isEqualTo(true);
        }

        @Test
        @DisplayName("PRINTED: LINE は送られる")
        void testLineSentOnPrinted() {
            slipWithStatus("PRINTED");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("line", true));

            verify(notificationService, times(1)).notifySlipCreatedChannel(any(), eq("LINE"));
            assertThat(result.get("line")).isEqualTo(true);
        }

        @Test
        @DisplayName("LEDGER_CONFIRMED: Slack は送られる")
        void testSlackSentOnLedgerConfirmed() {
            slipWithStatus("LEDGER_CONFIRMED");

            Map<String, Object> result = slipService.executeActions(7L, Map.of("slack", true));

            verify(notificationService, times(1)).notifySlipCreatedChannel(any(), eq("SLACK"));
            assertThat(result.get("slack")).isEqualTo(true);
        }

        @Test
        @DisplayName("通知が無効設定なら従来どおり disabled（作廃扱いと混ざらない）")
        void testDisabledStaysDisabled() {
            slipWithStatus("SAVED");
            when(notificationService.notifySlipCreatedChannel(any(), eq("EMAIL"))).thenReturn(false);

            Map<String, Object> result = slipService.executeActions(7L, Map.of("email", true));

            assertThat(result.get("email")).isEqualTo("disabled");
        }
    }

    @Nested
    @DisplayName("assertPrintable — PDF を作る全経路が通る唯一の判定")
    class PrintableGuard {

        @Test
        @DisplayName("作廃は 409 で止まり、本文に伝票番号が入る（画面にそのまま出る）")
        void testVoidIsNotPrintable() {
            slipWithStatus("VOID");

            assertThatThrownBy(() -> slipService.assertPrintable(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("40001")
                    .hasMessageContaining("作廃");
        }

        @Test
        @DisplayName("入力中・印刷済・記帳済はどれも従来どおり印刷できる")
        void testLiveStatusesArePrintable() {
            for (String status : List.of("SAVED", "PRINTED", "LEDGER_CONFIRMED")) {
                slipWithStatus(status);
                slipService.assertPrintable(7L);  // 例外が出なければ通過
            }
        }

        @Test
        @DisplayName("伝票が無ければ 404（作廃と取り違えない）")
        void testMissingSlipIsNotFound() {
            when(slipMapper.selectById(7L)).thenReturn(null);

            assertThatThrownBy(() -> slipService.assertPrintable(7L))
                    .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        }
    }

    /**
     * 作廃したら補打キューの死に行を残さない。
     *
     * <p>大王の裁定（2026-08-11）で作廃伝票は印刷できないので、補打タスクが残ると
     * <b>押しても必ず 409 になる、手動でしか消せない行</b>になる。</p>
     */
    @Nested
    @DisplayName("作廃したら補打タスクを閉じる")
    class PrintTaskClosing {

        private Slip voidableSlip() {
            Slip slip = Slip.builder()
                    .id(7L).slipNo(40001).version(1)
                    .status("PRINTED").slipType("PURCHASE")
                    .customerId(1L).customerName("テスト顧客")
                    .transactionDate(LocalDateTime.of(2026, 8, 9, 10, 0))
                    .totalAmount(new BigDecimal("2500"))
                    .build();
            when(slipMapper.selectById(7L)).thenReturn(slip);
            lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
            lenient().when(slipItemMapper.selectList(any())).thenReturn(List.of());
            return slip;
        }

        @Test
        @DisplayName("単票作廃: FAILED のタスクを理由つきで閉じる（削除しない）")
        void testDeleteClosesOpenPrintTask() {
            voidableSlip();

            slipService.delete(7L, "計量ミス", "テスト操作員");

            org.mockito.ArgumentCaptor<String> reason = org.mockito.ArgumentCaptor.forClass(String.class);
            verify(printTaskMapper).closeOpenTasksBySlipId(
                    org.mockito.ArgumentMatchers.eq(7L), reason.capture(),
                    org.mockito.ArgumentMatchers.eq("テスト操作員"), any(LocalDateTime.class));
            assertThat(reason.getValue()).contains("作廃");
        }

        @Test
        @DisplayName("一括作廃: 伝票ごとに閉じる（2件目以降を取りこぼさない）")
        void testBatchVoidClosesEachSlip() {
            // 1件リストだと「ループの外へ出して先頭だけ閉じる」回帰が緑のまま通る
            Slip a = voidableSlip();
            Slip b = Slip.builder()
                    .id(8L).slipNo(40002).version(1)
                    .status("PRINTED").slipType("PURCHASE")
                    .customerId(1L).customerName("テスト顧客2")
                    .transactionDate(LocalDateTime.of(2026, 8, 9, 11, 0))
                    .totalAmount(new BigDecimal("3000"))
                    .build();
            when(slipMapper.selectById(8L)).thenReturn(b);
            assertThat(a.getId()).isEqualTo(7L);

            slipService.batchVoid(List.of(7L, 8L), "一括計量ミス", "テスト操作員");

            verify(printTaskMapper).closeOpenTasksBySlipId(
                    org.mockito.ArgumentMatchers.eq(7L), anyString(),
                    org.mockito.ArgumentMatchers.eq("テスト操作員"), any(LocalDateTime.class));
            verify(printTaskMapper).closeOpenTasksBySlipId(
                    org.mockito.ArgumentMatchers.eq(8L), anyString(),
                    org.mockito.ArgumentMatchers.eq("テスト操作員"), any(LocalDateTime.class));
        }

        /**
         * 作廃の副作用はすべて対称に戻る、というのがこのコードベースの契約
         * （顧客統計・在庫・派生出荷・previous_status）。補打タスクだけ不可逆にしない。
         */
        @Test
        @DisplayName("復元: 自動クローズしたタスクを未処理へ戻す（手動クローズは戻さない）")
        void testRestoreReopensAutoClosedTask() {
            Slip voided = Slip.builder()
                    .id(7L).slipNo(40001).version(1)
                    .status("VOID").previousStatus("PRINTED").slipType("PURCHASE")
                    .customerId(1L).customerName("テスト顧客")
                    .transactionDate(LocalDateTime.of(2026, 8, 9, 10, 0))
                    .totalAmount(new BigDecimal("2500"))
                    .build();
            when(slipMapper.selectById(7L)).thenReturn(voided);
            lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
            // restore は作廃痕跡を NULL へ戻すので UpdateWrapper 経路（updateById は null を書けない）
            lenient().when(slipMapper.update(isNull(), any())).thenReturn(1);
            lenient().when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.restore(7L);

            // 判定キーは理由の完全一致 — 手動クローズを巻き込まないための唯一の印
            verify(printTaskMapper).reopenAutoClosedTasksBySlipId(
                    org.mockito.ArgumentMatchers.eq(7L),
                    org.mockito.ArgumentMatchers.eq(
                            com.scrapmetalrecycling.mapper.PrintTaskMapper.AUTO_CLOSED_ON_VOID),
                    any(LocalDateTime.class));
        }

        @Test
        @DisplayName("操作者名が 50 文字を超えても作廃は落ちない（print_tasks.operator_name は VARCHAR(50)）")
        void testLongOperatorNameDoesNotBreakVoid() {
            voidableSlip();
            String longName = "あ".repeat(80);

            slipService.delete(7L, "計量ミス", longName);

            org.mockito.ArgumentCaptor<String> op = org.mockito.ArgumentCaptor.forClass(String.class);
            verify(printTaskMapper).closeOpenTasksBySlipId(
                    org.mockito.ArgumentMatchers.eq(7L), anyString(), op.capture(), any(LocalDateTime.class));
            assertThat(op.getValue().length()).isLessThanOrEqualTo(50);
        }
    }
}
