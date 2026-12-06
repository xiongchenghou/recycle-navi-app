package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerPlateDetailsUpdateRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 改名・換車が唯一索引 {@code uk_customer_plate_full} の相手にぶつかるとき（大王裁定 2026-09-16 Q3）。
 *
 * <p>本番 8,927 人のうち 1,738 組が同じ 4 桁を共有しているので、換車の撞号は日常。
 * 従来は索引に弾かれてから 409 に翻訳していたが、文案が「ナンバーを空にすると…」（車号を
 * 消す経路用）で答えになっておらず、<b>誰にぶつかったか</b>も分からなかった。
 * 保存する前に同じ鍵で相手を探し、相手の id・名前・車号と「統合済みの幽霊か」を 409 に載せる。
 * 画面はそれで「この客を選ぶ／顧客統合へ／元に戻す」の出口を出せる。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("改名・換車の撞号: 書く前に相手を探し、相手つきの 409 を返す")
class CustomerIdentityConflictTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private CustomerHistoryMapper customerHistoryMapper;
    @Mock private JdbcTemplate jdbcTemplate;
    @InjectMocks private CustomerService customerService;

    private Customer existing() {
        Customer c = new Customer();
        c.setId(1L);
        c.setName("阿部から");
        c.setPlateNo("12");
        c.setPlateRegion("八王子");
        c.setPlateClass("25");
        c.setPlateKana("あ");
        c.setInvoiceRegistrationStatus("UNVERIFIED");
        return c;
    }

    private Customer other(long id, Long mergedInto) {
        Customer c = new Customer();
        c.setId(id);
        c.setName("阿部から");
        c.setPlateNo("15");
        c.setMergedIntoCustomerId(mergedInto);
        return c;
    }

    @BeforeEach
    void setUp() {
        when(customerMapper.selectById(1L)).thenReturn(existing());
        when(customerMapper.selectByIdForUpdate(1L)).thenReturn(existing());
    }

    @Test
    @DisplayName("換車の先に同名・同車号の現役客が居る → 書く前に 409、相手の id と名前を載せる")
    void plateChangeOntoLiveCustomerIsRefusedBeforeWriting() {
        when(customerMapper.findByPlateKey("八王子", "25", "あ", "15", "阿部から", 1L))
                .thenReturn(List.of(other(2L, null)));
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("15");

        CustomerService.CustomerIdentityConflictException e = catchThrowableOfType(
                () -> customerService.update(1L, dto, "makoto"),
                CustomerService.CustomerIdentityConflictException.class);

        assertThat(e).isNotNull();
        assertThat(e.getConflictId()).isEqualTo(2L);
        assertThat(e.getConflictName()).isEqualTo("阿部から");
        assertThat(e.getConflictPlateNo()).isEqualTo("15");
        assertThat(e.isConflictMerged()).isFalse();
        assertThat(e.getMessage()).contains("同じ名前・車号").contains("顧客統合")
                .doesNotContain("uk_customer_plate_full").doesNotContain("空にすると");
        verify(customerMapper, never()).updateById(any(Customer.class));
        verify(formerIdentityMapper, never()).insert(any(com.scrapmetalrecycling.entity.CustomerFormerIdentity.class));
    }

    @Test
    @DisplayName("相手が統合済みの幽霊行なら merged=true で返し、文案は統合ではなく整理を促す")
    void conflictWithGhostRowIsFlagged() {
        when(customerMapper.findByPlateKey(any(), any(), any(), eq("15"), eq("阿部から"), eq(1L)))
                .thenReturn(List.of(other(9001L, 77L)));
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("15");

        CustomerService.CustomerIdentityConflictException e = catchThrowableOfType(
                () -> customerService.update(1L, dto, "makoto"),
                CustomerService.CustomerIdentityConflictException.class);

        assertThat(e.isConflictMerged()).isTrue();
        assertThat(e.getMergedIntoCustomerId()).isEqualTo(77L);
        assertThat(e.getMessage()).contains("統合済み");
    }

    @Test
    @DisplayName("改名も同じ門を通る（索引は名前を含む）")
    void renameOntoOccupiedKeyIsRefused() {
        when(customerMapper.findByPlateKey("八王子", "25", "あ", "12", "山田", 1L))
                .thenReturn(List.of(other(3L, null)));
        CustomerDTO dto = new CustomerDTO();
        dto.setName("山田");

        assertThatThrownBy(() -> customerService.update(1L, dto, "makoto"))
                .isInstanceOf(CustomerService.CustomerIdentityConflictException.class);
        verify(customerMapper, never()).updateById(any(Customer.class));
    }

    @Test
    @DisplayName("鍵が変わらない保存（特徴だけ）は相手を探さない")
    void unchangedKeyDoesNotLookup() {
        CustomerDTO dto = new CustomerDTO();
        dto.setFeatures("赤い帽子");

        customerService.update(1L, dto, "makoto");

        verify(customerMapper, never()).findByPlateKey(any(), any(), any(), any(), any(), anyLong());
        verify(customerMapper).updateById(any(Customer.class));
    }

    @Test
    @DisplayName("車号を空にする保存は索引の対象外なので相手を探さない（従来の経路のまま）")
    void clearingPlateDoesNotLookup() {
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("");

        customerService.update(1L, dto, "makoto");

        verify(customerMapper, never()).findByPlateKey(any(), any(), any(), any(), any(), anyLong());
    }

    @Test
    @DisplayName("開単中の車牌補完（PATCH）も同じ門を通る")
    void plateDetailsPatchAlsoChecks() {
        when(customerMapper.findByPlateKey("多摩", "25", "あ", "12", "阿部から", 1L))
                .thenReturn(List.of(other(4L, null)));
        CustomerPlateDetailsUpdateRequest request = new CustomerPlateDetailsUpdateRequest();
        request.setExpectedPlateRegion("八王子");
        request.setExpectedPlateClass("25");
        request.setExpectedPlateKana("あ");
        request.setPlateRegion("多摩");

        assertThatThrownBy(() -> customerService.updatePlateDetails(1L, request, "makoto"))
                .isInstanceOf(CustomerService.CustomerIdentityConflictException.class);
        verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
    }

    @Test
    @DisplayName("409 の本文に code と conflict{id,name,plateNo,merged,mergedIntoCustomerId} を載せる")
    void handlerExposesConflictForTheScreen() {
        CustomerService.CustomerIdentityConflictException e =
                new CustomerService.CustomerIdentityConflictException("msg", other(9001L, 77L));

        ResponseEntity<Map<String, Object>> response =
                new GlobalExceptionHandler().handleCustomerIdentityConflict(e);

        assertThat(response.getStatusCode().value()).isEqualTo(409);
        assertThat(response.getBody()).containsEntry("code", "CUSTOMER_IDENTITY_CONFLICT");
        @SuppressWarnings("unchecked")
        Map<String, Object> conflict = (Map<String, Object>) response.getBody().get("conflict");
        assertThat(conflict).containsEntry("id", 9001L).containsEntry("name", "阿部から")
                .containsEntry("plateNo", "15").containsEntry("merged", true)
                .containsEntry("mergedIntoCustomerId", 77L);
    }
}
