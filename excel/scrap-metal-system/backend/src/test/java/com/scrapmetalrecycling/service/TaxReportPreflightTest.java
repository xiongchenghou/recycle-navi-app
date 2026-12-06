package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.TaxReportDTO.CheckItem;
import com.scrapmetalrecycling.dto.TaxReportDTO.PreflightResponse;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * プリフライト18検査のテスト（F2）。
 * 6 本目 = SALES_UNIT_UNKNOWN、14 本目 = DRAFT_SALE_EXCLUDED、
 * 15 本目 = UNPAID_PAYABLE、16 本目 = EMPTY_MONTH。
 *
 * ドキュメント化された検査の本スキーマへのマッピング:
 *   1 SALE_DATE_SCOPE      売上日付の対象月範囲（WARNING）
 *   2 ANOMALOUS_DATE       異常年・未来日付 — 実サンプルの2027年6月2日型（ERROR）
 *                          ※対象期間周辺（月初+2ヶ月未満）に作成された行のみ typo 扱い
 *   3 ZERO_AMOUNT          金額ゼロ/NULL + 売上の正味重量/金額計ゼロ（ERROR）
 *   4 EMPTY_CUSTOMER       顧客名空（ERROR）
 *   5 EMPTY_PRODUCT        品目名空（ERROR）
 *   6 SALES_UNIT_UNKNOWN   売上明細の記録時単位不明（WARNING）
 *   7 LEDGER_UNCONFIRMED   月内PURCHASE伝票の未記帳（WARNING）
 *   8 CASH_CONTINUITY      小口現金残高の継続性（WARNING）
 *   9 MODIFIED_AFTER_CLOSE 日次締め後のデータ変更（WARNING）
 *  10 MISSING_DAILY_CLOSE  未締め営業日（WARNING）
 *  11 UNCLASSIFIED_EXPENSE 未分類経費（WARNING）
 *  12 DELIMITER_SAFETY     3本CSVへ出力する自由記述フィールドの区切り文字混入（ERROR）
 *  13 SALE_NOT_IN_REPORT   売鉄伝票があるのに派生出荷が無く売上記録CSVに載らない（ERROR）
 *  14 DRAFT_SALE_EXCLUDED  母伝票が下書きの派生出荷（WARNING）
 *  15 UNPAID_PAYABLE       対象月末時点の未払買掛（WARNING）
 *  16 EMPTY_MONTH          対象月に出力対象データが無い（ERROR）
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("税理士月次レポート プリフライト18検査テスト")
class TaxReportPreflightTest {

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
    @Mock private ArchiveSchemaRegistry archiveSchemaRegistry;

    @Mock private SlipLegalLedgerService legalLedgerService;

    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;
    @InjectMocks
    private TaxReportService service;

    private CheckItem check(PreflightResponse res, String code) {
        return res.getChecks().stream()
                .filter(c -> code.equals(c.getCode()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("検査が見つかりません: " + code));
    }

    private Slip cleanSlip(long id, int day) {
        return Slip.builder()
                .id(id).slipNo(1000 + (int) id)
                .transactionDate(LocalDateTime.of(2026, 6, day, 10, 0))
                .customerName("吉田").totalAmount(new BigDecimal("1000"))
                .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH")
                .build();
    }

    private Shipment cleanShipment(long id, int day) {
        return Shipment.builder()
                .id(id).status("confirmed").customerName("富山繫")
                .shipmentDate(LocalDateTime.of(2026, 6, day, 9, 0))
                .build();
    }

    @Test
    @DisplayName("データが1件も無い月は EMPTY_MONTH だけが立ち、生成できない（2026-09-01 に契約変更）")
    void cleanMonthAllZero() {
        PreflightResponse res = service.preflight(2026, 6);
        // 順序・個数・一意性を固定し、追加漏れや重複も可視化する。
        assertThat(res.getChecks()).hasSize(21);  // +2: 仕入先住所が空 / 銅を含む仕入で住所が空（扣税・裁定 11-2）・+1: 材質未確認（裁定 207）・+1: 前の版の後に直した売鉄伝票（裁定 261）
        assertThat(res.getChecks()).extracting(CheckItem::getCode).containsExactly(
                "SALE_DATE_SCOPE", "ANOMALOUS_DATE", "ZERO_AMOUNT", "NONPOSITIVE_PURCHASE", "EMPTY_CUSTOMER",
                "EMPTY_PRODUCT", "LEDGER_UNCONFIRMED", "CASH_CONTINUITY",
                "MODIFIED_AFTER_CLOSE", "MISSING_DAILY_CLOSE", "UNCLASSIFIED_EXPENSE", "EXPENSE_NAME_MAPPED",
                "DELIMITER_SAFETY", "SALE_NOT_IN_REPORT", "DRAFT_SALE_EXCLUDED",
                "UNPAID_PAYABLE", "EMPTY_MONTH",
                // 扣税（裁定 11-2）。🔴 どちらも WARNING —— 住所が空であること自体は違法ではない
                "SUPPLIER_ADDRESS_MISSING", "COPPER_SUPPLIER_ADDRESS_MISSING",
                "TAX_MATERIAL_UNCONFIRMED",
                // 裁定 261（売鉄記録 第 3 便 B）。WARNING —— 直すのは正しい仕事で、止めるものではない
                "SALE_CORRECTED_AFTER_REPORT");
        assertThat(res.getChecks()).extracting(CheckItem::getCode).doesNotHaveDuplicates();

        // ★ここが 2026-09-01 に変わった契約★
        // それまでは「データなしの月は全検査0件・canGenerate=true」だった。つまり
        // <b>中身が見出し行だけの CSV を「異常なし」の顔で生成し、税理士へ送れた</b>。
        // 検査1〜14 はすべて「異常の<b>件数</b>」を数えるので、ソースが空なら全部 0 に
        // なるのは当然で、それを「問題なし」と読むのが誤りだった。
        // 9/1 に取引履歴を archive スキーマへ退避したことで、税理士報告の画面が既定で開く
        // 「前月」がまさにこの状態になり（8月: 伝票 2,204 枚・4.99 億円が archive 側）、
        // 空の完成品を送れてしまう経路が現実の危険になったので EMPTY_MONTH を足した。
        // 本当に取引ゼロの月（開業前など）は force で通す。
        assertThat(res.getChecks()).filteredOn(c -> !"EMPTY_MONTH".equals(c.getCode()))
                .allSatisfy(c -> assertThat(c.getCount()).isZero());
        assertThat(res.getChecks()).filteredOn(c -> "EMPTY_MONTH".equals(c.getCode()))
                .singleElement()
                .satisfies(c -> assertThat(c.getCount()).isEqualTo(1));
        assertThat(res.isCanGenerate())
                .as("空の月をそのまま生成できてはいけない（force でだけ通す）")
                .isFalse();

        // 重大度マッピング: 2,3,4,5,11,15=ERROR / 1,6,7,8,9,10,12,13,14,16,17=WARNING
        assertThat(res.getChecks()).filteredOn(c -> "ERROR".equals(c.getSeverity()))
                .extracting(CheckItem::getCode)
                .containsExactlyInAnyOrder("ANOMALOUS_DATE", "ZERO_AMOUNT",
                        "EMPTY_CUSTOMER", "EMPTY_PRODUCT", "DELIMITER_SAFETY",
                        "SALE_NOT_IN_REPORT", "EMPTY_MONTH");
        assertThat(res.getChecks()).filteredOn(c -> "WARNING".equals(c.getSeverity()))
                .extracting(CheckItem::getCode)
                .containsExactlyInAnyOrder("SALE_DATE_SCOPE", "LEDGER_UNCONFIRMED",
                        "CASH_CONTINUITY", "MODIFIED_AFTER_CLOSE",
                        "MISSING_DAILY_CLOSE", "UNCLASSIFIED_EXPENSE", "EXPENSE_NAME_MAPPED",
                        // 下書き由来の出荷を売上記録CSVから外した分の可視化（生成はブロックしない）
                        "DRAFT_SALE_EXCLUDED", "UNPAID_PAYABLE",
                        // 印刷済みで 0 円以下の仕入は警告して通す（大王 2026-10-09）
                        "NONPOSITIVE_PURCHASE",
                        // 🔴 扣税の 2 本は<b>必ず WARNING 側</b>（裁定 11-2）。ERROR にすると
                        //    住所が空なだけで月次が出せなくなる —— それは別の事故
                        "SUPPLIER_ADDRESS_MISSING", "COPPER_SUPPLIER_ADDRESS_MISSING",
                        // 🔴 裁定 207: 未分類は提醒だけ。ERROR にしない
                        "TAX_MATERIAL_UNCONFIRMED",
                        // 🔴 裁定 261: 前の版の後に直した売鉄伝票は言うだけ。ERROR にしない
                        "SALE_CORRECTED_AFTER_REPORT");
    }

    @Test
    @DisplayName("検査19: 前の版を作った後に直した売鉄伝票を番号つきで数え、生成は止めない（裁定 261）")
    void saleCorrectedAfterReportCountsWithSlipNosAndNeverBlocks() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(cleanSlip(1L, 5)));
        LocalDateTime made = LocalDateTime.of(2026, 7, 1, 9, 0);
        when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(MonthlyTaxReport.builder()
                .id(10L).yearMonth("2026-06").version(2).status("GENERATED").generatedAt(made).build());
        // 月の窓（6/1 0:00 以上・7/1 0:00 未満）と、最新の版を作った時刻で引く
        when(reportMapper.findSaleSlipNosChangedAfter(LocalDateTime.of(2026, 6, 1, 0, 0), LocalDateTime.of(2026, 7, 1, 0, 0), made))
                .thenReturn(List.of(38011, 38012));

        PreflightResponse res = service.preflight(2026, 6);

        CheckItem c = check(res, "SALE_CORRECTED_AFTER_REPORT");
        assertThat(c.getCount()).isEqualTo(2);
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getMessage()).contains("第 2 版").contains("訂正理由");
        assertThat(c.getSampleSlipNos()).containsExactly(38011, 38012);
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査19: まだ 1 度も作っていない月・作成時刻の無い版は 0（比べる版が無い。DB も引かない）")
    void saleCorrectedAfterReportIsZeroWithoutPreviousVersion() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(cleanSlip(1L, 5)));

        assertThat(check(service.preflight(2026, 6), "SALE_CORRECTED_AFTER_REPORT").getCount()).isZero();

        when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(MonthlyTaxReport.builder()
                .id(10L).yearMonth("2026-06").version(1).status("GENERATED").build());
        CheckItem c = check(service.preflight(2026, 6), "SALE_CORRECTED_AFTER_REPORT");
        assertThat(c.getCount()).isZero();
        assertThat(c.getMessage()).doesNotContain("訂正理由");
        org.mockito.Mockito.verify(reportMapper, org.mockito.Mockito.never()).findSaleSlipNosChangedAfter(any(), any(), any());
    }

    @Test
    @DisplayName("検査18: 材質未確認の品名を数え、名前は 5 件まで見せ、生成は止めない（裁定 207）")
    void taxMaterialUnconfirmedCountsAndNeverBlocks() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(cleanSlip(1L, 5)));
        when(productMapper.findTaxMaterialUnconfirmed()).thenReturn(java.util.stream.IntStream.rangeClosed(1, 7)
                .mapToObj(i -> com.scrapmetalrecycling.entity.Product.builder().name("品" + i).build()).toList());

        PreflightResponse res = service.preflight(2026, 6);

        CheckItem c = check(res, "TAX_MATERIAL_UNCONFIRMED");
        assertThat(c.getCount()).isEqualTo(7);
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getMessage()).contains("品1、品2、品3、品4、品5").doesNotContain("品6").contains("ほか 2 件");
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査16: 仕入先の住所が空の伝票を数える（WARNING・生成は止めない）")
    void supplierAddressMissingCounts() {
        Slip withAddress = cleanSlip(1L, 5);
        withAddress.setCustomerId(11L);
        Slip withoutAddress = cleanSlip(2L, 6);
        withoutAddress.setCustomerId(22L);
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(withAddress, withoutAddress));
        Customer has = new Customer();
        has.setId(11L);
        has.setAddress("神奈川県厚木市戸田1282");
        Customer none = new Customer();
        none.setId(22L);
        when(customerMapper.findByIdList(any())).thenReturn(List.of(has, none));

        PreflightResponse res = service.preflight(2026, 6);

        CheckItem c = check(res, "SUPPLIER_ADDRESS_MISSING");
        assertThat(c.getSeverity()).as("🔴 住所が空なだけで月次を止めない").isEqualTo("WARNING");
        assertThat(c.getCount()).as("母数 2 件のうち 1 件だけ").isEqualTo(1);
        assertThat(c.getSampleSlipNos()).containsExactly(1002);

        // T10: 主档が空でも台帳の凍結値に住所があれば CSV には住所が出る＝警告しない（証跡 CSV と同じ口径）
        when(legalLedgerService.snapshotsForSlips(any())).thenReturn(java.util.Map.of(withoutAddress.getId(),
                new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(null, "取引時の住所", null, null, null)));
        assertThat(check(service.preflight(2026, 6), "SUPPLIER_ADDRESS_MISSING").getCount())
                .as("台帳に住所がある分は数えない").isZero();
        when(legalLedgerService.snapshotsForSlips(any())).thenReturn(java.util.Map.of());
        assertThat(res.getChecks()).filteredOn(x -> "ERROR".equals(x.getSeverity()))
                .extracting(CheckItem::getCode).doesNotContain("SUPPLIER_ADDRESS_MISSING");
    }

    @Test
    @DisplayName("検査17: 銅を含む仕入だけを別に数える（登録番号を持つ相手は外す）")
    void copperSupplierAddressMissingCounts() {
        // 2026-09-01 以降・住所なし・登録番号なし・銅を含む → 数える
        Slip copper = Slip.builder().id(3L).slipNo(1003)
                .transactionDate(LocalDateTime.of(2026, 6, 10, 10, 0))
                .customerName("田中").totalAmount(new BigDecimal("1000"))
                .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH")
                .customerId(33L).build();
        // ⚠️ 対象月は 6 月だが、判定は<b>伝票の取引日</b>で行う。制度開始前の日付は数えない
        Slip beforeLaw = Slip.builder().id(4L).slipNo(1004)
                .transactionDate(LocalDateTime.of(2026, 6, 11, 10, 0))
                .customerName("佐藤").totalAmount(new BigDecimal("1000"))
                .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH")
                .customerId(33L).build();
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(copper, beforeLaw));
        Customer none = new Customer();
        none.setId(33L);
        when(customerMapper.findByIdList(any())).thenReturn(List.of(none));
        when(slipItemMapper.findBySlipIds(any())).thenReturn(List.of(
                SlipItem.builder().slipId(3L).lineNo(1).productName("銅線")
                        .netWeight(new BigDecimal("10")).amount(new BigDecimal("1000"))
                        .taxMaterialClassification("COPPER_BASED").build(),
                SlipItem.builder().slipId(4L).lineNo(1).productName("鉄くず")
                        .netWeight(new BigDecimal("10")).amount(new BigDecimal("1000"))
                        .taxMaterialClassification("IRON_BASED").build()));

        PreflightResponse res = service.preflight(2026, 6);

        CheckItem c = check(res, "COPPER_SUPPLIER_ADDRESS_MISSING");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).as("銅の 1 件だけ（鉄は数えない）").isZero();
        // ⚠️ 6 月の伝票は制度開始（2026-09-01）より前なので 0 件が正しい。
        //    母数が効いていることは検査16 が 1 件で示している
        assertThat(check(res, "SUPPLIER_ADDRESS_MISSING").getCount())
                .as("母数: 同じ 2 件は住所なしとして数えられている").isEqualTo(2);
    }

    @Test
    @DisplayName("検査17: 銅の住所は台帳の凍結値が先・どちらも空なら数える（制度開始後・登録番号なし・銅だけ）")
    void copperAddressPrefersFrozenLedger() {
        Slip frozen = cleanSlip(1L, 1);
        Slip blank = cleanSlip(2L, 2);
        Slip iron = cleanSlip(3L, 3);
        Slip registered = cleanSlip(4L, 4);
        for (Slip s : List.of(frozen, blank, iron)) {
            s.setTransactionDate(s.getTransactionDate().withMonth(9));
            s.setCustomerId(33L);
        }
        registered.setTransactionDate(registered.getTransactionDate().withMonth(9));
        registered.setCustomerId(34L);
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(frozen, blank, iron, registered));
        Customer none = new Customer();
        none.setId(33L);
        Customer withNumber = new Customer();
        withNumber.setId(34L);
        withNumber.setInvoiceRegistration("T1234567890123");
        when(customerMapper.findByIdList(any())).thenReturn(List.of(none, withNumber));
        when(slipItemMapper.findBySlipIds(any())).thenReturn(List.of(
                copperItem(1L), copperItem(2L), copperItem(4L),
                SlipItem.builder().slipId(3L).lineNo(1).productName("鉄くず")
                        .netWeight(new BigDecimal("10")).amount(new BigDecimal("1000"))
                        .taxMaterialClassification("IRON_BASED").build()));
        when(legalLedgerService.snapshotsForSlips(any())).thenReturn(java.util.Map.of(
                1L, new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(null, "取引時の住所", null, null, null)));

        PreflightResponse res = service.preflight(2026, 9);

        CheckItem c = check(res, "COPPER_SUPPLIER_ADDRESS_MISSING");
        assertThat(c.getCount()).as("台帳にも主档にも住所が無い銅の 1 枚だけ").isEqualTo(1);
        assertThat(c.getSampleSlipNos()).containsExactly(1002);
    }

    private SlipItem copperItem(long slipId) {
        return SlipItem.builder().slipId(slipId).lineNo(1).productName("銅線")
                .netWeight(new BigDecimal("10")).amount(new BigDecimal("1000"))
                .taxMaterialClassification("COPPER_BASED").build();
    }

    @Test
    @DisplayName("検査1: 対象月範囲外の売上日付を数える（WARNING）")
    void check1SaleDateScope() {
        Shipment outOfMonth = cleanShipment(1, 1);
        outOfMonth.setShipmentDate(LocalDateTime.of(2026, 7, 1, 0, 0));
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(outOfMonth));

        CheckItem c = check(service.preflight(2026, 6), "SALE_DATE_SCOPE");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("検査2: 2027年6月型の異常年データ（対象期間中に作成された年typo）を検出する（ERROR・生成ブロック）")
    void check2AnomalousDate() {
        // 実物サンプルに実在した型: 2026年6月のファイルに 2027年6月2日 の売上行
        // （2026年6月中に入力された = created_at が対象期間内 → typo）
        Shipment y2027 = Shipment.builder().id(9L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2027, 6, 2, 9, 0)).customerName("富山繫")
                .createdAt(LocalDateTime.of(2026, 6, 2, 9, 5)).build();
        when(shipmentMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(y2027));
        Slip typoSlip = cleanSlip(8, 2);
        typoSlip.setCreatedAt(LocalDateTime.of(2026, 6, 2, 10, 0));
        when(slipMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(typoSlip));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "ANOMALOUS_DATE");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(2);
        assertThat(res.isCanGenerate()).isFalse();
    }

    @Test
    @DisplayName("検査2: created_at 不明(null)の未来年行は安全側で異常扱いする")
    void check2NullCreatedAtCountedAsAnomaly() {
        Shipment unknown = Shipment.builder().id(9L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2027, 6, 2, 9, 0)).customerName("富山繫").build();
        when(shipmentMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(unknown));

        assertThat(check(service.preflight(2026, 6), "ANOMALOUS_DATE").getCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("検査2: 翌年に作成された正当な翌年データは異常として数えない（過去月の再生成をブロックしない）")
    void check2LegitimateNextYearDataNotCounted() {
        // 2027年6月の正当な業務データ（2027年に作成）が混在しても、
        // 2026年6月のプリフライトは汚染されない
        Shipment legit2027 = Shipment.builder().id(9L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2027, 6, 2, 9, 0)).customerName("富山繫")
                .createdAt(LocalDateTime.of(2027, 6, 2, 9, 5)).build();
        when(shipmentMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(legit2027));
        Slip legitSlip = cleanSlip(8, 2);
        legitSlip.setTransactionDate(LocalDateTime.of(2027, 6, 2, 10, 0));
        legitSlip.setCreatedAt(LocalDateTime.of(2027, 6, 2, 10, 0));
        when(slipMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(legitSlip));

        // 対象月に通常の仕入が1枚ある状態にする。これが無いと「その月のデータが
        // 1件も無い」= EMPTY_MONTH（2026-09-01 追加の ERROR）が立ち、
        // ここで見たい「この検査は WARNING なので提出を止めない」が確かめられない。
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 5)));

        PreflightResponse res = service.preflight(2026, 6);
        assertThat(check(res, "ANOMALOUS_DATE").getCount()).isZero();
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査2: typo判定境界 = 対象月初+2ヶ月（7月末作成は typo、8月初作成は対象外）")
    void check2TypoCreationBoundary() {
        Shipment justInside = Shipment.builder().id(1L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2027, 6, 2, 9, 0)).customerName("A")
                .createdAt(LocalDateTime.of(2026, 7, 31, 23, 59)).build();  // 境界内
        Shipment atBound = Shipment.builder().id(2L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2027, 6, 3, 9, 0)).customerName("B")
                .createdAt(LocalDateTime.of(2026, 8, 1, 0, 0)).build();     // 境界ちょうど → 対象外
        when(shipmentMapper.findFutureYearAnomalies(2026, 6))
                .thenReturn(List.of(justInside, atBound));

        assertThat(check(service.preflight(2026, 6), "ANOMALOUS_DATE").getCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("検査3: 金額ゼロ/NULL（仕入合計・売上単価・経費/入金金額）（ERROR）")
    void check3ZeroAmount() {
        Slip zero = cleanSlip(1, 1);
        zero.setTotalAmount(BigDecimal.ZERO);
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(zero));

        Shipment shipment = cleanShipment(1, 3);
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(
                ShipmentItem.builder().shipmentId(1L).lineNo(1).productName("鉄くず").build()));  // 単価なし

        when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 5))
                        .categoryId(1L).categoryName("手数料").amount(null).build()));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "ZERO_AMOUNT");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).as("出荷の単価なし + 経費の金額NULL。印刷済みの 0 円仕入は ERROR ではない").isEqualTo(2);
        CheckItem w = check(res, "NONPOSITIVE_PURCHASE");
        assertThat(w.getSeverity()).isEqualTo("WARNING");
        assertThat(w.getCount()).isEqualTo(1);
        assertThat(res.isCanGenerate()).isFalse();   // 出荷・経費の ERROR が残っているので
    }

    @Test
    @DisplayName("検査3: 印刷済みの 0 円／負数の仕入伝票だけなら警告で通す（生成を止めない）。金額NULLは ERROR")
    void zeroOrNegativePrintedPurchaseIsWarningNotBlocking() {
        Slip zero = cleanSlip(1, 1);
        zero.setTotalAmount(BigDecimal.ZERO);
        Slip negative = cleanSlip(2, 2);
        negative.setTotalAmount(new BigDecimal("-500"));
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(zero, negative));
        PreflightResponse res = service.preflight(2026, 6);
        assertThat(check(res, "ZERO_AMOUNT").getCount()).isZero();
        CheckItem w = check(res, "NONPOSITIVE_PURCHASE");
        assertThat(w.getSeverity()).isEqualTo("WARNING");
        assertThat(w.getCount()).isEqualTo(2);
        assertThat(w.getSampleSlipNos()).containsExactlyInAnyOrder(1001, 1002);
        assertThat(res.isCanGenerate()).isTrue();

        Slip nullAmount = cleanSlip(3, 3);
        nullAmount.setTotalAmount(null);
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(nullAmount));
        PreflightResponse broken = service.preflight(2026, 6);
        assertThat(check(broken, "ZERO_AMOUNT").getCount()).isEqualTo(1);
        assertThat(broken.isCanGenerate()).isFalse();
    }

    @Test
    @DisplayName("検査3/4/5: 下書き(SAVED)の仕入は CSV に載らないので、金額0・客名なし・品名なしでも ERROR にしない（未記帳 WARNING が名指しする）")
    void draftPurchasesDoNotBlockGeneration() {
        Slip draft = cleanSlip(1, 1);
        draft.setStatus("SAVED");
        draft.setTotalAmount(BigDecimal.ZERO);
        draft.setCustomerName(" ");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(draft, cleanSlip(2, 2)));
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(1L).lineNo(1).productName(" ").build()));
        PreflightResponse res = service.preflight(2026, 6);
        assertThat(check(res, "ZERO_AMOUNT").getCount()).isZero();
        assertThat(check(res, "NONPOSITIVE_PURCHASE").getCount()).isZero();
        assertThat(check(res, "EMPTY_CUSTOMER").getCount()).isZero();
        assertThat(check(res, "EMPTY_PRODUCT").getCount()).isZero();
        assertThat(check(res, "LEDGER_UNCONFIRMED").getCount()).as("下書きは未記帳として名指しされる").isEqualTo(1);
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査3: 単価があっても重量未確定（正味重量/金額計が0）の売上明細を検出する（ERROR）")
    void check3ZeroWeightSales() {
        // 待確認出荷: 単価は合意済みだが重量が全て未記録 → 生成すると「0.0 円」行になる
        Shipment pending = cleanShipment(1, 3);
        pending.setStatus("pending_confirm");
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(pending));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(
                ShipmentItem.builder().shipmentId(1L).lineNo(1).productName("鉄くず")
                        .agreedUnitPrice(new BigDecimal("49")).build(),   // 重量なし → 正味0
                ShipmentItem.builder().shipmentId(1L).lineNo(2).productName("銅A")
                        .agreedUnitPrice(new BigDecimal("100"))
                        .netWeight(new BigDecimal("500")).build()));      // 正常行

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "ZERO_AMOUNT");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(1);
        assertThat(res.isCanGenerate()).isFalse();
    }

    @Test
    @DisplayName("検査4: 顧客名空（仕入先・得意先）（ERROR）")
    void check4EmptyCustomer() {
        Slip noName = cleanSlip(1, 1);
        noName.setCustomerName("  ");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(noName));
        Shipment nullName = cleanShipment(1, 2);
        nullName.setCustomerName(null);
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(nullName));

        CheckItem c = check(service.preflight(2026, 6), "EMPTY_CUSTOMER");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査5: 品目名空の明細（仕入明細・出荷明細）（ERROR）")
    void check5EmptyProduct() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 1)));
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(1L).lineNo(1).productName(" ").build()));
        when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanShipment(1, 2)));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(
                ShipmentItem.builder().shipmentId(1L).lineNo(1).productName(null)
                        .agreedUnitPrice(BigDecimal.ONE).build()));

        CheckItem c = check(service.preflight(2026, 6), "EMPTY_PRODUCT");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査6: 未記帳（LEDGER_CONFIRMED以外）のPURCHASE伝票（WARNING）")
    void check6LedgerUnconfirmed() {
        Slip saved = cleanSlip(1, 1);
        saved.setStatus("SAVED");
        Slip printed = cleanSlip(2, 1);
        printed.setStatus("PRINTED");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(saved, printed, cleanSlip(3, 2)));

        CheckItem c = check(service.preflight(2026, 6), "LEDGER_UNCONFIRMED");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査7: 日次締めの前日繰越と直前締め残高の不一致（WARNING）")
    void check7CashContinuity() {
        // 6/1: 前月末締めなし(期待0)なのに opening=100 → 不一致
        DailyCashCount d1 = DailyCashCount.builder()
                .countDate(LocalDate.of(2026, 6, 1))
                .openingBalance(new BigDecimal("100"))
                .countedTotal(new BigDecimal("500")).build();
        // 6/2: opening=500 は 6/1 の counted_total と一致 → OK
        DailyCashCount d2 = DailyCashCount.builder()
                .countDate(LocalDate.of(2026, 6, 2))
                .openingBalance(new BigDecimal("500"))
                .countedTotal(new BigDecimal("700")).build();
        // 6/3: opening=9999 ≠ 700 → 不一致
        DailyCashCount d3 = DailyCashCount.builder()
                .countDate(LocalDate.of(2026, 6, 3))
                .openingBalance(new BigDecimal("9999"))
                .countedTotal(new BigDecimal("800")).build();
        when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(d1, d2, d3));
        when(dailyCashCountMapper.findLatestBefore(LocalDate.of(2026, 6, 1))).thenReturn(null);

        CheckItem c = check(service.preflight(2026, 6), "CASH_CONTINUITY");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査8: 日次締め後に変更されたデータ（伝票記帳/作廃・入金/経費登録）（WARNING）")
    void check8ModifiedAfterClose() {
        LocalDateTime closedAt = LocalDateTime.of(2026, 6, 1, 18, 0);
        when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(
                DailyCashCount.builder().countDate(LocalDate.of(2026, 6, 1))
                        .countedTotal(BigDecimal.ZERO).closedAt(closedAt).build()));

        Slip after = cleanSlip(1, 1);
        after.setLedgerConfirmedAt(closedAt.plusHours(1));  // 締め後に記帳
        Slip before = cleanSlip(2, 1);
        before.setLedgerConfirmedAt(closedAt.minusHours(1));  // 締め前 → 対象外
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(after, before));

        when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(
                CashDeposit.builder().id(1L).depositDate(LocalDate.of(2026, 6, 1))
                        .amount(BigDecimal.TEN)
                        .createdAt(closedAt.plusMinutes(30)).build()));  // 締め後の入金登録

        CheckItem c = check(service.preflight(2026, 6), "MODIFIED_AFTER_CLOSE");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査9: 取引があるのに日次締めがない営業日（WARNING）")
    void check9MissingDailyClose() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 1), cleanSlip(2, 2)));
        when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 3))
                        .categoryId(1L).categoryName("手数料")
                        .amount(BigDecimal.TEN).build()));
        // 6/1 のみ締め済み → 6/2(伝票), 6/3(経費) の2日が未締め
        when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(
                DailyCashCount.builder().countDate(LocalDate.of(2026, 6, 1))
                        .countedTotal(BigDecimal.ZERO).build()));

        CheckItem c = check(service.preflight(2026, 6), "MISSING_DAILY_CLOSE");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("検査10: 受控科目が未分類の経費（WARNING）— V11/F4 で account_id 口径へ")
    void check10UnclassifiedExpense() {
        when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                // 自由記述はあるが受控科目に落ちていない → 未分類
                CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 5))
                        .categoryId(null).categoryName("雑費").accountId(null)
                        .amount(BigDecimal.TEN).build(),
                CashExpense.builder().id(2L).expenseDate(LocalDate.of(2026, 6, 6))
                        .categoryId(3L).categoryName("").accountId(null)
                        .amount(BigDecimal.TEN).build(),
                // 受控科目に落ちている → 分類済み
                CashExpense.builder().id(3L).expenseDate(LocalDate.of(2026, 6, 7))
                        .categoryId(3L).categoryName("手数料").accountId(17L)
                        .amount(BigDecimal.TEN).build()));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "UNCLASSIFIED_EXPENSE");
        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
        // WARNINGのみなら canGenerate は true（force不要はフロント側判断、ERRORのみブロック）
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査10: 自由記述のカテゴリ名が空でも、受控科目が付いていれば未分類ではない")
    void check10CountsAccountIdNotFreeText() {
        // 旧口径（category_id / category_name の有無）なら 2件とも未分類と数えたケース。
        // 受控科目に落ちていれば税理士側の名寄せは不要なので、新口径では 0件。
        when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 5))
                        .categoryId(null).categoryName(null).accountId(17L)
                        .amount(BigDecimal.TEN).build(),
                CashExpense.builder().id(2L).expenseDate(LocalDate.of(2026, 6, 6))
                        .categoryId(null).categoryName("").accountId(18L)
                        .amount(BigDecimal.TEN).build()));

        CheckItem c = check(service.preflight(2026, 6), "UNCLASSIFIED_EXPENSE");
        assertThat(c.getCount()).isZero();
    }

    @Test
    @DisplayName("検査11: 3本CSVへ出力するフィールドの区切り文字混入を検出する（ERROR・生成ブロック）")
    void check11DelimiterSafety() {
        // 仕入先名にカンマ
        Slip commaName = cleanSlip(1, 1);
        commaName.setCustomerName("吉田,商店");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(commaName));
        // 仕入明細の品目名に改行
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(1L).lineNo(1).productName("鉄\nくず").build()));
        // 得意先名に引用符
        Shipment quoted = cleanShipment(1, 2);
        quoted.setCustomerName("富士\"繫");
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(quoted));
        // 経費カテゴリ名にCR
        when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 5))
                        .categoryId(1L).categoryName("手数\r料").amount(BigDecimal.TEN).build()));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "DELIMITER_SAFETY");
        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(4);
        assertThat(c.getMessage()).contains("カンマ").contains("改行").contains("引用符");
        assertThat(res.isCanGenerate()).isFalse();
    }

    @Test
    @DisplayName("検査11: 安全なデータは0件（読点「、」や全角記号は許容）")
    void check11SafeDataZero() {
        Slip safe = cleanSlip(1, 1);
        safe.setCustomerName("吉田、商店（株）");  // 全角読点・括弧はCSVを壊さない
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(safe));

        assertThat(check(service.preflight(2026, 6), "DELIMITER_SAFETY").getCount()).isZero();
    }

    // ================================================================
    // sampleSlipNos — 対象伝票番号サンプル（業主が /history で自力特定するための手がかり）
    // ================================================================

    @Test
    @DisplayName("sampleSlipNos: 全検査で非null — データなしの月は全て空リスト")
    void samplesNeverNull() {
        PreflightResponse res = service.preflight(2026, 6);
        assertThat(res.getChecks()).allSatisfy(c ->
                assertThat(c.getSampleSlipNos()).isNotNull().isEmpty());
    }

    @Test
    @DisplayName("sampleSlipNos: 検査4 顧客名空 — 仕入伝票の番号のみ返す（出荷由来は件数に数えるが番号は含まない）")
    void samplesEmptyCustomerOnlySlipNos() {
        Slip noName = cleanSlip(1, 1);  // slipNo=1001
        noName.setCustomerName("  ");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(noName));
        Shipment nullName = cleanShipment(1, 2);
        nullName.setCustomerName(null);
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(nullName));

        CheckItem c = check(service.preflight(2026, 6), "EMPTY_CUSTOMER");
        assertThat(c.getCount()).isEqualTo(2);           // 件数の口径は従来どおり
        assertThat(c.getSampleSlipNos()).containsExactly(1001);
    }

    @Test
    @DisplayName("sampleSlipNos: 検査5 明細由来は親伝票の番号へ解決し、同一伝票の複数明細は重複除去する")
    void samplesResolveItemsToParentSlipNoDeduped() {
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 1)));
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(1L).lineNo(1).productName(" ").build(),
                SlipItem.builder().slipId(1L).lineNo(2).productName(null).build()));

        CheckItem c = check(service.preflight(2026, 6), "EMPTY_PRODUCT");
        assertThat(c.getCount()).isEqualTo(2);
        assertThat(c.getSampleSlipNos()).containsExactly(1001);
    }

    @Test
    @DisplayName("sampleSlipNos: 検査2 異常年typo・検査3 金額ゼロ・検査6 未記帳・検査8 締め後変更の伝票番号を返す")
    void samplesAcrossSlipSourcedChecks() {
        // 検査2: 年typoの仕入伝票（slipNo=1008）
        Slip typoSlip = cleanSlip(8, 2);
        typoSlip.setCreatedAt(LocalDateTime.of(2026, 6, 2, 10, 0));
        when(slipMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(typoSlip));

        // 検査3: 金額ゼロ（slipNo=1001）/ 検査6: 未記帳（slipNo=1002 SAVED）
        Slip zero = cleanSlip(1, 1);
        zero.setTotalAmount(BigDecimal.ZERO);
        Slip saved = cleanSlip(2, 1);
        saved.setStatus("SAVED");
        // 検査8: 締め後に記帳された伝票（slipNo=1003）
        LocalDateTime closedAt = LocalDateTime.of(2026, 6, 1, 18, 0);
        Slip modified = cleanSlip(3, 1);
        modified.setLedgerConfirmedAt(closedAt.plusHours(1));
        when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(
                DailyCashCount.builder().countDate(LocalDate.of(2026, 6, 1))
                        .openingBalance(BigDecimal.ZERO)
                        .countedTotal(BigDecimal.ZERO).closedAt(closedAt).build()));
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(zero, saved, modified));

        PreflightResponse res = service.preflight(2026, 6);
        assertThat(check(res, "ANOMALOUS_DATE").getSampleSlipNos()).containsExactly(1008);
        assertThat(check(res, "NONPOSITIVE_PURCHASE").getSampleSlipNos()).containsExactly(1001);
        // 検査6: LEDGER_CONFIRMED 以外は zero(1001)/saved(1002)/modified(1003) のうち SAVED の2件
        //        — zero/modified は LEDGER_CONFIRMED なので saved のみ
        assertThat(check(res, "LEDGER_UNCONFIRMED").getSampleSlipNos()).containsExactly(1002);
        assertThat(check(res, "MODIFIED_AFTER_CLOSE").getSampleSlipNos()).containsExactly(1003);
    }

    @Test
    @DisplayName("sampleSlipNos: 検査11 区切り文字混入 — 伝票名義と明細の混入を親伝票番号で重複除去する")
    void samplesDelimiterSafetyDeduped() {
        // 同一伝票で仕入先名にカンマ + 明細品目名に改行 → 件数2・サンプルは1伝票
        Slip commaName = cleanSlip(1, 1);
        commaName.setCustomerName("吉田,商店");
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(commaName));
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(1L).lineNo(1).productName("鉄\nくず").build()));

        CheckItem c = check(service.preflight(2026, 6), "DELIMITER_SAFETY");
        assertThat(c.getCount()).isEqualTo(2);
        assertThat(c.getSampleSlipNos()).containsExactly(1001);
    }

    @Test
    @DisplayName("sampleSlipNos: 最大20件で打ち切る（件数は全量のまま・遭遇順の先頭20件）")
    void samplesCappedAt20() {
        List<Slip> slips = new java.util.ArrayList<>();
        for (int i = 1; i <= 25; i++) {
            Slip s = cleanSlip(i, Math.min(i, 28));  // slipNo=1001..1025
            s.setStatus("SAVED");                     // 検査6: 未記帳
            slips.add(s);
        }
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(slips);

        CheckItem c = check(service.preflight(2026, 6), "LEDGER_UNCONFIRMED");
        assertThat(c.getCount()).isEqualTo(25);
        assertThat(c.getSampleSlipNos()).hasSize(20);
        assertThat(c.getSampleSlipNos().get(0)).isEqualTo(1001);
        assertThat(c.getSampleSlipNos().get(19)).isEqualTo(1020);
    }

    /**
     * 検査12。本番で 2026-05/06/07 の3レポートが売上0行のまま無警告で生成され、
     * 誰も気づかなかった（売鉄 ¥29,704,213 が申告売上のどこにも出ていない）。
     * 売上記録CSVは shipments × shipment_items だけを行ソースにし slips へ
     * フォールバックしないので、派生出荷の無い売鉄は必ず消える。
     */
    @Test
    @DisplayName("検査12: 派生出荷の無い売鉄を検出し、金額と伝票番号を出して生成を止める")
    void check12SaleNotInReport() {
        Slip sale = Slip.builder()
                .id(900L).slipNo(49258)
                .transactionDate(LocalDateTime.of(2026, 6, 10, 13, 0))
                .customerName("西田金属").totalAmount(new BigDecimal("285600"))
                .slipType("SALE").status("PRINTED").build();
        when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(sale));

        // 対象月に通常の仕入が1枚ある状態にする。これが無いと「その月のデータが
        // 1件も無い」= EMPTY_MONTH（2026-09-01 追加の ERROR）が立ち、
        // ここで見たい SALE_NOT_IN_REPORT だけの生成阻止を確かめられない。
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 5)));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "SALE_NOT_IN_REPORT");

        assertThat(c.getSeverity()).isEqualTo("ERROR");
        assertThat(c.getCount()).isEqualTo(1);
        // 「何円ぶん申告から抜けるのか」を出さないと、件数だけでは重さが伝わらない
        assertThat(c.getMessage()).contains("285600");
        // どの伝票かを追えるようにする（税理士に聞かれるのはここ）
        assertThat(c.getSampleSlipNos()).containsExactly(49258);
        assertThat(res.isCanGenerate()).isFalse();
    }

    @Test
    @DisplayName("検査12: 派生出荷がある売鉄は数えない（正常な売上は警告を出さない）")
    void check12IgnoresSaleWithShipment() {
        // findSaleSlipsWithoutShipment は SQL 側で派生出荷ありを除外するので空が返る
        when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of());

        CheckItem c = check(service.preflight(2026, 6), "SALE_NOT_IN_REPORT");
        assertThat(c.getCount()).isZero();
        assertThat(c.getMessage()).contains("0 円");
    }

    // ================================================================
    //  検査13: 未払のまま提出しようとしていないか（大王の要望・2026-08-08）
    // ================================================================

    /**
     * 検査13。大王の運用は「全部払い終えてから CSV を作る」。この数年一度も破れていないが、
     * 破れた回に気づく手立てが無かった（仕入CSVは支払方法を問わず全部入るので、
     * 未払でも見た目は完成品になる）。数えるのは機械の仕事。
     *
     * <p>WARNING に留めるのは、月末締め直後など「まだ払っていなくて当然」の時期でも
     * 生成したい場面があるため — force で通せる。</p>
     */
    @Test
    @DisplayName("検査13: 未払・一部払いの月結/振込を検出し、残額と伝票番号を出す（WARNING・生成は止めない）")
    void check13UnpaidPayable() {
        PurchasePayable unpaid = PurchasePayable.builder()
                .id(1L).slipId(910L).customerName("山田鉄工")
                .amount(new BigDecimal("120000")).paidAmount(BigDecimal.ZERO)
                .status("UNPAID").build();
        PurchasePayable partial = PurchasePayable.builder()
                .id(2L).slipId(911L).customerName("鈴木商店")
                .amount(new BigDecimal("80000")).paidAmount(new BigDecimal("30000"))
                .status("PARTIAL").build();
        when(purchasePayableMapper.findUnpaidInPeriod(any(), any())).thenReturn(List.of(unpaid, partial));
        when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                Slip.builder().id(910L).slipNo(90101).build(),
                Slip.builder().id(911L).slipNo(90102).build()));

        // 対象月に通常の仕入が1枚ある状態にする。これが無いと「その月のデータが
        // 1件も無い」= EMPTY_MONTH（2026-09-01 追加の ERROR）が立ち、
        // ここで見たい「この検査は WARNING なので提出を止めない」が確かめられない。
        when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                .thenReturn(List.of(cleanSlip(1, 5)));

        PreflightResponse res = service.preflight(2026, 6);
        CheckItem c = check(res, "UNPAID_PAYABLE");

        assertThat(c.getSeverity()).isEqualTo("WARNING");
        assertThat(c.getCount()).isEqualTo(2);
        // 残額 = 120,000 + (80,000 - 30,000)。一部払いは「払った分を引いた残り」で数える
        assertThat(c.getMessage()).contains("170000");
        // どの伝票かを追えること（買掛金画面で消込しに行く導線になる）
        assertThat(c.getSampleSlipNos()).containsExactlyInAnyOrder(90101, 90102);
        // 未払があっても提出自体は止めない（force ではなく既定で通る）
        assertThat(res.isCanGenerate()).isTrue();
    }

    @Test
    @DisplayName("検査13: 全部消込済みの月なら 0 件（この数年の正常な運用がそのまま緑になること）")
    void check13AllSettled() {
        when(purchasePayableMapper.findUnpaidInPeriod(any(), any())).thenReturn(List.of());

        CheckItem c = check(service.preflight(2026, 6), "UNPAID_PAYABLE");
        assertThat(c.getCount()).isZero();
        assertThat(c.getMessage()).contains("0 円");
        assertThat(c.getSampleSlipNos()).isEmpty();
    }

    /**
     * 0件のときに {@code selectBatchIds(空リスト)} を呼ぶと {@code IN ()} という壊れた SQL になる。
     * 正常な月ほどここを通るので、落ちたら毎月落ちる。
     */
    @Test
    @DisplayName("検査13: 0件のとき伝票の一括取得を呼ばない（IN () の壊れたSQLを投げない）")
    void check13SkipsSlipLookupWhenEmpty() {
        when(purchasePayableMapper.findUnpaidInPeriod(any(), any())).thenReturn(List.of());

        service.preflight(2026, 6);

        verify(slipMapper, never()).selectBatchIds(anyList());
    }
}
