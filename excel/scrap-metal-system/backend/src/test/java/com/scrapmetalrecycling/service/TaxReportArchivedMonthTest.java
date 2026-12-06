package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.TaxReportDTO.PreflightResponse;
import com.scrapmetalrecycling.dto.TaxReportDTO.ReviewResponse;
import com.scrapmetalrecycling.dto.TaxReportDTO.StatusResponse;
import com.scrapmetalrecycling.entity.MonthlyTaxReport;
import com.scrapmetalrecycling.entity.MonthlyTaxReportFile;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 退避日より前の月（凍結月）は public の月次データと突き合わせない。
 * 本番の 2026-08 は伝票が archive 側にしか無く、public で計算したハッシュは必ず食い違うので、
 * 従来のままだと「元データが変更されています」で確認も送付も永久に止まる。
 */
@ExtendWith(MockitoExtension.class)
class TaxReportArchivedMonthTest {

    @Mock private SlipMapper slipMapper;
    @Mock private PurchasePayableMapper purchasePayableMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private CashDepositMapper cashDepositMapper;
    @Mock private CashExpenseMapper cashExpenseMapper;
    @Mock private com.scrapmetalrecycling.mapper.ExpenseLedgerOpeningMapper expenseLedgerOpeningMapper;
    @Mock private DailyCashCountMapper dailyCashCountMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CompanySettingsMapper companySettingsMapper;
    @Mock private NotificationSettingsMapper notificationSettingsMapper;
    @Mock private MonthlyTaxReportMapper reportMapper;
    @Mock private MonthlyTaxReportFileMapper fileMapper;
    @Mock private NotificationService notificationService;
    @Mock private ShipmentService shipmentService;
    @Spy private TaxReportFrozenFileReviewService frozenFileReviewService = new TaxReportFrozenFileReviewService();
    /**
     * ⚠️ mock ではなく本物を包む。month=13 で {@code YearMonth.of} が DateTimeException を
     * 投げる**実際の挙動**が要る — mock だと素通りするので、年月検査の順序を壊しても赤くならない。
     * jdbc は null でよい（退避スキーマの照会は fail-soft で「退避なし」へ倒れる）。
     * 凍結月のふるまいは {@code doReturn} で被せる（本物を走らせない）。
     */
    @Spy private ArchiveSchemaRegistry archiveSchemaRegistry = new ArchiveSchemaRegistry(null);

    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;
    @InjectMocks private TaxReportService service;

    private MonthlyTaxReport report(String status, String hash) {
        MonthlyTaxReport r = new MonthlyTaxReport();
        r.setId(16L); r.setYearMonth("2026-08"); r.setVersion(2);
        r.setStatus(status); r.setSourceSnapshotHash(hash);
        r.setGeneratedAt(LocalDateTime.of(2026, 8, 28, 22, 54));
        return r;
    }

    @Test
    @DisplayName("凍結月の status: ハッシュが違っても contentStale=false・SENT のまま・archivedMonth=true")
    void statusOfArchivedMonthIsNeverStale() {
        doReturn(true).when(archiveSchemaRegistry).isArchivedMonth(2026, 8);
        when(reportMapper.findLatestByYearMonth("2026-08")).thenReturn(report("SENT", "hash-from-archive-data"));

        StatusResponse res = service.getStatus(2026, 8);

        assertThat(res.isArchivedMonth()).isTrue();
        assertThat(res.isContentStale()).isFalse();
        assertThat(res.getStatus()).isEqualTo("SENT");
        verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
    }

    @Test
    @DisplayName("凍結でない月は従来どおり CHANGED_AFTER_SENT へ遷移する（対照）")
    void nonArchivedMonthStillDetectsChange() {
        doReturn(false).when(archiveSchemaRegistry).isArchivedMonth(2026, 9);
        MonthlyTaxReport sent = report("SENT", "stale");
        sent.setYearMonth("2026-09");
        when(reportMapper.findLatestByYearMonth("2026-09")).thenReturn(sent);

        StatusResponse res = service.getStatus(2026, 9);

        assertThat(res.isArchivedMonth()).isFalse();
        assertThat(res.getStatus()).isEqualTo("CHANGED_AFTER_SENT");
    }

    /**
     * 退避スキーマの照会そのものに失敗したときは「退避なし」と区別がつかない。
     * fail-soft のまま CHANGED_AFTER_SENT を書くと、一過性の失敗が<b>永久の 1 行</b>になる
     * （書いた後は凍結分岐が generate を塞ぐので、画面からは戻せない）。
     *
     * <p>ここでは {@code isArchivedMonth} を<b>被せない</b> — 本物が走り、jdbc=null で
     * 照会が例外になる＝「確かめられなかった」状態がそのまま再現する。</p>
     */
    @Test
    @DisplayName("退避の有無を確かめられなかった月は CHANGED_AFTER_SENT を書き込まない（読みは従来どおり）")
    void statusDoesNotPersistChangedAfterSentWhenArchiveProbeFailed() {
        MonthlyTaxReport sent = report("SENT", "stale");
        when(reportMapper.findLatestByYearMonth("2026-08")).thenReturn(sent);

        StatusResponse res = service.getStatus(2026, 8);

        assertThat(archiveSchemaRegistry.probeFailed())
                .as("照会が失敗して『分からない』状態であること（この試験の前提）").isTrue();
        assertThat(res.isArchivedMonth()).isFalse();   // 読みは fail-soft のまま
        assertThat(res.isContentStale()).isTrue();     // 画面には「変わっている」と出る
        assertThat(res.getStatus()).isEqualTo("SENT"); // が、状態は固定しない
        verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
    }

    @Test
    @DisplayName("凍結月の generate は 409（IllegalStateException）で止まり、1 行も書かない")
    void generateIsRefusedForArchivedMonth() {
        doReturn(true).when(archiveSchemaRegistry).isArchivedMonth(2026, 8);

        assertThatThrownBy(() -> service.generate(2026, 8, false, null, "大王"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("履歴退避済み");
        verify(reportMapper, never()).insert(any(MonthlyTaxReport.class));
    }

    @Test
    @DisplayName("凍結月の preflight は ARCHIVED_MONTH の ERROR 1 件だけで canGenerate=false")
    void preflightOfArchivedMonth() {
        doReturn(true).when(archiveSchemaRegistry).isArchivedMonth(2026, 8);

        PreflightResponse res = service.preflight(2026, 8);

        assertThat(res.isCanGenerate()).isFalse();
        assertThat(res.getChecks()).extracting("code").containsExactly("ARCHIVED_MONTH");
        verify(slipMapper, never()).findPurchaseInRangeForTaxReport(any(), any());
    }

    @Test
    @DisplayName("凍結月の review: contentStale=false・archivedMonth=true")
    void reviewOfArchivedMonthIsNotStale() {
        doReturn(true).when(archiveSchemaRegistry).isArchivedMonth(2026, 8);
        MonthlyTaxReport r = report("GENERATED", "hash-from-archive-data");
        when(reportMapper.findByYearMonthAndVersion("2026-08", 2)).thenReturn(r);
        // ZIP と 3 CSV を最低限そろえる（bundle 検証を通すため）
        TaxReportReviewFlowTestFixtures.stubMinimalBundle(fileMapper, r);

        ReviewResponse res = service.getReview(2026, 8, 2);

        assertThat(res.isArchivedMonth()).isTrue();
        assertThat(res.isContentStale()).isFalse();
    }

    @Test
    @DisplayName("凍結月の confirmReview は元データ突き合わせを飛ばして確認できる")
    void confirmReviewOfArchivedMonthSkipsFreshness() {
        doReturn(true).when(archiveSchemaRegistry).isArchivedMonth(2026, 8);
        MonthlyTaxReport r = report("GENERATED", "hash-from-archive-data");
        when(reportMapper.findLatestByYearMonthForUpdate("2026-08")).thenReturn(r);
        MonthlyTaxReportFile zip = TaxReportReviewFlowTestFixtures.stubMinimalBundle(fileMapper, r);

        service.confirmReview(2026, 8, 2, com.scrapmetalrecycling.util.Sha256.hex(zip.getContent()), "大王");

        verify(slipMapper, never()).findPurchaseInRangeForTaxReport(any(), any());
        assertThat(r.getReviewedAt()).isNotNull();
    }

    /**
     * 凍結月の門は年月検査より**後**に置く。
     * 先に置くと {@code ArchiveSchemaRegistry.isArchivedMonth} の {@code YearMonth.of} が
     * DateTimeException を投げ、GlobalExceptionHandler が {@code IllegalArgumentException} しか
     * 400 へ写さないので、月 13 の照会が 400 から 500 へ落ちる。
     * ここで本物の registry を使っているのはそのため（mock だと素通りして永久に緑）。
     */
    @Test
    @DisplayName("不正な月は凍結月の門より先に弾く: preflight は IllegalArgumentException（=400）")
    void preflightRejectsInvalidMonthAsBadRequest() {
        assertThatThrownBy(() -> service.preflight(2026, 13))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("対象年月が不正です");
    }

    @Test
    @DisplayName("不正な月は凍結月の門より先に弾く: getStatus は IllegalArgumentException（=400）")
    void statusRejectsInvalidMonthAsBadRequest() {
        assertThatThrownBy(() -> service.getStatus(2026, 13))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("対象年月が不正です");
    }
}
