package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 改名・換車の留痕（大王裁定 2026-09-16 Q4／REQ Q5・43-3・66-2）。
 *
 * <p>主档の名前・車号を直しても、それまで旧値はどこにも残らなかった（唯一の痕跡が
 * {@code customers.updated_at}）。Excel は改名・換車を知らず昨日の (名, 号) を送り続けるので、
 * 旧値が引けないと VBA 経路は幽霊顧客を作る。旧値は {@code customer_former_identities}
 * （統合と同じ表・同じ紫標「旧: ○○」・同じ反査）へ、「誰が」は {@code customer_events} へ。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("改名・換車の留痕: 旧値は旧識別子表へ、誰がは事件表へ")
class CustomerFormerIdentityOnUpdateTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private CustomerHistoryMapper customerHistoryMapper;
    @Mock private JdbcTemplate jdbcTemplate;
    @InjectMocks private CustomerService customerService;

    private static final long ID = 4711L;

    private Customer existing() {
        Customer c = new Customer();
        c.setId(ID);
        c.setName("（株）鈴木工業");
        c.setPlateNo("12");
        c.setRegion("多摩");
        c.setPlateRegion("多摩");
        c.setPlateClass("252");
        c.setPlateKana("さ");
        c.setInvoiceRegistrationStatus("UNVERIFIED");
        return c;
    }

    @BeforeEach
    void setUp() {
        when(customerMapper.selectById(ID)).thenReturn(existing());
        when(customerMapper.updateById(any(Customer.class))).thenReturn(1);
    }

    private CustomerFormerIdentity capturedFormer() {
        ArgumentCaptor<CustomerFormerIdentity> captor = ArgumentCaptor.forClass(CustomerFormerIdentity.class);
        verify(formerIdentityMapper).insert(captor.capture());
        return captor.getValue();
    }

    /** customer_events への INSERT（SQL と可変長引数）を掴む */
    private Object[] capturedEventArgs(String eventType) {
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbcTemplate).update(sql.capture(), args.capture());
        assertThat(sql.getValue()).contains("customer_events");
        assertThat(args.getValue()[1]).isEqualTo(eventType);
        return args.getValue();
    }

    @Test
    @DisplayName("改名: 旧名+旧車号の整対を旧識別子へ（source = 自分）、事件に「誰が」")
    void renameWritesFormerIdentityAndEvent() {
        CustomerDTO dto = new CustomerDTO();
        dto.setName("（株）鈴木興業");

        customerService.update(ID, dto, "makoto");

        CustomerFormerIdentity former = capturedFormer();
        assertThat(former.getCustomerId()).isEqualTo(ID);
        assertThat(former.getSourceCustomerId()).isEqualTo(ID);   // 統合行（source ≠ 本人）と見分ける印
        assertThat(former.getFormerName()).isEqualTo("（株）鈴木工業");
        assertThat(former.getFormerPlateNo()).isEqualTo("12");     // 名前だけ変わっても整対で控える
        assertThat(former.getFormerRegion()).isEqualTo("多摩");
        assertThat(former.getCreatedAt()).isNotNull();              // DB DEFAULT（UTC）に任せない

        Object[] event = capturedEventArgs("IDENTITY_CHANGE");
        assertThat(event[0]).isEqualTo(ID);
        assertThat((String) event[2]).contains("\"name\"").contains("\"formerIdentityId\"");
        assertThat(event[3]).isEqualTo("makoto");
        assertThat(event[4]).isInstanceOf(LocalDateTime.class);
    }

    @Test
    @DisplayName("事件の本文に名前・車号そのものを書かない（個人情報は旧識別子表だけが持つ）")
    void eventContentCarriesNoPii() {
        CustomerDTO dto = new CustomerDTO();
        dto.setName("（株）鈴木興業");
        dto.setPlateNo("15");

        customerService.update(ID, dto, "makoto");

        String content = (String) capturedEventArgs("IDENTITY_CHANGE")[2];
        assertThat(content).doesNotContain("鈴木").doesNotContain("12").doesNotContain("15");
        assertThat(content).contains("\"name\"").contains("\"plateNo\"");
    }

    @Test
    @DisplayName("換車: 車号だけ変わっても旧識別子は 1 行（旧名も一緒に控える）")
    void plateChangeWritesOneFormerRow() {
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("15");

        customerService.update(ID, dto, "makoto");

        CustomerFormerIdentity former = capturedFormer();
        assertThat(former.getFormerPlateNo()).isEqualTo("12");
        assertThat(former.getFormerName()).isEqualTo("（株）鈴木工業");
        String content = (String) capturedEventArgs("IDENTITY_CHANGE")[2];
        assertThat(content).contains("\"plateNo\"").doesNotContain("\"name\"");
    }

    @Test
    @DisplayName("記号の全半角だけ違う保存は改名ではない — 何も書かない")
    void symbolWidthOnlyDifferenceWritesNothing() {
        CustomerDTO dto = new CustomerDTO();
        dto.setName("(株)鈴木工業");
        dto.setPlateNo("12");

        customerService.update(ID, dto, "makoto");

        verify(formerIdentityMapper, never()).insert(any(CustomerFormerIdentity.class));
        verify(jdbcTemplate, never()).update(anyString(), any(Object[].class));
    }

    @Test
    @DisplayName("名前に残っていた登録番号を外しただけの保存も改名ではない")
    void strippingRegistrationChunkIsNotARename() {
        Customer withChunk = existing();
        withChunk.setName("（株）鈴木工業（T1234567890123）");
        when(customerMapper.selectById(ID)).thenReturn(withChunk);
        CustomerDTO dto = new CustomerDTO();
        dto.setName("（株）鈴木工業");

        customerService.update(ID, dto, "makoto");

        verify(formerIdentityMapper, never()).insert(any(CustomerFormerIdentity.class));
    }

    @Test
    @DisplayName("空だった車号に値が入るのは換車ではない（遡れる旧身分が無い）")
    void blankToValueWritesNothing() {
        Customer noPlate = existing();
        noPlate.setPlateNo("");
        when(customerMapper.selectById(ID)).thenReturn(noPlate);
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("15");

        customerService.update(ID, dto, "makoto");

        verify(formerIdentityMapper, never()).insert(any(CustomerFormerIdentity.class));
    }

    @Test
    @DisplayName("車号を消しても旧号は残す（旧号で人が引ける）")
    void valueToBlankKeepsFormerPlate() {
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("");

        customerService.update(ID, dto, "makoto");

        assertThat(capturedFormer().getFormerPlateNo()).isEqualTo("12");
    }

    @Test
    @DisplayName("10 分以内の同じ顧客への続けざまの訂正は最初の原値だけ残す（打鍵ごと保存する画面がある）")
    void repeatWithinTenMinutesKeepsEarliestOriginal() {
        when(formerIdentityMapper.findByCustomerId(ID)).thenReturn(List.of(CustomerFormerIdentity.builder()
                .id(9931L).customerId(ID).sourceCustomerId(ID)
                .formerName("鈴").formerPlateNo("12")
                .createdAt(LocalDateTime.now().minusMinutes(2))
                .build()));
        CustomerDTO dto = new CustomerDTO();
        dto.setName("鈴木");

        customerService.update(ID, dto, "makoto");

        verify(formerIdentityMapper, never()).insert(any(CustomerFormerIdentity.class));
        capturedEventArgs("IDENTITY_CHANGE");   // 「誰が直したか」は毎回残す
    }

    @Test
    @DisplayName("10 分以内でも統合由来の行（source ≠ 本人）は本人の訂正を抑えない")
    void recentMergeRowDoesNotSuppress() {
        when(formerIdentityMapper.findByCustomerId(ID)).thenReturn(List.of(CustomerFormerIdentity.builder()
                .id(9930L).customerId(ID).sourceCustomerId(9001L)
                .formerName("鈴木商店").formerPlateNo("8")
                .createdAt(LocalDateTime.now().minusMinutes(1))
                .build()));
        CustomerDTO dto = new CustomerDTO();
        dto.setName("（株）鈴木興業");

        customerService.update(ID, dto, "makoto");

        assertThat(capturedFormer().getFormerName()).isEqualTo("（株）鈴木工業");
    }

    @Test
    @DisplayName("地名・分類番号・かなの変更は換車ではない — 旧識別子は書かず、事件だけ残す（Q8）")
    void plateDetailsChangeWritesOnlyEvent() {
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateRegion("八王子");
        dto.setPlateClass("300");

        customerService.update(ID, dto, "makoto");

        verify(formerIdentityMapper, never()).insert(any(CustomerFormerIdentity.class));
        String content = (String) capturedEventArgs("PLATE_DETAILS_CHANGE")[2];
        assertThat(content).contains("\"plateRegion\"").contains("\"plateClass\"").doesNotContain("八王子");
    }

    @Test
    @DisplayName("従来の update(id, dto) も留痕する（操作者は不明のまま）")
    void legacySignatureStillRecords() {
        CustomerDTO dto = new CustomerDTO();
        dto.setPlateNo("15");

        customerService.update(ID, dto);

        assertThat(capturedFormer().getFormerPlateNo()).isEqualTo("12");
        assertThat(capturedEventArgs("IDENTITY_CHANGE")[3]).isNull();
    }

    @Nested
    @DisplayName("改名の判定キー（JapaneseNameNormalizer.identityKey）")
    class IdentityKey {
        @Test
        void ignoresSymbolWidthWhitespaceAndRegistrationChunks() {
            assertThat(JapaneseNameNormalizer.identityKey("(株)鈴木 工業（T1234567890123）"))
                    .isEqualTo(JapaneseNameNormalizer.identityKey("（株）鈴木　工業"));
            assertThat(JapaneseNameNormalizer.identityKey("  鈴木  ")).isEqualTo("鈴木");
            assertThat(JapaneseNameNormalizer.identityKey(null)).isEqualTo("");
        }

        @Test
        void stillTellsDifferentNamesApart() {
            assertThat(JapaneseNameNormalizer.identityKey("（株）鈴木工業"))
                    .isNotEqualTo(JapaneseNameNormalizer.identityKey("（株）鈴木興業"));
        }
    }
}
