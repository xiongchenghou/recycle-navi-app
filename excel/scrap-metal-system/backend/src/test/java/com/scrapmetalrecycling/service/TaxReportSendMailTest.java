package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.TaxReportDTO.MailDraft;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.MonthlyTaxReport;
import com.scrapmetalrecycling.entity.MonthlyTaxReportFile;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.exception.TaxReportDeliveryException;
import com.scrapmetalrecycling.mapper.MonthlyTaxReportFileMapper;
import com.scrapmetalrecycling.mapper.MonthlyTaxReportMapper;
import com.scrapmetalrecycling.mapper.NotificationSettingsMapper;
import com.scrapmetalrecycling.util.Sha256;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 税理士報告メール送信 — 「送れたつもり」と「テストを本送付と混同」の2つを守る。
 *
 * <p>オーナー運用（2026-08-03 指示）: まず自分宛（テスト）で確認し、
 * 税理士への本送付は別途。テスト送付が sent_at を汚してはいけない —
 * 汚れると履歴上「7月は送付済み」に見えて、本送付を忘れる。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("TaxReportService 税理士報告メール送信")
class TaxReportSendMailTest {

    private static final byte[] PURCHASE_BYTES = TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0);
    private static final byte[] SALES_BYTES = TaxReportCsvGenerator.generateSalesCsv(List.of());
    private static final byte[] EXPENSE_BYTES = TaxReportCsvGenerator.generateExpenseCsv(
            0, List.of(), TaxReportCsvGenerator.ExpenseArtifacts.production());
    private static final byte[] ZIP_BYTES = TaxReportService.buildZip(Map.of(
            "purchase.csv", PURCHASE_BYTES, "sales.csv", SALES_BYTES, "expense.csv", EXPENSE_BYTES));

    @Mock private com.scrapmetalrecycling.mapper.SlipMapper slipMapper;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;
    @Mock private com.scrapmetalrecycling.mapper.SlipItemMapper slipItemMapper;
    @Mock private com.scrapmetalrecycling.mapper.ShipmentMapper shipmentMapper;
    @Mock private com.scrapmetalrecycling.mapper.ShipmentItemMapper shipmentItemMapper;
    @Mock private com.scrapmetalrecycling.mapper.CashDepositMapper cashDepositMapper;
    @Mock private com.scrapmetalrecycling.mapper.CashExpenseMapper cashExpenseMapper;
    @Mock private com.scrapmetalrecycling.mapper.ExpenseLedgerOpeningMapper expenseLedgerOpeningMapper;
    @Mock private com.scrapmetalrecycling.mapper.DailyCashCountMapper dailyCashCountMapper;
    @Mock private com.scrapmetalrecycling.mapper.CustomerMapper customerMapper;
    @Mock private com.scrapmetalrecycling.mapper.CompanySettingsMapper companySettingsMapper;
    @Mock private NotificationSettingsMapper notificationSettingsMapper;
    @Mock private MonthlyTaxReportMapper reportMapper;
    @Mock private MonthlyTaxReportFileMapper fileMapper;
    @Mock private NotificationService notificationService;
    @Mock private ShipmentService shipmentService;
    @Mock private ArchiveSchemaRegistry archiveSchemaRegistry;
    @Spy private TaxReportFrozenFileReviewService frozenFileReviewService =
            new TaxReportFrozenFileReviewService();

    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;
    @InjectMocks
    private TaxReportService service;

    private MonthlyTaxReport report;

    @BeforeEach
    void setUp() {
        report = new MonthlyTaxReport();
        report.setId(9L);
        report.setYearMonth("2026-07");
        report.setVersion(1);
        report.setStatus("GENERATED");
        report.setSourceSnapshotHash(service.computeSnapshotHash(service.loadMonthData(2026, 7)));
        report.setReviewedAt(java.time.LocalDateTime.of(2026, 8, 1, 9, 0));
        report.setReviewedBy("大王");
        report.setReviewedZipSha256(Sha256.hex(ZIP_BYTES));
        when(reportMapper.findLatestByYearMonth("2026-07")).thenReturn(report);
        when(reportMapper.findLatestByYearMonthForUpdate("2026-07")).thenReturn(report);

        MonthlyTaxReportFile zip = new MonthlyTaxReportFile();
        zip.setFileName("202607_税理士提出.zip");
        zip.setContent(ZIP_BYTES);
        when(fileMapper.findByReportIdAndType(9L, "ZIP")).thenReturn(zip);
        when(fileMapper.findByReportIdAndType(9L, "PURCHASE"))
                .thenReturn(file("PURCHASE", "purchase.csv", PURCHASE_BYTES));
        when(fileMapper.findByReportIdAndType(9L, "SALES"))
                .thenReturn(file("SALES", "sales.csv", SALES_BYTES));
        when(fileMapper.findByReportIdAndType(9L, "EXPENSE"))
                .thenReturn(file("EXPENSE", "expense.csv", EXPENSE_BYTES));

        NotificationSettings ns = new NotificationSettings();
        ns.setEmailTo("admin@example.test");
        ns.setTaxReportEmailTo("zeirishi@example.com");
        when(notificationSettingsMapper.selectFirst()).thenReturn(ns);
        when(notificationSettingsMapper.selectFirstForUpdate()).thenReturn(ns);
        when(fileMapper.findMetaByReportId(9L)).thenReturn(List.of());
    }

    private static MonthlyTaxReportFile file(String type, String name, byte[] content) {
        MonthlyTaxReportFile file = new MonthlyTaxReportFile();
        file.setFileType(type);
        file.setFileName(name);
        file.setContent(content);
        return file;
    }

    private Map<String, Object> sendWithDraftSha(String draftSha256, String toOverride) {
        return service.sendMail(2026, 7, 1, Sha256.hex(ZIP_BYTES),
                toOverride, draftSha256, "大王");
    }

    @Test
    @DisplayName("厳格草稿は版・ZIP摘要・ZIP名と決定的な草稿摘要を返す")
    void strictDraftCarriesDeterministicIdentity() {
        String attachmentDigest = Sha256.hex(ZIP_BYTES);

        MailDraft first = service.mailDraft(2026, 7, 1, attachmentDigest);
        MailDraft second = service.mailDraft(2026, 7, 1, attachmentDigest);

        assertThat(first.getVersion()).isEqualTo(1);
        assertThat(first.getAttachmentSha256()).isEqualTo(attachmentDigest);
        assertThat(first.getAttachmentFileName()).isEqualTo("202607_税理士提出.zip");
        assertThat(first.getDraftSha256())
                .matches("[0-9a-f]{64}")
                .isEqualTo(second.getDraftSha256());
    }

    @Test
    @DisplayName("正式送付は草稿摘要が無ければSMTP前に拒否する")
    void formalSendRequiresDraftIdentity() {
        assertThatThrownBy(() -> service.sendMail(
                2026, 7, 1, Sha256.hex(ZIP_BYTES), null, "大王"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("草稿");

        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("表示後に正式宛先が変わったら409でSMTPを呼ばない")
    void recipientDriftRejectsFormalSendWithoutMail() {
        MailDraft displayed = service.mailDraft(2026, 7, 1, Sha256.hex(ZIP_BYTES));
        NotificationSettings changed = new NotificationSettings();
        changed.setEmailTo("admin@example.test");
        changed.setTaxReportEmailTo("changed-tax@example.com");
        when(notificationSettingsMapper.selectFirst()).thenReturn(changed);
        when(notificationSettingsMapper.selectFirstForUpdate()).thenReturn(changed);

        assertThatThrownBy(() -> sendWithDraftSha(displayed.getDraftSha256(), null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("草稿");

        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("表示後に会社名由来の件名・本文が変わったら409でSMTPを呼ばない")
    void companyTemplateDriftRejectsFormalSendWithoutMail() {
        MailDraft displayed = service.mailDraft(2026, 7, 1, Sha256.hex(ZIP_BYTES));
        when(companySettingsMapper.selectList(null)).thenReturn(List.of(
                CompanySettings.builder().companyName("変更後商事").build()));

        assertThatThrownBy(() -> sendWithDraftSha(displayed.getDraftSha256(), null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("草稿");

        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("テスト送付（宛先指定）: 件名に【テスト】が付き、sent_at は汚さない")
    void testSendDoesNotMarkSent() {
        Map<String, Object> out = service.sendMail(
                2026, 7, 1, Sha256.hex(ZIP_BYTES), "owner@example.test", "大王");

        assertThat(out.get("test")).isEqualTo(true);
        assertThat(out.get("to")).isEqualTo("owner@example.test");
        assertThat(out).doesNotContainKey("sentAt");

        verify(notificationService).sendEmailWithAttachment(
                eq("owner@example.test"),
                startsWith("【テスト】"),
                contains("テスト送付"),
                eq("202607_税理士提出.zip"),
                any(byte[].class));
        // 送信済みマークが付いていない（status 変更・sent_at 記録なし）
        verify(reportMapper, never()).updateById((MonthlyTaxReport) argThat(
                r -> r instanceof MonthlyTaxReport m && "SENT".equals(m.getStatus())));
    }

    @Test
    @DisplayName("本送付（宛先省略）: 税理士専用宛先へ送り、一般通知宛先を使わない")
    void realSendUsesConfiguredRecipient() {
        MailDraft displayed = service.mailDraft(2026, 7, 1, Sha256.hex(ZIP_BYTES));
        Map<String, Object> out = sendWithDraftSha(displayed.getDraftSha256(), null);

        assertThat(out.get("test")).isEqualTo(false);
        assertThat(out.get("to")).isEqualTo("zeirishi@example.com");

        verify(notificationService).sendEmailWithAttachment(
                eq("zeirishi@example.com"),
                argThat(s -> !s.contains("テスト")),
                argThat(b -> !b.contains("テスト送付")),
                eq("202607_税理士提出.zip"),
                any(byte[].class));
    }

    @Test
    @DisplayName("税理士専用宛先が未設定なら一般通知の管理者アドレスへフォールバックしない")
    void formalSendNeverFallsBackToGeneralNotificationRecipient() {
        NotificationSettings onlyGeneralRecipient = new NotificationSettings();
        onlyGeneralRecipient.setEmailTo("admin@example.test");
        when(notificationSettingsMapper.selectFirst()).thenReturn(onlyGeneralRecipient);
        when(notificationSettingsMapper.selectFirstForUpdate()).thenReturn(onlyGeneralRecipient);

        MailDraft displayed = service.mailDraft(2026, 7, 1, Sha256.hex(ZIP_BYTES));

        assertThat(displayed.getTo()).isEmpty();
        assertThatThrownBy(() -> sendWithDraftSha(displayed.getDraftSha256(), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("正式宛先");
        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("宛先が無ければ止まる（設定も指定も空）")
    void failsWithoutRecipient() {
        when(notificationSettingsMapper.selectFirst()).thenReturn(null);
        when(notificationSettingsMapper.selectFirstForUpdate()).thenReturn(null);
        MailDraft displayed = service.mailDraft(2026, 7, 1, Sha256.hex(ZIP_BYTES));

        assertThatThrownBy(() -> sendWithDraftSha(displayed.getDraftSha256(), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("宛先");
        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("レポート未生成なら 404（空のメールを送らない）")
    void failsWhenNoReport() {
        when(reportMapper.findLatestByYearMonth("2026-07")).thenReturn(null);
        when(reportMapper.findLatestByYearMonthForUpdate("2026-07")).thenReturn(null);

        assertThatThrownBy(() -> service.sendMail(
                2026, 7, 1, Sha256.hex(ZIP_BYTES), "owner@example.test", "大王"))
                .hasMessageContaining("未生成");
        verifyNoInteractions(notificationService);
    }

    @Test
    @DisplayName("SMTP失敗は投届け専用例外になりレポートをSENTにしない")
    void mailFailureIsTypedAndDoesNotMarkSent() {
        doThrow(new IllegalStateException("メール送信に失敗しました: SMTP down"))
                .when(notificationService).sendEmailWithAttachment(any(), any(), any(), any(), any());

        assertThatThrownBy(() -> service.sendMail(
                2026, 7, 1, Sha256.hex(ZIP_BYTES), "owner@example.test", "大王"))
                .isInstanceOf(TaxReportDeliveryException.class)
                .hasMessageContaining("メール送信に失敗");
        assertThat(report.getStatus()).isEqualTo("GENERATED");
        verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
    }

    @Test
    @DisplayName("メール無効も投届け専用例外になりレポートをSENTにしない")
    void disabledEmailIsTypedAndDoesNotMarkSent() {
        doThrow(new IllegalStateException("メール通知が無効です（通知設定で有効化してください）"))
                .when(notificationService).sendEmailWithAttachment(any(), any(), any(), any(), any());

        assertThatThrownBy(() -> service.sendMail(
                2026, 7, 1, Sha256.hex(ZIP_BYTES), "owner@example.test", "大王"))
                .isInstanceOf(TaxReportDeliveryException.class)
                .hasMessageContaining("メール通知が無効");
        assertThat(report.getStatus()).isEqualTo("GENERATED");
        verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
    }
}
