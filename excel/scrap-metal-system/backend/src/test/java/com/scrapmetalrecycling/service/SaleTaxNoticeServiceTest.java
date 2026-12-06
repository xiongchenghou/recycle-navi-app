package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SaleTaxNoticeService.Report;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 「税理士資料を作った後の月」の注意の、DB を要らない部分。印の付き方・「分かった」の書き方は
 * {@code SaleTaxNoticeIntegrationTest}（実 DB）が持つ。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("売鉄記録・税理士資料を作った後の注意")
class SaleTaxNoticeServiceTest {

    @Mock JdbcTemplate jdbc;
    @Mock SlipMapper slipMapper;
    @Mock SlipAuditService slipAuditService;
    @InjectMocks SaleTaxNoticeService service;

    @Test
    @DisplayName("画面の印（Java の一覧）と預検 19（SQL の一覧）は同じ動作を見る。「分かった」自身は入れない")
    void actionListsStayInStep() {
        String fromList = SaleTaxNoticeService.TAX_ACTIONS.stream().map(a -> "'" + a + "'").collect(Collectors.joining(","));
        assertThat(SaleTaxNoticeService.TAX_ACTIONS_SQL).isEqualTo(fromList);
        assertThat(SaleTaxNoticeService.TAX_ACTIONS).hasSize(10).doesNotHaveDuplicates()
                .doesNotContain(SaleTaxNoticeService.ACK_ACTION)
                // 売上記録の中身を変えない動作（印刷・確定の印・入金）を入れると、触っていない伝票まで訂正理由を求める
                .doesNotContain("PRINT", "SALE_CHECK", "SALE_UNCHECK", "SALE_PAYMENT_VOID", "LEDGER_CONFIRM");
        // slip_audit_log.action は VARCHAR(40)
        assertThat(SaleTaxNoticeService.ACK_ACTION.length()).isLessThanOrEqualTo(40);
    }

    @Test
    @DisplayName("版が効くのは、同じ月で、版を作った時刻より前の日時の伝票だけ")
    void applicableOnlyBeforeTheReportWasMade() {
        LocalDateTime made = LocalDateTime.of(2026, 11, 11, 15, 0);
        Report nov = new Report("2026-11", 2, made);
        Map<String, Report> reports = Map.of("2026-11", nov);

        assertThat(SaleTaxNoticeService.applicable(LocalDateTime.of(2026, 11, 10, 9, 0), reports)).isSameAs(nov);
        assertThat(SaleTaxNoticeService.applicable(made.minusSeconds(1), reports)).isSameAs(nov);
        // 作った瞬間・その後の伝票は、その版に入りようが無い
        assertThat(SaleTaxNoticeService.applicable(made, reports)).isNull();
        assertThat(SaleTaxNoticeService.applicable(LocalDateTime.of(2026, 11, 12, 9, 0), reports)).isNull();
        // 別の月・日時なし
        assertThat(SaleTaxNoticeService.applicable(LocalDateTime.of(2026, 10, 31, 23, 59), reports)).isNull();
        assertThat(SaleTaxNoticeService.applicable(null, reports)).isNull();
        assertThat(SaleTaxNoticeService.monthOf(LocalDateTime.of(2026, 3, 1, 0, 0))).isEqualTo("2026-03");
    }

    @Test
    @DisplayName("「分かった」: 伝票なし・多すぎは 400 相当で、何も読まず何も書かない")
    void ackRejectsEmptyAndTooMany() {
        assertThatThrownBy(() -> service.ack(null, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.ack(List.of(), "admin1")).isInstanceOf(IllegalArgumentException.class);
        List<Long> many = new ArrayList<>();
        for (long i = 1; i <= SaleTaxNoticeService.MAX_SLIPS + 1; i++) many.add(i);
        assertThatThrownBy(() -> service.ack(many, "admin1")).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("200");
        verifyNoInteractions(slipMapper, slipAuditService, jdbc);
    }

    @Test
    @DisplayName("「分かった」: 同じ id の重ね送りは 1 枚に数える（上限は重複を除いて見る）・該当の伝票が無ければ 0 で何も書かない")
    void ackDedupesAndWritesNothingWhenNoSlipQualifies() {
        List<Long> dup = new ArrayList<>();
        for (int i = 0; i < SaleTaxNoticeService.MAX_SLIPS + 50; i++) dup.add(7L);
        when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of());

        assertThat(service.ack(dup, "admin1")).isZero();

        org.mockito.Mockito.verify(slipMapper).selectBatchIds(List.of(7L));
        org.mockito.Mockito.verify(slipAuditService, org.mockito.Mockito.never()).logActionRequired(any(), any(), any(), any());
    }
}
