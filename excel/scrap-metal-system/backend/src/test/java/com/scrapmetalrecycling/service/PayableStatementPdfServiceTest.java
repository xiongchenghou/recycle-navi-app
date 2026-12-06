package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.PayableStatementPdfService.Statement;
import com.scrapmetalrecycling.service.PayableStatementPdfService.StatementLine;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 支払明細書 — 取引先へ渡す紙。載せる/落とすを誤ると、そのまま金銭事故になる。
 * オーナー運用は「月末締め・翌月1日に全額を銀行振込・手数料は当方負担」。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("PayableStatementPdfService 支払明細書")
class PayableStatementPdfServiceTest {

    @Mock private PurchasePayableMapper payableMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CompanySettingsService companySettingsService;

    @InjectMocks
    private PayableStatementPdfService service;

    private static final LocalDate DUE = LocalDate.of(2026, 9, 1);

    @BeforeAll
    static void initTableInfo() {
        // Wrapper の条件を SQL に展開して検査するため、TableInfo キャッシュを先に用意する
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), PurchasePayable.class);
    }

    private PurchasePayable payable(long id, Long slipId, String amount, String paid) {
        return PurchasePayable.builder()
                .id(id).slipId(slipId).customerId(7L).customerName("北村金属")
                .dueDate(DUE)
                .amount(new BigDecimal(amount))
                .paidAmount(paid == null ? null : new BigDecimal(paid))
                .status("UNPAID")
                .build();
    }

    private Slip slip(long id, int slipNo, String status) {
        return Slip.builder()
                .id(id).slipNo(slipNo).customerId(7L).customerName("北村金属")
                .transactionDate(LocalDateTime.of(2026, 8, 10, 9, 0))
                .status(status)
                .build();
    }

    private void stubCustomerAndCompany() {
        lenient().when(customerMapper.selectById(anyLong()))
                .thenReturn(Customer.builder().id(7L).name("北村金属").build());
        lenient().when(companySettingsService.get()).thenReturn(CompanySettings.builder()
                .companyName("テストリサイクル株式会社")
                .address("東京都〇〇区1-2-3").phone("03-1234-5678")
                .registrationNumber("T1234567890123").build());
    }

    @Nested
    @DisplayName("何を載せるか")
    class Collect {

        @Test
        @DisplayName("伝票番号順に並び、合計は請求額の和")
        void linesAreOrderedAndSummed() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(
                    payable(1L, 102L, "30000", "0"),
                    payable(2L, 101L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    slip(101L, 90101, "LEDGER_CONFIRMED"),
                    slip(102L, 90102, "LEDGER_CONFIRMED")));

            Statement st = service.collect(7L, DUE);

            assertThat(st.lines()).extracting(StatementLine::slipNo)
                    .containsExactly(90101, 90102);
            assertThat(st.total()).isEqualByComparingTo("80000");
            assertThat(st.payTotal()).isEqualByComparingTo("80000");
            assertThat(st.customerName()).isEqualTo("北村金属");
            assertThat(st.lines().get(0).slipDate()).isEqualTo(LocalDate.of(2026, 8, 10));
        }

        @Test
        @DisplayName("作廃済み伝票は落とす — 取り消した取引を相手に請求しない")
        void voidedSlipIsDropped() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(
                    payable(1L, 101L, "50000", "0"),
                    payable(2L, 102L, "30000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    slip(101L, 90101, "LEDGER_CONFIRMED"),
                    slip(102L, 90102, "VOID")));

            Statement st = service.collect(7L, DUE);

            assertThat(st.lines()).extracting(StatementLine::slipNo).containsExactly(90101);
            assertThat(st.total()).isEqualByComparingTo("50000");
        }

        @Test
        @DisplayName("元伝票が引けなくても行は残る — 金額の根拠は買掛金側にある")
        void missingSlipStillProducesLine() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 999L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of());

            Statement st = service.collect(7L, DUE);

            assertThat(st.lines()).hasSize(1);
            assertThat(st.lines().get(0).slipNo()).isNull();
            assertThat(st.total()).isEqualByComparingTo("50000");
        }

        @Test
        @DisplayName("支払済がある場合、振込額は残高（請求額ではない）")
        void payTotalIsRemaining() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", "20000")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));

            Statement st = service.collect(7L, DUE);

            assertThat(st.total()).isEqualByComparingTo("50000");
            assertThat(st.paidTotal()).isEqualByComparingTo("20000");
            assertThat(st.payTotal()).isEqualByComparingTo("30000");
        }

        @Test
        @DisplayName("paidAmount が null でも 0 として扱う")
        void nullPaidIsZero() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", null)));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));

            assertThat(service.collect(7L, DUE).payTotal()).isEqualByComparingTo("50000");
        }

        @Test
        @DisplayName("対象の買掛金が無ければ 404 — 空の紙を渡さない")
        void notFoundWhenNoPayables() {
            when(payableMapper.selectList(any())).thenReturn(List.of());

            assertThatThrownBy(() -> service.collect(7L, DUE))
                    .isInstanceOf(ResourceNotFoundException.class)
                    .hasMessageContaining("買掛金がありません");
        }

        @Test
        @DisplayName("顧客マスタが引けなければ買掛金側の取引先名で出す")
        void fallsBackToPayableCustomerName() {
            when(customerMapper.selectById(anyLong())).thenReturn(null);
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));

            assertThat(service.collect(7L, DUE).customerName()).isEqualTo("北村金属");
        }

        @Test
        @DisplayName("取消済み(CANCELLED)の買掛金はクエリ段階で除外する")
        @SuppressWarnings("unchecked")
        void cancelledIsExcludedByQuery() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));

            service.collect(7L, DUE);

            ArgumentCaptor<LambdaQueryWrapper<PurchasePayable>> cap =
                    ArgumentCaptor.forClass(LambdaQueryWrapper.class);
            verify(payableMapper).selectList(cap.capture());
            LambdaQueryWrapper<PurchasePayable> qw = cap.getValue();
            assertThat(qw.getTargetSql())
                    .isEqualTo("(customer_id = ? AND due_date = ? AND status <> ?)");
            assertThat(qw.getParamNameValuePairs().values())
                    .containsExactlyInAnyOrder(7L, DUE, "CANCELLED");
        }
    }

    @Nested
    @DisplayName("PDF 化")
    class Pdf {

        @Test
        @DisplayName("%PDF ヘッダで始まる非空バイト列")
        void generatesPdf() {
            stubCustomerAndCompany();
            when(payableMapper.selectList(any())).thenReturn(List.of(
                    payable(1L, 101L, "50000", "0"),
                    payable(2L, 102L, "30000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    slip(101L, 90101, "LEDGER_CONFIRMED"),
                    slip(102L, 90102, "LEDGER_CONFIRMED")));

            byte[] pdf = service.generate(7L, DUE);

            assertThat(pdf).isNotEmpty();
            assertThat(new String(pdf, 0, 4, StandardCharsets.ISO_8859_1)).isEqualTo("%PDF");
            // 大王裁定 2026-09-15（64-0）: この会社が出す紙に地色を置かない。
            PdfInkProbe.keep(pdf, "payable-statement.pdf");
            PdfInkProbe.assertNoInkedFill(pdf, "支払明細書");
            // 裁定 68-5: 合計表の区切りは明細表の縦線に乗る（線が紙の下まで通る）。
            PdfInkProbe.assertLowerTableAlignsWithUpper(pdf, "支払明細書");
        }

        @Test
        @DisplayName("会社設定が未登録でも紙は出る")
        void survivesMissingCompanySettings() {
            when(customerMapper.selectById(anyLong()))
                    .thenReturn(Customer.builder().id(7L).name("北村金属").build());
            when(companySettingsService.get()).thenReturn(null);
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList()))
                    .thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));

            assertThat(service.generate(7L, DUE)).isNotEmpty();
        }
    }
    @Nested
    @DisplayName("相手の登録番号（大王 2026-10-23「不印假号」）")
    class Registration {

        private Statement collectWith(String registration, String status) {
            when(customerMapper.selectById(anyLong())).thenReturn(Customer.builder().id(7L).name("北村金属")
                    .invoiceRegistration(registration).invoiceRegistrationStatus(status).build());
            when(payableMapper.selectList(any())).thenReturn(List.of(payable(1L, 101L, "50000", "0")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(101L, 90101, "LEDGER_CONFIRMED")));
            return service.collect(7L, DUE);
        }

        @Test
        @DisplayName("🔴 国税庁に登録なしと確認済み（VERIFIED_NOT_FOUND）→ 番号を載せない")
        void verifiedNotFoundIsNotPrinted() {
            assertThat(collectWith("T2020001162686", "VERIFIED_NOT_FOUND").invoiceRegistration()).isNull();
        }

        @Test
        @DisplayName("未確認（UNVERIFIED）・登録あり（VERIFIED_REGISTERED）→ 従来どおり載せる")
        void otherStatusesArePrinted() {
            assertThat(collectWith("T2020001162686", "UNVERIFIED").invoiceRegistration()).isEqualTo("T2020001162686");
            assertThat(collectWith("T1180301018771", "VERIFIED_REGISTERED").invoiceRegistration()).isEqualTo("T1180301018771");
        }
    }
}
