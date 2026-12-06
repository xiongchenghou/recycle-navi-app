package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactDTO;
import com.scrapmetalrecycling.dto.CustomerContactInfoUpdateRequest;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 開単の「✎ 修正」: 権限・印刷済みの門・個人受付は訂正層を通す・来源は SLIP_CORRECTION */
class SlipCustomerCorrectionServiceTest {
    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    CustomerService customers = mock(CustomerService.class);
    CustomerIdDocumentService idDocs = mock(CustomerIdDocumentService.class);
    CounterContactCorrectionService counter = mock(CounterContactCorrectionService.class);
    CustomerContactService contacts = mock(CustomerContactService.class);
    SlipMapper slips = mock(SlipMapper.class);
    SlipCustomerCorrectionService service;
    static final CurrentActor OP = new CurrentActor(7L, "op", "操作員", "OPERATOR", Set.of());

    @BeforeEach
    void setUp() {
        service = new SlipCustomerCorrectionService(jdbc, customers, idDocs, counter, contacts, slips);
    }

    static CustomerDTO person(String name, String phone) {
        var c = new CustomerDTO();
        c.setId(1L); c.setName(name); c.setPhone(phone); c.setCustomerKind("INDIVIDUAL");
        return c;
    }

    static CustomerDTO company(String name) {
        var c = new CustomerDTO();
        c.setId(2L); c.setName(name); c.setCustomerKind("CORPORATE");
        return c;
    }

    static SlipCustomerCorrectionService.Request req(Long slipId, UUID session, String name) {
        return new SlipCustomerCorrectionService.Request(slipId, session, "|姓名 平成", null, null, name, null, null);
    }

    void sessionCustomer(UUID session, Long customerId) {
        var row = new java.util.HashMap<String, Object>();
        row.put("customer_id", customerId);
        when(jdbc.queryForList(contains("FROM counter_sessions"), eq(session))).thenReturn(List.of(row));
    }

    @ParameterizedTest
    @ValueSource(strings = {"PRINTED", "LEDGER_CONFIRMED"})
    void aPrintedSlipIsRefusedBeforeAnyWrite(String status) {
        var slip = new Slip(); slip.setStatus(status);
        when(slips.selectById(10L)).thenReturn(slip);
        assertThatThrownBy(() -> service.apply(1L, req(10L, null, "山田太郎"), OP))
                .isInstanceOf(SlipCustomerCorrectionService.SlipPrintedException.class)
                .hasMessageContaining("印刷済み");
        verifyNoInteractions(customers, counter);
    }

    @Test
    void savedSlipWithoutSessionWritesTheMasterWithTheSlipSource() {
        var slip = new Slip(); slip.setStatus("SAVED"); slip.setCustomerId(1L);
        when(slips.selectById(10L)).thenReturn(slip);
        when(customers.getById(1L)).thenReturn(person("|姓名 平成", "090"));
        when(customers.updateContactInfo(eq(1L), any(), eq("操作員"), eq(true), eq(CustomerService.SOURCE_SLIP_CORRECTION)))
                .thenReturn(person("山田太郎", "090"));
        var r = service.apply(1L, req(10L, null, "山田太郎"), OP);
        var cap = ArgumentCaptor.forClass(CustomerContactInfoUpdateRequest.class);
        verify(customers).updateContactInfo(eq(1L), cap.capture(), eq("操作員"), eq(true), eq(CustomerService.SOURCE_SLIP_CORRECTION));
        assertThat(cap.getValue().getName()).isEqualTo("山田太郎");
        assertThat(cap.getValue().getAddress()).isNull();   // 勾選していない欄は触らない
        assertThat(cap.getValue().getExpectedName()).isEqualTo("|姓名 平成");
        assertThat(r.changed()).containsExactly("name");
        assertThat(r.oldName()).isEqualTo("|姓名 平成");
        verifyNoInteractions(counter);
    }

    @Test
    void anIndividualWithALiveCounterSessionGoesThroughTheCorrectionLayer() {
        UUID s = UUID.randomUUID();
        sessionCustomer(s, 1L);
        when(customers.getById(1L)).thenReturn(person("|姓名 平成", null));
        when(counter.apply(eq(s), any(), eq(OP), eq(CustomerService.SOURCE_SLIP_CORRECTION)))
                .thenReturn(new CounterContactCorrectionService.Result(person("山田太郎", null), null));
        var r = service.apply(1L, req(null, s, "山田太郎"), OP);
        assertThat(r.changed()).containsExactly("name");
        verify(customers, never()).updateContactInfo(anyLong(), any(), any(), anyBoolean(), any());
    }

    @Test
    void aCompanyIsWrittenToTheMasterEvenDuringASession() {
        UUID s = UUID.randomUUID();
        when(customers.getById(2L)).thenReturn(company("株式会社山田"));
        when(customers.updateContactInfo(eq(2L), any(), any(), eq(true), any())).thenReturn(company("株式会社山田運送"));
        service.apply(2L, req(null, s, "株式会社山田運送"), OP);
        verifyNoInteractions(counter);
    }

    @Test
    void nothingTickedIsRefused() {
        assertThatThrownBy(() -> service.apply(1L, new SlipCustomerCorrectionService.Request(null, null, null, null, null, null, null, null), OP))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void onlyOperatorsAndAdmins() {
        var viewer = new CurrentActor(9L, "v", "閲覧", "VIEWER", Set.of());
        assertThatThrownBy(() -> service.apply(1L, req(null, null, "x"), viewer)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> service.preview(1L, null)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> service.attachDriver(new SlipCustomerCorrectionService.DriverRequest(2L, "田中"), viewer))
                .isInstanceOf(ForbiddenOperationException.class);
    }

    @Test
    void theDriverBecomesAContactOfTheCompanyAndIsNotDuplicated() {
        when(customers.getById(2L)).thenReturn(company("株式会社山田運送"));
        var existing = new CustomerContactDTO(5L, 2L, "田中 一郎", null, null, null, false, null, false, null, null, null, null);
        when(contacts.list(2L)).thenReturn(List.of(existing));
        assertThat(service.attachDriver(new SlipCustomerCorrectionService.DriverRequest(2L, "田中一郎"), OP)).isSameAs(existing);
        verify(contacts, never()).create(anyLong(), any(), any());

        when(contacts.list(2L)).thenReturn(List.of());
        service.attachDriver(new SlipCustomerCorrectionService.DriverRequest(2L, "佐藤次郎"), OP);
        var cap = ArgumentCaptor.forClass(CustomerContactUpsertRequest.class);
        verify(contacts).create(eq(2L), cap.capture(), eq(OP));
        assertThat(cap.getValue().name()).isEqualTo("佐藤次郎");
    }

    @Test
    void aDriverIsNeverAttachedToAnIndividual() {
        when(customers.getById(1L)).thenReturn(person("山田太郎", null));
        assertThatThrownBy(() -> service.attachDriver(new SlipCustomerCorrectionService.DriverRequest(1L, "田中"), OP))
                .isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(contacts);
    }

    // ── A 査読 #1177 の後追い: 伝票番号・受付・作廃で門を回り込ませない ──

    @Test
    void aSlipOfAnotherCustomerIsRefused() {
        var slip = new Slip(); slip.setStatus("SAVED"); slip.setCustomerId(99L);
        when(slips.selectById(10L)).thenReturn(slip);
        assertThatThrownBy(() -> service.apply(1L, req(10L, null, "山田太郎"), OP))
                .isInstanceOf(SlipCustomerCorrectionService.SlipCustomerMismatchException.class);
        verifyNoInteractions(customers, counter);
    }

    @Test
    void aVoidSlipIsRefused() {
        var slip = new Slip(); slip.setStatus("VOID"); slip.setCustomerId(1L);
        when(slips.selectById(10L)).thenReturn(slip);
        assertThatThrownBy(() -> service.apply(1L, req(10L, null, "山田太郎"), OP))
                .isInstanceOf(SlipCustomerCorrectionService.SlipVoidException.class)
                .hasMessageContaining("作廃");
        verifyNoInteractions(customers, counter);
    }

    @Test
    void aSlipIdThatDoesNotExistIsRefused() {
        when(slips.selectById(10L)).thenReturn(null);
        assertThatThrownBy(() -> service.apply(1L, req(10L, null, "山田太郎"), OP))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(customers, counter);
    }

    @Test
    void aSavedSlipWithoutACustomerYetIsStillCorrectable() {
        var slip = new Slip(); slip.setStatus("SAVED");
        when(slips.selectById(10L)).thenReturn(slip);
        when(customers.getById(1L)).thenReturn(person("|姓名 平成", "090"));
        when(customers.updateContactInfo(eq(1L), any(), any(), eq(true), any())).thenReturn(person("山田太郎", "090"));
        assertThat(service.apply(1L, req(10L, null, "山田太郎"), OP).changed()).containsExactly("name");
    }

    @Test
    void aCounterSessionOfAnotherCustomerIsRefused() {
        UUID s = UUID.randomUUID();
        sessionCustomer(s, 99L);
        when(customers.getById(1L)).thenReturn(person("|姓名 平成", null));
        assertThatThrownBy(() -> service.apply(1L, req(null, s, "山田太郎"), OP))
                .isInstanceOf(SlipCustomerCorrectionService.SlipCustomerMismatchException.class);
        verifyNoInteractions(counter);
        verify(customers, never()).updateContactInfo(anyLong(), any(), any(), anyBoolean(), any());
    }

    @Test
    void anUnknownCounterSessionIsRefused() {
        UUID s = UUID.randomUUID();
        when(jdbc.queryForList(contains("FROM counter_sessions"), eq(s))).thenReturn(List.of());
        when(customers.getById(1L)).thenReturn(person("|姓名 平成", null));
        assertThatThrownBy(() -> service.apply(1L, req(null, s, "山田太郎"), OP))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(counter);
    }
}
