package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@code SlipService.getPrintData} が仕入伝票にだけ顧客のインボイス登録番号を
 * DTO に載せること（T2, 2026-09-03 大王裁定「仕入伝票の宛名にだけ相手の登録番号を刷る」）。
 *
 * <p>読むのは<b>顧客マスタの今の値</b>（{@code loadCustomerOrNull}）——
 * 伝票の控え（{@code slips.customer_name}）に番号が紛れていても、そこは見ない。
 * マスタが正なので、マスタを後から直せば次に刷る紙から反映される。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService.getPrintData: 仕入だけ登録番号を載せる")
class SlipServicePrintDataRegistrationTest {

    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private CustomerMapper customerMapper;
    /** V94: 三連票へ刷る署名を引く。この検査では「署名なし」で通す */
    @Mock private CounterSignatureService counterSignatures;
    @Mock private SlipContinuationService continuations;
    @Mock private CounterSessionService counterSessions;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    private Slip slip(String slipType, Long customerId) {
        return Slip.builder()
                .id(1L).slipNo(90100).slipType(slipType)
                .customerId(customerId).customerName("山田太郎")
                .transactionDate(LocalDateTime.of(2026, 9, 3, 10, 0))
                .totalNetWeight(BigDecimal.TEN)
                .totalAmount(new BigDecimal("1000"))
                .taxAmount(new BigDecimal("90"))
                .build();
    }

    private Customer customer(String invoiceRegistration) {
        return customer(invoiceRegistration, null);
    }

    private Customer customer(String invoiceRegistration, String status) {
        return Customer.builder().id(77L).name("山田太郎")
                .invoiceRegistration(invoiceRegistration)
                .invoiceRegistrationStatus(status).build();
    }

    @Test
    @DisplayName("仕入伝票 → DTO に番号が載る")
    void purchaseSlipCarriesRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer("T1234567890123"));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isEqualTo("T1234567890123");
        assertThat(dto.getKeepRegistrationByShrinkingName())
                .as("裁定 74: これから刷る番号付きの紙は「番号を省かず客名を縮める」組版").isTrue();
    }

    @Test
    @DisplayName("販売伝票 → 顧客マスタを引きにすら行かず、番号は載らない")
    void saleSlipNeverCarriesRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("SALE", 77L));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
        assertThat(dto.getKeepRegistrationByShrinkingName())
                .as("番号の無い紙に旗を立てない（控えの JSON を 1 文字も変えず、版が増えない）").isNull();
        // isSale の判定が先に確定するので、顧客マスタへは一度も問い合わせない
        // （不要な DB アクセスをしないことも仕様のうち）。
        verify(customerMapper, never()).selectById(any());
    }

    @Test
    @DisplayName("customerId が null → 番号なし（顧客マスタを引きに行かない）")
    void nullCustomerIdYieldsNoRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", null));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
        verify(customerMapper, never()).selectById(any());
    }

    @Test
    @DisplayName("顧客が見つからない → 番号なし")
    void missingCustomerYieldsNoRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 999L));
        when(customerMapper.selectById(999L)).thenReturn(null);

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
    }

    @Test
    @DisplayName("顧客マスタの番号が不正な形 → 番号なし（検証前の文字列を刷らない）")
    void invalidRegistrationYieldsNoRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer("T123"));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
    }

    @Test
    @DisplayName("顧客マスタの番号が空文字 → 番号なし")
    void blankRegistrationYieldsNoRegistration() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer(""));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
    }
    // ===== 国税庁に登録の無い番号は刷らない（大王 2026-10-23「写清楚＋不印假号」） =====
    // 本番の株式会社ＶＡＸＡＬ（T2020001162686）: 法人番号はあるがインボイスは未登録。
    // 「未登録のまま使う」で記録した番号が宛名に刷られ、国税庁に無い番号が税の書類に載っていた。

    @Test
    @DisplayName("🔴 VERIFIED_NOT_FOUND（国税庁に登録なしと確認済み）→ 番号は刷らない")
    void verifiedNotFoundIsNotPrinted() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer("T2020001162686", "VERIFIED_NOT_FOUND"));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isNull();
    }

    @Test
    @DisplayName("🔴 個人事業主（区分を明示）は VERIFIED_NOT_FOUND でも客の申告どおり刷る（裁定 158〔仮番〕・大王 2026-10-30）")
    void soleProprietorNotFoundIsPrinted() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        Customer c = customer("T2810754663577", "VERIFIED_NOT_FOUND");
        c.setCustomerKind("SOLE_PROPRIETOR");
        when(customerMapper.selectById(77L)).thenReturn(c);

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isEqualTo("T2810754663577");
    }

    @Test
    @DisplayName("UNVERIFIED（Excel 時代の未確認）→ 従来どおり刷る")
    void unverifiedIsStillPrinted() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer("T2020001162686", "UNVERIFIED"));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isEqualTo("T2020001162686");
    }

    @Test
    @DisplayName("VERIFIED_REGISTERED（国税庁で登録あり）→ 刷る")
    void verifiedRegisteredIsPrinted() {
        when(slipMapper.selectById(1L)).thenReturn(slip("PURCHASE", 77L));
        when(customerMapper.selectById(77L)).thenReturn(customer("T1180301018771", "VERIFIED_REGISTERED"));

        SlipPrintDTO dto = slipService.getPrintData(1L);

        assertThat(dto.getCustomerInvoiceRegistration()).isEqualTo("T1180301018771");
    }
}
