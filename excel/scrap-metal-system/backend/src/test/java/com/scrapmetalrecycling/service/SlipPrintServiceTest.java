package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PrintResultRequest;
import com.scrapmetalrecycling.dto.PrintTaskDTO;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.PrintLog;
import com.scrapmetalrecycling.entity.PrintTask;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipPrintSnapshot;
import com.scrapmetalrecycling.mapper.PrintLogMapper;
import com.scrapmetalrecycling.mapper.PrintTaskMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipPrintSnapshotMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * 印刷スナップショット・印刷ログ・印刷タスクテスト（F3）
 *
 * 対象:
 *   1) スナップショット版管理: 初版作成 / 内容同一ならスキップ / 変更で増分
 *   2) 再印刷はスナップショットだけを読む（生データ不読・無ければ404）
 *   3) 印刷結果ログ + タスクキュー（失敗の積み上げ・dedupe・成功時の自動完了）
 *   4) タスクのクローズ（理由必須・未処理のみ）
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipPrintService 印刷スナップショット・タスクテスト")
class SlipPrintServiceTest {

    @Mock private SlipMapper slipMapper;
    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @Mock private PdfService pdfService;
    @Mock private SlipPrintSnapshotMapper snapshotMapper;
    @Mock private PrintLogMapper printLogMapper;
    @Mock private PrintTaskMapper printTaskMapper;
    @Mock private SlipAuditService slipAuditService;

    private ObjectMapper objectMapper;
    private SlipPrintService service;

    private static final byte[] PDF = new byte[]{0x25, 0x50, 0x44, 0x46};

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper()
                .registerModule(new JavaTimeModule())
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        service = new SlipPrintService(slipMapper, slipService, companySettingsService,
                pdfService, snapshotMapper, printLogMapper, printTaskMapper,
                objectMapper, slipAuditService);
    }

    private SlipPrintDTO printData(String customerName) {
        return SlipPrintDTO.builder()
                .slipNo(40100)
                .transactionDate(LocalDateTime.of(2026, 7, 30, 10, 30))
                .customerName(customerName)
                .operatorName("op")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("1000.0"))
                        .netWeight(new BigDecimal("700.0"))
                        .unitPrice(new BigDecimal("25"))
                        .amount(new BigDecimal("17500"))
                        .build()))
                .totalNetWeight(new BigDecimal("700.0"))
                .totalAmount(new BigDecimal("17500"))
                .taxAmount(new BigDecimal("1591"))
                .build();
    }

    private CompanySettings settings() {
        return CompanySettings.builder().id(1L).companyName("テスト商会").build();
    }

    private String json(Object o) {
        try {
            return objectMapper.writeValueAsString(o);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private SlipPrintSnapshot snapshot(Long id, int version, SlipPrintDTO data) {
        return SlipPrintSnapshot.builder()
                .id(id).slipId(1L).slipNo(40100)
                .snapshotJson(json(data))
                .companySettingsJson(json(settings()))
                .version(version)
                .createdAt(LocalDateTime.now())
                .build();
    }

    // ====================================================================
    // 1) スナップショット版管理
    // ====================================================================

    @Nested
    @DisplayName("renderPrintPdf(reprint=false) — 版管理")
    class SnapshotVersioningTests {

        @Test
        @DisplayName("初回印刷はスナップショット version=1 を保存し、スナップショットから描画する")
        void testFirstPrintCreatesVersionOne() {
            when(slipService.getPrintData(1L)).thenReturn(printData("顧客A"));
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            byte[] pdf = service.renderPrintPdf(1L, false, "op");

            assertThat(pdf).isEqualTo(PDF);
            ArgumentCaptor<SlipPrintSnapshot> captor = ArgumentCaptor.forClass(SlipPrintSnapshot.class);
            verify(snapshotMapper).insert(captor.capture());
            SlipPrintSnapshot saved = captor.getValue();
            assertThat(saved.getVersion()).isEqualTo(1);
            assertThat(saved.getSlipNo()).isEqualTo(40100);
            assertThat(saved.getSnapshotJson()).contains("顧客A");
            assertThat(saved.getCompanySettingsJson()).contains("テスト商会");
            assertThat(saved.getCreatedBy()).isEqualTo("op");

            // 描画はスナップショット復元オブジェクトで行われる（値が一致）
            ArgumentCaptor<SlipPrintDTO> dtoCaptor = ArgumentCaptor.forClass(SlipPrintDTO.class);
            verify(pdfService).buildPdf(dtoCaptor.capture(), any(CompanySettings.class));
            assertThat(dtoCaptor.getValue().getCustomerName()).isEqualTo("顧客A");
            assertThat(dtoCaptor.getValue().getTotalAmount()).isEqualByComparingTo("17500");
        }

        @Test
        @DisplayName("最新版と内容が同一なら新しい版を作らない（版の無駄な増殖防止）")
        void testIdenticalContentSkipsNewVersion() {
            SlipPrintDTO data = printData("顧客A");
            when(slipService.getPrintData(1L)).thenReturn(data);
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(snapshot(10L, 3, data));
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            byte[] pdf = service.renderPrintPdf(1L, false, "op");

            assertThat(pdf).isEqualTo(PDF);
            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));
        }

        @Test
        @DisplayName("内容が変わっていれば版を増分する（v3 → v4）")
        void testChangedContentIncrementsVersion() {
            when(slipService.getPrintData(1L)).thenReturn(printData("顧客B（訂正後）"));
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L))
                    .thenReturn(snapshot(10L, 3, printData("顧客A")));
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            service.renderPrintPdf(1L, false, "op");

            ArgumentCaptor<SlipPrintSnapshot> captor = ArgumentCaptor.forClass(SlipPrintSnapshot.class);
            verify(snapshotMapper).insert(captor.capture());
            assertThat(captor.getValue().getVersion()).isEqualTo(4);
        }
    }

    // ====================================================================
    // 2) 再印刷（スナップショットのみ読む）
    // ====================================================================

    @Nested
    @DisplayName("renderPrintPdf(reprint=true) — 生データを読まない")
    class ReprintTests {

        @Test
        @DisplayName("再印刷は最新スナップショットから描画し、ライブデータの中身は紙に出さない")
        void testReprintReadsOnlySnapshot() {
            when(snapshotMapper.findLatestBySlipId(1L))
                    .thenReturn(snapshot(10L, 2, printData("印刷時点の顧客名")));
            // 生データは「後から署名が付いたか」を見るためだけに読む（Q-20260927-10）。署名が無ければ何も足さない
            when(slipService.getPrintData(1L)).thenReturn(printData("今の顧客名"));
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            byte[] pdf = service.renderPrintPdf(1L, true, "op");

            assertThat(pdf).isEqualTo(PDF);
            verify(companySettingsService, never()).get();
            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));

            // 描画内容はスナップショット時点の値
            ArgumentCaptor<SlipPrintDTO> captor = ArgumentCaptor.forClass(SlipPrintDTO.class);
            verify(pdfService).buildPdf(captor.capture(), any(CompanySettings.class));
            assertThat(captor.getValue().getCustomerName()).isEqualTo("印刷時点の顧客名");
        }

        @Test
        @DisplayName("裁定 74「印刷済みの伝票は変えない」: 旗の無い旧い控えの再印刷は旧い組版のまま（今の生データに旗があっても）")
        void testReprintOfOldSnapshotStaysOnOldLayout() throws Exception {
            SlipPrintDTO printed = printData("印刷時点の顧客名");
            printed.setCustomerInvoiceRegistration("T1234567890123");
            var oldJson = (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.readTree(json(printed));
            oldJson.remove("keepRegistrationByShrinkingName");
            SlipPrintSnapshot old = snapshot(10L, 2, printed);
            old.setSnapshotJson(objectMapper.writeValueAsString(oldJson));
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(old);
            SlipPrintDTO live = printData("印刷時点の顧客名");
            live.setCustomerInvoiceRegistration("T1234567890123");
            live.setKeepRegistrationByShrinkingName(true);
            when(slipService.getPrintData(1L)).thenReturn(live);
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            service.renderPrintPdf(1L, true, "op");

            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));
            ArgumentCaptor<SlipPrintDTO> captor = ArgumentCaptor.forClass(SlipPrintDTO.class);
            verify(pdfService).buildPdf(captor.capture(), any(CompanySettings.class));
            assertThat(captor.getValue().getKeepRegistrationByShrinkingName()).isNull();
        }

        @Test
        @DisplayName("裁定 74: 裁定後に初めて刷った控えは旗ごと保存され、再印刷でも新しい組版のまま")
        void testNewSnapshotKeepsNewLayoutOnReprint() {
            SlipPrintDTO live = printData("顧客");
            live.setCustomerInvoiceRegistration("T1234567890123");
            live.setKeepRegistrationByShrinkingName(true);
            when(slipService.getPrintData(1L)).thenReturn(live);
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            service.renderPrintPdf(1L, false, "op");

            ArgumentCaptor<SlipPrintSnapshot> saved = ArgumentCaptor.forClass(SlipPrintSnapshot.class);
            verify(snapshotMapper).insert(saved.capture());
            assertThat(saved.getValue().getSnapshotJson()).contains("\"keepRegistrationByShrinkingName\":true");
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(saved.getValue());

            service.renderPrintPdf(1L, true, "op");

            ArgumentCaptor<SlipPrintDTO> rendered = ArgumentCaptor.forClass(SlipPrintDTO.class);
            verify(pdfService, times(2)).buildPdf(rendered.capture(), any(CompanySettings.class));
            assertThat(rendered.getAllValues()).allSatisfy(
                    d -> assertThat(d.getKeepRegistrationByShrinkingName()).isTrue());
        }

        @Test
        @DisplayName("スナップショットが無い再印刷は 404 にせず、初回印刷として紙を出す")
        void testReprintWithoutSnapshotFallsBackToFirstPrint() {
            // 大王の要件（2026-08-09）:「紙が切れた・紙を間違えた。同じ伝票を無条件で
            // 何度でも印刷したい」。かつてここは 404 で、**一度も印刷せずに記帳まで
            // 進んだ伝票（実行時に印刷を外して Mail/Slack だけ送ったもの）が
            // 永久に印刷できなかった**。前端の reprint 判定は status しか見ないので、
            // 「状態は印刷済だがスナップショットは無い」は普通に起こる。
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            when(slipService.getPrintData(1L)).thenReturn(printData("顧客A"));
            when(companySettingsService.get()).thenReturn(settings());
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            byte[] pdf = service.renderPrintPdf(1L, true, "op");

            assertThat(pdf).isEqualTo(PDF);
            // 次回以降が「同じ紙」になるよう、この時にスナップショットを作る
            ArgumentCaptor<SlipPrintSnapshot> captor = ArgumentCaptor.forClass(SlipPrintSnapshot.class);
            verify(snapshotMapper).insert(captor.capture());
            assertThat(captor.getValue().getVersion()).isEqualTo(1);
        }

        @Test
        @DisplayName("フォールバックを足しても作廃ガードは素通りしない")
        void testVoidSlipStillBlockedOnFallbackPath() {
            // assertPrintable は snapshot を読む前に居るので、ここで止まるのが正。
            doThrow(new IllegalStateException("作廃済みのため印刷できません"))
                    .when(slipService).assertPrintable(1L);

            assertThatThrownBy(() -> service.renderPrintPdf(1L, true, "op"))
                    .isInstanceOf(IllegalStateException.class);
            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));
            verify(pdfService, never()).buildPdf(any(), any());
        }
    }

    // ====================================================================
    // 3) 印刷結果（ログ + タスク）
    // ====================================================================

    @Nested
    @DisplayName("recordPrintResult — ログとタスクキュー")
    class PrintResultTests {

        private Slip slip() {
            Slip s = Slip.builder().id(1L).slipNo(40100).build();
            lenient().when(slipMapper.selectById(1L)).thenReturn(s);
            return s;
        }

        @Test
        @DisplayName("FAILED は print_logs に記録し、print_tasks に FAILED タスクを積む")
        void testFailedCreatesTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L))
                    .thenReturn(snapshot(10L, 1, printData("A")));
            when(printTaskMapper.findOpenBySlipId(1L)).thenReturn(null);
            when(printTaskMapper.insert(any(PrintTask.class))).thenAnswer(inv -> {
                PrintTask t = inv.getArgument(0);
                t.setId(500L);
                return 1;
            });

            Map<String, Object> response = service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("FAILED").printType("FIRST")
                            .errorMessage("プリンタ紙切れ").build(), "op");

            assertThat(response).containsEntry("logged", true).containsEntry("taskId", 500L);

            ArgumentCaptor<PrintLog> logCaptor = ArgumentCaptor.forClass(PrintLog.class);
            verify(printLogMapper).insert(logCaptor.capture());
            PrintLog log = logCaptor.getValue();
            assertThat(log.getSlipNo()).isEqualTo(40100);
            assertThat(log.getSnapshotId()).isEqualTo(10L);
            assertThat(log.getResult()).isEqualTo("FAILED");
            assertThat(log.getPrintType()).isEqualTo("FIRST");

            ArgumentCaptor<PrintTask> taskCaptor = ArgumentCaptor.forClass(PrintTask.class);
            verify(printTaskMapper).insert(taskCaptor.capture());
            PrintTask task = taskCaptor.getValue();
            assertThat(task.getStatus()).isEqualTo("FAILED");
            assertThat(task.getFailureReason()).isEqualTo("プリンタ紙切れ");
        }

        @Test
        @DisplayName("未処理タスクがある伝票の再失敗は既存タスクを更新する（dedupe: 1伝票1件）")
        void testFailedDedupesOpenTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            PrintTask open = PrintTask.builder().id(500L).slipId(1L).slipNo(40100)
                    .status("FAILED").failureReason("古い理由").build();
            when(printTaskMapper.findOpenBySlipId(1L)).thenReturn(open);

            Map<String, Object> response = service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("MANUAL_FAILED").printType("REPRINT")
                            .errorMessage("新しい理由").build(), "op2");

            assertThat(response).containsEntry("taskId", 500L);
            verify(printTaskMapper, never()).insert(any(PrintTask.class));
            assertThat(open.getFailureReason()).isEqualTo("新しい理由");
            assertThat(open.getStatus()).isEqualTo("FAILED");
            verify(printTaskMapper).updateById(open);
        }

        @Test
        @DisplayName("SUCCESS は未処理タスクを自動 COMPLETED にする")
        void testSuccessAutoCompletesTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            PrintTask open = PrintTask.builder().id(500L).slipId(1L).status("FAILED").build();
            when(printTaskMapper.findOpenBySlipId(1L)).thenReturn(open);

            Map<String, Object> response = service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("SUCCESS").printType("FIRST").build(), "op");

            assertThat(response).containsEntry("logged", true).doesNotContainKey("taskId");
            assertThat(open.getStatus()).isEqualTo("COMPLETED");
            verify(printTaskMapper).updateById(open);
            verify(printLogMapper, times(1)).insert(any(PrintLog.class));
        }

        @Test
        @DisplayName("SUCCESS で未処理タスクがなければログのみ記録する")
        void testSuccessWithoutOpenTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            when(printTaskMapper.findOpenBySlipId(1L)).thenReturn(null);

            Map<String, Object> response = service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("SUCCESS").printType("REPRINT").build(), "op");

            assertThat(response).containsEntry("logged", true);
            verify(printTaskMapper, never()).insert(any(PrintTask.class));
            verify(printTaskMapper, never()).updateById(any(PrintTask.class));
        }

        @Test
        @DisplayName("SKIPPED は print_logs に記録し、print_tasks には積まない")
        void testSkippedLogsWithoutTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);

            Map<String, Object> response = service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("SKIPPED").printType("FIRST").build(), "op");

            assertThat(response).containsEntry("logged", true).doesNotContainKey("taskId");

            ArgumentCaptor<PrintLog> logCaptor = ArgumentCaptor.forClass(PrintLog.class);
            verify(printLogMapper).insert(logCaptor.capture());
            assertThat(logCaptor.getValue().getResult()).isEqualTo("SKIPPED");
            verify(printTaskMapper, never()).insert(any(PrintTask.class));
            verify(printTaskMapper, never()).updateById(any(PrintTask.class));
        }

        @Test
        @DisplayName("SKIPPED は未処理タスクを自動 COMPLETED にしない（成功ではないから）")
        void testSkippedDoesNotAutoCompleteOpenTask() {
            slip();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            // SUCCESS なら自動完了する状況をあえて作る — SKIPPED はそこに触れないことを見る
            lenient().when(printTaskMapper.findOpenBySlipId(1L)).thenReturn(
                    PrintTask.builder().id(500L).slipId(1L).status("FAILED").build());

            service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("SKIPPED").printType("REPRINT").build(), "op");

            verify(printTaskMapper, never()).updateById(any(PrintTask.class));
            verify(printTaskMapper, never()).insert(any(PrintTask.class));
        }

        @Test
        @DisplayName("不正な result は 400")
        void testInvalidResultRejected() {
            assertThatThrownBy(() -> service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("MAYBE").printType("FIRST").build(), "op"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("result");
            verify(printLogMapper, never()).insert(any(PrintLog.class));
        }

        @Test
        @DisplayName("不正な printType は 400")
        void testInvalidPrintTypeRejected() {
            assertThatThrownBy(() -> service.recordPrintResult(1L,
                    PrintResultRequest.builder().result("SUCCESS").printType("THIRD").build(), "op"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("printType");
        }

        @Test
        @DisplayName("存在しない伝票は 404")
        void testSlipNotFound() {
            when(slipMapper.selectById(9L)).thenReturn(null);

            assertThatThrownBy(() -> service.recordPrintResult(9L,
                    PrintResultRequest.builder().result("SUCCESS").printType("FIRST").build(), "op"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    // ====================================================================
    // 4) タスク照会・クローズ
    // ====================================================================

    @Nested
    @DisplayName("print-tasks — 照会とクローズ")
    class TaskQueueTests {

        @Test
        @DisplayName("一覧は FAILED タスクを古い順で返す")
        void testListTasks() {
            PrintTask task = PrintTask.builder().id(500L).slipId(1L).slipNo(40100)
                    .status("FAILED")
                    .failureReason("紙詰まり").operatorName("op")
                    .createdAt(LocalDateTime.now()).build();
            when(printTaskMapper.selectList(any())).thenReturn(List.of(task));

            List<PrintTaskDTO> tasks = service.listTasks(null);

            assertThat(tasks).hasSize(1);
            assertThat(tasks.get(0).getSlipNo()).isEqualTo(40100);
            assertThat(tasks.get(0).getStatus()).isEqualTo("FAILED");
        }

        @Test
        @DisplayName("countTasks は既定で FAILED を数える")
        void testCountTasksDefaultsToFailed() {
            when(printTaskMapper.selectCount(any())).thenReturn(3L);

            assertThat(service.countTasks(null)).isEqualTo(3L);
        }

        @Test
        @DisplayName("クローズは理由必須で CLOSED + closed_reason を設定する")
        void testCloseTask() {
            PrintTask task = PrintTask.builder().id(500L).slipId(1L).slipNo(40100)
                    .status("FAILED").build();
            when(printTaskMapper.selectById(500L)).thenReturn(task);

            PrintTaskDTO dto = service.closeTask(500L, "手書き伝票で対応済み", "op");

            assertThat(dto.getStatus()).isEqualTo("CLOSED");
            assertThat(dto.getClosedReason()).isEqualTo("手書き伝票で対応済み");
            verify(printTaskMapper).updateById(task);
        }

        @Test
        @DisplayName("理由なしのクローズは 400")
        void testCloseWithoutReasonRejected() {
            assertThatThrownBy(() -> service.closeTask(500L, "  ", "op"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("reason");
        }

        @Test
        @DisplayName("COMPLETED/CLOSED 済みタスクのクローズは 409")
        void testCloseNonOpenTaskRejected() {
            PrintTask task = PrintTask.builder().id(500L).status("COMPLETED").build();
            when(printTaskMapper.selectById(500L)).thenReturn(task);

            assertThatThrownBy(() -> service.closeTask(500L, "理由", "op"))
                    .isInstanceOf(IllegalStateException.class);
        }

        @Test
        @DisplayName("存在しないタスクは 404")
        void testCloseMissingTask() {
            when(printTaskMapper.selectById(999L)).thenReturn(null);

            assertThatThrownBy(() -> service.closeTask(999L, "理由", "op"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    // ====================================================================
    // 5) 作廃伝票は紙にしない（売掛金窓の後端ガード。前端 499f509 の最終層）
    // ====================================================================

    @Nested
    @DisplayName("作廃ガード — 判定は SlipService.assertPrintable に一本化")
    class VoidGuardTests {

        /**
         * reprint=false は「新しいスナップショットを積む」経路なので、
         * 弾くのが遅いと<b>印刷履歴の上で「その日に初めて刷られた有効伝票」に化ける</b>。
         * 紙が出ないことより、この痕跡が残らないことの方が後で効く。
         */
        @Test
        @DisplayName("初回印刷: スナップショットを読みも書きもせずに止まる")
        void testVoidBlockedBeforeSnapshotWrite() {
            doThrow(new IllegalStateException("伝票No.40100 は作廃済みのため印刷できません。"))
                    .when(slipService).assertPrintable(1L);

            assertThatThrownBy(() -> service.renderPrintPdf(1L, false, "op"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("作廃");

            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));
            verify(snapshotMapper, never()).findLatestBySlipId(anyLong());
            verify(slipService, never()).getPrintData(anyLong());
            verify(pdfService, never()).buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class));
        }

        /**
         * 再印刷は既存スナップショットを読むだけだが、<b>出る紙に「作廃」の字が無い</b>のは
         * 初回と同じ。印刷キュー（PrintTaskQueuePanel）は再印刷で叩くので、ここが本番の導線。
         */
        @Test
        @DisplayName("再印刷: スナップショットが在っても描画しない")
        void testVoidBlockedOnReprint() {
            doThrow(new IllegalStateException("伝票No.40100 は作廃済みのため印刷できません。"))
                    .when(slipService).assertPrintable(1L);

            assertThatThrownBy(() -> service.renderPrintPdf(1L, true, "op"))
                    .isInstanceOf(IllegalStateException.class);

            verify(snapshotMapper, never()).findLatestBySlipId(anyLong());
            verify(pdfService, never()).buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class));
        }

        @Test
        @DisplayName("作廃でなければ従来どおり刷れる（過剰ブロックの回帰止め）")
        void testLiveSlipStillPrints() {
            when(slipService.getPrintData(1L)).thenReturn(printData("顧客A"));
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(null);
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            assertThat(service.renderPrintPdf(1L, false, "op")).isEqualTo(PDF);
            verify(slipService).assertPrintable(1L);
        }
    }

    // ====================================================================
    // 6) 顧客のインボイス登録番号（T2, 2026-09-03 大王裁定）— 旧スナップショット互換性
    // ====================================================================

    /**
     * ここだけ生産と同じ {@link ObjectMapper} 設定（{@code FAIL_ON_UNKNOWN_PROPERTIES} 無効
     * + {@code NON_NULL}）で {@code service} を作り直す。外側の {@code setUp()} が使う
     * {@code objectMapper} は素の設定に近く、手書きの「旧スナップショットJSON」に
     * わずかな綴りのゆれがあっただけで unknown property 例外を出しうる ——
     * それは生産では起きない失敗をテストが自作するだけなので、ここでは避ける。
     */
    @Nested
    @DisplayName("顧客の登録番号 — 旧スナップショット互換性")
    class CustomerInvoiceRegistrationSnapshotCompatibilityTests {

        @BeforeEach
        void useProductionEquivalentObjectMapper() {
            objectMapper = new ObjectMapper()
                    .registerModule(new JavaTimeModule())
                    .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                    .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                    .setSerializationInclusion(JsonInclude.Include.NON_NULL);
            service = new SlipPrintService(slipMapper, slipService, companySettingsService,
                    pdfService, snapshotMapper, printLogMapper, printTaskMapper,
                    objectMapper, slipAuditService);
        }

        /**
         * T2 より前に保存された、本物と同じ形の旧スナップショットJSON。
         * {@code customerInvoiceRegistration} キーそのものが存在しない
         * （後から足した項目なので、当然過去のJSONには無い）。
         */
        private static final String LEGACY_SNAPSHOT_JSON = "{"
                + "\"slipNo\":40100,"
                + "\"slipType\":\"PURCHASE\","
                + "\"transactionDate\":\"2026-07-30 10:30:00\","
                + "\"customerName\":\"顧客A\","
                + "\"plateNo\":\"1484\","
                + "\"operatorName\":\"op\","
                + "\"items\":[{\"lineNo\":1,\"productName\":\"鉄スクラップ\","
                + "\"grossWeight\":1000.0,\"netWeight\":700.0,"
                + "\"unitPrice\":25,\"amount\":17500}],"
                + "\"totalNetWeight\":700.0,"
                + "\"taxAmount\":1591,"
                + "\"totalAmount\":17500"
                + "}";

        @Test
        @DisplayName("customerInvoiceRegistration を持たない旧スナップショットからでも描ける")
        void reprintsFromLegacySnapshotWithoutRegistrationField() {
            SlipPrintSnapshot legacy = SlipPrintSnapshot.builder()
                    .id(10L).slipId(1L).slipNo(40100)
                    .snapshotJson(LEGACY_SNAPSHOT_JSON)
                    .companySettingsJson(json(settings()))
                    .version(1).createdAt(LocalDateTime.now())
                    .build();
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(legacy);
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            byte[] pdf = service.renderPrintPdf(1L, true, "op");

            assertThat(pdf).isEqualTo(PDF);
            ArgumentCaptor<SlipPrintDTO> captor = ArgumentCaptor.forClass(SlipPrintDTO.class);
            verify(pdfService).buildPdf(captor.capture(), any(CompanySettings.class));
            // 旧JSONに項目が無い → null に復元される（PdfService 側は null なら番号なしで描く）
            assertThat(captor.getValue().getCustomerInvoiceRegistration()).isNull();
            // 復元自体は壊れていないことも併せて確認（他フィールドが巻き添えで消えていないか）
            assertThat(captor.getValue().getCustomerName()).isEqualTo("顧客A");
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40100);
        }

        @Test
        @DisplayName("番号なしの顧客では snapshot JSON が従来と同一バイト（無意味な版が増えない）")
        void snapshotJsonIsByteIdenticalToLegacyFormatWhenRegistrationIsAbsent() {
            // customerInvoiceRegistration を一切セットしない（＝旧スナップショットと同じ状態）。
            SlipPrintDTO data = printData("顧客A");
            String serialized = json(data);

            // NON_NULL のおかげで、値が無い項目はキーごとJSONに出ない。
            assertThat(serialized).as("customerInvoiceRegistration キーが出ないこと")
                    .doesNotContain("customerInvoiceRegistration");

            // 実際に「同一内容なら版を増やさない」経路が効くことも確認する
            // （renderPrintPdf の等価判定は snapshotJson の文字列一致で行う）。
            when(slipService.getPrintData(1L)).thenReturn(data);
            when(companySettingsService.get()).thenReturn(settings());
            when(snapshotMapper.findLatestBySlipId(1L)).thenReturn(snapshot(10L, 3, data));
            when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class))).thenReturn(PDF);

            service.renderPrintPdf(1L, false, "op");

            verify(snapshotMapper, never()).insert(any(SlipPrintSnapshot.class));
        }
    }

    @Test
    void samePaperIncludesPriceTaxModeWithLegacyNullExclusiveCompatibility() {
        var old = printData("テスト"); var explicit = printData("テスト");
        explicit.getItems().get(0).setPriceTaxMode("EXCL");
        assertThat(SlipPrintService.samePaper(old, explicit)).isTrue();
        explicit.getItems().get(0).setPriceTaxMode("INCL");
        assertThat(SlipPrintService.samePaper(old, explicit)).isFalse();
    }

    @Test
    void lateSignatureCannotBeAddedWhenTheTransactionAddressChanged() {
        SlipPrintDTO original = printData("架空名");
        original.setTransactionAddress("保存時住所");
        SlipPrintDTO revised = printData("架空名");
        revised.setTransactionAddress("訂正後住所");
        assertThat(SlipPrintService.samePaper(original, revised)).isFalse();
        revised.setTransactionAddress("保存時住所");
        assertThat(SlipPrintService.samePaper(original, revised)).isTrue();
    }

}
