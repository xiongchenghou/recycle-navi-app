package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 取引履歴の一覧（{@code searchPaged}）が証件の列を充填すること、充填が落ちても一覧は出ること（規格 §3.5）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService.searchPaged: 証明書の列の充填（失敗しても一覧は出る）")
class SlipServiceIdEvidenceWiringTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;
    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;
    @Mock private SlipIdEvidenceService slipIdEvidence;

    @InjectMocks private SlipService slipService;

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""),
                com.scrapmetalrecycling.entity.Customer.class);
    }

    @SuppressWarnings("unchecked")
    private List<SlipDTO> searchOnePage() {
        // フィールド注入（@Autowired(required=false)）は @InjectMocks の構築子注入では入らないので手で入れる
        ReflectionTestUtils.setField(slipService, "slipIdEvidence", slipIdEvidence);
        Slip s = new Slip();
        s.setId(41L);
        s.setSlipNo(100041);
        s.setTransactionDate(LocalDateTime.of(2026, 10, 5, 10, 0));
        IPage<Slip> page = new Page<>(1, 50);
        page.setRecords(List.of(s));
        page.setTotal(1);
        when(slipMapper.selectPage(any(), any())).thenReturn(page);
        Map<String, Object> result = slipService.searchPaged(null, null, null, null, null, null, null, null,
                LocalDateTime.of(2026, 10, 1, 0, 0), LocalDateTime.of(2026, 10, 6, 0, 0), 1, 50, null, null);
        return (List<SlipDTO>) result.get("list");
    }

    @Test
    @DisplayName("一覧の頁を 1 回で充填に渡す")
    void pageIsEnriched() {
        doAnswer(inv -> {
            List<SlipDTO> dtos = inv.getArgument(0);
            dtos.forEach(d -> d.setIdEvidence("THIS_SLIP"));
            return null;
        }).when(slipIdEvidence).enrich(anyList());

        List<SlipDTO> list = searchOnePage();

        verify(slipIdEvidence).enrich(anyList());
        assertThat(list).extracting(SlipDTO::getIdEvidence).containsExactly("THIS_SLIP");
    }

    @Test
    @DisplayName("🔴 充填が落ちても一覧は出る。途中まで埋めた値は消して「取れなかった」（null）にする")
    void failureLeavesTheListAndClearsHalfFilledRows() {
        doAnswer(inv -> {
            List<SlipDTO> dtos = inv.getArgument(0);
            dtos.forEach(d -> d.setIdEvidence("NONE"));   // 半端に埋めてから落ちる
            throw new IllegalStateException("db down");
        }).when(slipIdEvidence).enrich(anyList());

        List<SlipDTO> list = searchOnePage();

        assertThat(list).hasSize(1);
        assertThat(list.get(0).getIdEvidence()).as("「なし」に見せない").isNull();
    }

    @Test
    @DisplayName("🔴 単票（getById）も証明書の態を載せる —— 詳細で一覧に居ない伝票へ切り替えても入口が消えない（裁定 260）")
    void getByIdIsEnriched() {
        ReflectionTestUtils.setField(slipService, "slipIdEvidence", slipIdEvidence);
        Slip s = new Slip();
        s.setId(77L);
        s.setSlipNo(100077);
        when(slipMapper.selectById(77L)).thenReturn(s);
        doAnswer(inv -> {
            List<SlipDTO> dtos = inv.getArgument(0);
            dtos.forEach(d -> d.setIdEvidence("REUSED"));
            return null;
        }).when(slipIdEvidence).enrich(anyList());

        SlipDTO dto = slipService.getById(77L);

        assertThat(dto.getIdEvidence()).isEqualTo("REUSED");
    }

    @Test
    @DisplayName("単票の充填が落ちても詳細は出る（態は null ＝「なし」と言わない）")
    void getByIdSurvivesEnrichFailure() {
        ReflectionTestUtils.setField(slipService, "slipIdEvidence", slipIdEvidence);
        Slip s = new Slip();
        s.setId(78L);
        when(slipMapper.selectById(78L)).thenReturn(s);
        doThrow(new IllegalStateException("db down")).when(slipIdEvidence).enrich(anyList());

        SlipDTO dto = slipService.getById(78L);

        assertThat(dto.getId()).isEqualTo(78L);
        assertThat(dto.getIdEvidence()).isNull();
    }

    @Test
    @DisplayName("充填の器が無い環境（DI 外）でも一覧は出る")
    void noEnricherStillLists() {
        doThrow(new AssertionError("呼ばれない")).when(slipIdEvidence).enrich(anyList());
        ReflectionTestUtils.setField(slipService, "slipIdEvidence", null);
        Slip s = new Slip();
        s.setId(41L);
        IPage<Slip> page = new Page<>(1, 50);
        page.setRecords(List.of(s));
        when(slipMapper.selectPage(any(), any())).thenReturn(page);
        Map<String, Object> result = slipService.searchPaged(null, null, null, null, null, null, null, null,
                null, null, 1, 50, null, null);
        assertThat((List<?>) result.get("list")).hasSize(1);
    }
}
