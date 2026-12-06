package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanyNameReview;
import com.scrapmetalrecycling.mapper.CompanyNameReviewMapper;
import com.scrapmetalrecycling.service.CompanyCandidateService.Attempt;
import com.scrapmetalrecycling.service.CompanyCandidateService.Candidate;
import com.scrapmetalrecycling.service.CompanyCandidateService.Result;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@DisplayName("CompanyNameReviewService: 法人客の社名を裏で点検（読むだけ・1 歩で最多 1 社）")
class CompanyNameReviewServiceTest {

    private CompanyNameReviewMapper mapper;
    private CompanyCandidateService candidates;
    private NtaLookupService nta;

    @BeforeEach
    void setUp() {
        mapper = mock(CompanyNameReviewMapper.class);
        candidates = mock(CompanyCandidateService.class);
        nta = mock(NtaLookupService.class);
        when(nta.isConfigured()).thenReturn(true);
        when(nta.batchRemainingToday()).thenReturn(200);
    }

    private CompanyNameReviewService service(boolean enabled) {
        return new CompanyNameReviewService(mapper, candidates, nta, mock(CompanyNameReadingClient.class), enabled);
    }

    private static Map<String, Object> row(long id, String name) {
        Map<String, Object> m = new HashMap<>();
        m.put("id", id);
        m.put("name", name);
        m.put("regionHint", "横浜");
        return m;
    }

    private static Result found() {
        return new Result(List.of(new Candidate("1234567890123", "T1234567890123", "株式会社クールズ", null, "神奈川県",
                "横浜市鶴見区", "1-2-3", null, false, true, 1.0, List.of("NAME_EXACT", "REGION"))),
                List.of(new Attempt("AS_IS", "ｸｰﾙｽﾞ㈱", 0), new Attempt("CORE", "ｸｰﾙｽﾞ", 1)), false);
    }

    @Test
    @DisplayName("止めてある（既定）なら何も読まず、国税庁へも出ない")
    void disabledDoesNothing() {
        assertThat(service(false).step()).isEqualTo(CompanyNameReviewService.StepOutcome.DISABLED);
        verifyNoInteractions(mapper, candidates);
    }

    @Test
    @DisplayName("法人格の無い名前は問い合わせず NOT_CORPORATE と控え、次の法人を BATCH 車道で 1 社だけ引いて控える")
    void skipsIndividualsThenChecksOneCorporation() {
        when(mapper.findNextToReview(0L, CompanyNameReviewService.SCAN_PAGE))
                .thenReturn(List.of(row(1, "山田太郎"), row(2, "ｸｰﾙｽﾞ㈱"), row(3, "株式会社サクラ金属")));
        when(candidates.find(any(), eq("ｸｰﾙｽﾞ㈱"), isNull(), isNull(), eq("横浜"))).thenReturn(found());

        assertThat(service(true).step()).isEqualTo(CompanyNameReviewService.StepOutcome.CHECKED);

        ArgumentCaptor<NtaLookupService.Caller> caller = ArgumentCaptor.forClass(NtaLookupService.Caller.class);
        verify(candidates, times(1)).find(caller.capture(), anyString(), any(), any(), any());
        assertThat(caller.getValue().lane()).isEqualTo(NtaLookupService.Lane.BATCH);
        ArgumentCaptor<CompanyNameReview> saved = ArgumentCaptor.forClass(CompanyNameReview.class);
        verify(mapper, times(2)).insert(saved.capture());
        assertThat(saved.getAllValues().get(0).getGrade()).isEqualTo("NOT_CORPORATE");
        assertThat(saved.getAllValues().get(0).getNtaCalls()).isZero();
        CompanyNameReview r = saved.getAllValues().get(1);
        assertThat(r.getGrade()).isEqualTo("HIGH");
        assertThat(r.getOfficialName()).isEqualTo("株式会社クールズ");
        assertThat(r.getAddress()).isEqualTo("神奈川県横浜市鶴見区1-2-3");
        assertThat(r.getInvoiceRegistered()).isTrue();
        assertThat(r.getCheckedName()).isEqualTo("ｸｰﾙｽﾞ㈱");
        assertThat(r.getNtaCalls()).isEqualTo(3);
    }

    @Test
    @DisplayName("控えは消してから入れる（updateById は null を書かないので、前回の正式名が残る坑を避ける）")
    void saveDeletesThenInserts() {
        when(mapper.findNextToReview(0L, CompanyNameReviewService.SCAN_PAGE)).thenReturn(List.of(row(2, "ｸｰﾙｽﾞ㈱")));
        when(candidates.find(any(), anyString(), any(), any(), any())).thenReturn(found());
        service(true).step();
        InOrder o = inOrder(mapper);
        o.verify(mapper).deleteById(2L);
        o.verify(mapper).insert(any(CompanyNameReview.class));
        verify(mapper, never()).updateById(any(CompanyNameReview.class));
    }

    @Test
    @DisplayName("今日の枠が残っていなければ国税庁へ出ない")
    void dayLimitStops() {
        when(nta.batchRemainingToday()).thenReturn(0);
        when(mapper.findNextToReview(0L, CompanyNameReviewService.SCAN_PAGE)).thenReturn(List.of(row(2, "ｸｰﾙｽﾞ㈱")));
        assertThat(service(true).step()).isEqualTo(CompanyNameReviewService.StepOutcome.DAY_LIMIT);
        verify(candidates, never()).find(any(), anyString(), any(), any(), any());
    }

    @Test
    @DisplayName("国税庁側で中断して候補が無ければ控えない（「見つからない」に化けさせない）・次の歩で同じ顧客からやり直す")
    void interruptedIsNotRecorded() {
        when(mapper.findNextToReview(anyLong(), anyInt())).thenReturn(List.of(row(2, "ｸｰﾙｽﾞ㈱")));
        when(candidates.find(any(), anyString(), any(), any(), any())).thenReturn(new Result(List.of(),
                List.of(new Attempt("AS_IS", "ｸｰﾙｽﾞ㈱", 0), new Attempt("CORE", "ｸｰﾙｽﾞ", -1)), false));
        CompanyNameReviewService s = service(true);
        assertThat(s.step()).isEqualTo(CompanyNameReviewService.StepOutcome.INTERRUPTED);
        s.step();
        verify(mapper, never()).insert(any(CompanyNameReview.class));
        verify(mapper, times(2)).findNextToReview(0L, CompanyNameReviewService.SCAN_PAGE);
    }

    @Test
    @DisplayName("国税庁の ID が未設定なら何も読まない")
    void notConfigured() {
        when(nta.isConfigured()).thenReturn(false);
        assertThat(service(true).step()).isEqualTo(CompanyNameReviewService.StepOutcome.NOT_CONFIGURED);
        verifyNoInteractions(mapper, candidates);
    }
}
