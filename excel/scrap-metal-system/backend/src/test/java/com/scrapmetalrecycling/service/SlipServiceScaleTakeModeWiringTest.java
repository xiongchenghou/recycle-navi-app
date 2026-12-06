package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.SlipItem;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.test.util.ReflectionTestUtils;

import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 伝票の詳細（{@code getById}）と取引履歴の一覧（{@code searchPaged}）が格の取り入れ方を載せること（C2b・A #1590 変異）。
 * 載せ忘れると札は黙って「秤」に戻る —— 画面のどこも赤くならないので、ここで接線を守る。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService: 格の取り入れ方の充填（詳細・一覧の接線）")
class SlipServiceScaleTakeModeWiringTest {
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

    /** scale_takes を引く SQL だけに答える。他の SQL は何も返さない（充填の接線だけを見る） */
    private final List<String> asked = new ArrayList<>();
    private final JdbcTemplate fakeJdbc = new JdbcTemplate() {
        @Override
        public void query(String sql, RowCallbackHandler rch, Object... args) {
            if (!sql.contains("scale_takes")) return;
            asked.add(sql);
            for (Object id : args) {
                ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
                String mode = Long.valueOf(9L).equals(id) ? "JUST_LEFT" : Long.valueOf(10L).equals(id) ? "UNSTABLE" : null;
                if (mode == null) continue;
                try {
                    when(rs.getLong("id")).thenReturn((Long) id);
                    when(rs.getString("take_mode")).thenReturn(mode);
                    rch.processRow(rs);
                } catch (java.sql.SQLException e) {
                    throw new IllegalStateException(e);
                }
            }
        }
    };

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), SlipItem.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""),
                com.scrapmetalrecycling.entity.Customer.class);
    }

    private static SlipItem item(long slipId, Long grossTake, Long tareTake) {
        SlipItem i = new SlipItem();
        i.setSlipId(slipId);
        i.setLineNo(1);
        i.setGrossScaleTakeId(grossTake);
        i.setTareScaleTakeId(tareTake);
        return i;
    }

    @Test
    @DisplayName("🔴 開き直し（詳細）: 直前・揺れの格は取り入れ方を持つ")
    void getByIdCarriesTheTakeMode() {
        ReflectionTestUtils.setField(slipService, "counterJdbc", fakeJdbc);
        Slip s = new Slip();
        s.setId(77L);
        s.setSlipNo(100077);
        when(slipMapper.selectById(77L)).thenReturn(s);
        when(slipItemMapper.selectList(any())).thenReturn(List.of(item(77L, 9L, 10L)));

        SlipItemDTO i = slipService.getById(77L).getItems().get(0);

        assertThat(asked).hasSize(1);
        assertThat(i.getGrossScaleTakeMode()).isEqualTo("JUST_LEFT");
        assertThat(i.getTareScaleTakeMode()).isEqualTo("UNSTABLE");
    }

    @Test
    @DisplayName("🔴 取引履歴の一覧: 頁の格を 1 本の SQL で埋める")
    void searchPagedCarriesTheTakeMode() {
        ReflectionTestUtils.setField(slipService, "counterJdbc", fakeJdbc);
        Slip s = new Slip();
        s.setId(41L);
        s.setSlipNo(100041);
        s.setTransactionDate(LocalDateTime.of(2026, 10, 5, 10, 0));
        IPage<Slip> page = new Page<>(1, 50);
        page.setRecords(List.of(s));
        page.setTotal(1);
        when(slipMapper.selectPage(any(), any())).thenReturn(page);
        when(slipItemMapper.selectList(any())).thenReturn(List.of(item(41L, 10L, null)));

        @SuppressWarnings("unchecked")
        List<SlipDTO> list = (List<SlipDTO>) slipService.searchPaged(null, null, null, null, null, null, null, null,
                LocalDateTime.of(2026, 10, 1, 0, 0), LocalDateTime.of(2026, 10, 6, 0, 0), 1, 50, null, null).get("list");

        assertThat(asked).hasSize(1);
        SlipItemDTO i = list.get(0).getItems().get(0);
        assertThat(i.getGrossScaleTakeMode()).isEqualTo("UNSTABLE");
        assertThat(i.getTareScaleTakeMode()).isNull();
    }
}
