package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.LedgerLawJudgment;
import com.scrapmetalrecycling.util.CopperGate;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class CounterQuickVisitServiceTest {
    private final JdbcTemplate jdbc=mock(JdbcTemplate.class);
    private final CounterQuickVisitService service=new CounterQuickVisitService(jdbc);
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    private static final UUID VERIFICATION=UUID.randomUUID();
    private void company() { when(jdbc.queryForList(contains("FROM customers"),eq(7L)))
            .thenReturn(List.of(Map.of("id",7L,"name","テスト株式会社","customer_kind","CORPORATE","invoice_registration",""))); }
    private void product(String name,String category) { when(jdbc.queryForList(contains("FROM products"),eq(8L)))
            .thenReturn(List.of(Map.of("name",name,"category",category,"tax_material_classification","UNCLASSIFIED"))); }
    private CounterQuickVisitService.Assessment assessment(String name,String category,long amount) {
        product(name,category); return service.assess(List.of(new CounterQuickVisitService.AssessmentLine(8L,amount)));
    }
    private CounterQuickVisitService.Fact fact(String name,boolean today,String method,boolean complete) {
        return new CounterQuickVisitService.Fact(name,"テスト住所",method,"CONFIRMED",LocalDateTime.now(JST),"確認者",LocalDate.now(JST).plusYears(1),today,
                new CounterQuickVisitService.Evidence("PAPER_RECORD_REF",null,null,"試験棚A","試験記録1",complete));
    }
    private void verification(boolean presented,String method) throws Exception {
        var json=new ObjectMapper().findAndRegisterModules().disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).createObjectNode();
        json.set("company",new ObjectMapper().findAndRegisterModules().disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).valueToTree(fact("テスト株式会社",presented,method,true)));
        json.set("recipient",new ObjectMapper().findAndRegisterModules().disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).valueToTree(fact("テスト受領者",presented,method,true)));
        when(jdbc.queryForList(contains("facts_json::text AS facts"),eq(VERIFICATION),eq(7L),eq("tab"),eq("1234")))
                .thenReturn(List.of(Map.of("facts",json.toString(),"recorded_at",LocalDateTime.now(JST))));
    }
    @Test void missingOrUnknownItemsArePendingNotExempt() {
        assertThat(service.assess(null).known()).isFalse(); assertThat(service.assess(List.of()).known()).isFalse();
        assertThat(service.assess(List.of(new CounterQuickVisitService.AssessmentLine(99L,10L))).known()).isFalse();
    }
    @Test void existingApplicabilityBoundariesAreShared() {
        assertThat(assessment("鉄","鉄類",9999).required()).isFalse();
        assertThat(assessment("鉄","鉄類",10000).antique()).isTrue();
        assertThat(assessment("電線","線類",1).theft()).isTrue();
        assertThat(assessment("室外機","雑品類",1).antique()).isTrue();
        assertThat(assessment("銅","銅類",1).theft()).isTrue();
        assertThat(LedgerLawJudgment.applicability(false,0,"",List.of(CopperGate.Line.of("銅類"))).known()).isFalse();
    }
    @Test void nonApplicableDoesNotRequirePersonalFacts() {
        company(); service.requireEligible(7L,"tab","1234",null,assessment("鉄","鉄類",9999));
        verify(jdbc,never()).update(anyString(),any(Object[].class));
    }
    @Test void applicableRequiresVisitProofNotSignatureOrPaymentIntent() {
        company(); assertThatThrownBy(()->service.requireEligible(7L,"tab","1234",null,assessment("鉄","鉄類",10000)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("PC");
    }
    @Test void priorPaperProofCannotBecomeTodaysCopperPresentation() throws Exception {
        company();verification(false,"PAPER_RECORD");
        assertThatThrownBy(()->service.requireEligible(7L,"tab","1234",VERIFICATION,assessment("銅","銅類",1000)))
                .hasMessageContaining("本日の有効な証明書提示");
    }
    @Test void actualPresentationMayUseStructuredPaperCopy() throws Exception {
        company();verification(true,"DOCUMENT_PRESENTED");
        service.requireEligible(7L,"tab","1234",VERIFICATION,assessment("銅","銅類",1000));
    }
    @Test void paperProofSupportsExistingAntiquePathWithoutPretendingScanned() throws Exception {
        company();verification(false,"PAPER_RECORD");
        service.requireEligible(7L,"tab","1234",VERIFICATION,assessment("鉄","鉄類",10000));
    }
    @Test void recordIsIndependentAndUsesAuthenticatedRecorder() {
        company(); var actor=new CurrentActor(2L,null,"記録者",null,Set.of());
        service.record(new CounterQuickVisitService.VerificationRequest(7L,"tab","1234",fact("テスト株式会社",false,"PAPER_RECORD",true),fact("テスト受領者",false,"PAPER_RECORD",true)),actor);
        verify(jdbc).update(contains("INSERT INTO counter_visit_verifications"),any(UUID.class),eq(7L),eq("tab"),eq("1234"),anyString(),any(LocalDateTime.class),eq(2L),eq("記録者"));
        verify(jdbc,never()).update(contains("customers"),any(Object[].class));
        verify(jdbc,never()).update(contains("customer_contacts"),any(Object[].class));
    }
    @Test void mereCheckboxAndIncompleteCopyRejected() {
        company(); var actor=new CurrentActor(2L,null,"記録者",null,Set.of());
        assertThatThrownBy(()->service.record(new CounterQuickVisitService.VerificationRequest(7L,"tab","1234",fact("テスト株式会社",false,"PAPER_RECORD",false),fact("人",false,"PAPER_RECORD",true)),actor))
                .hasMessageContaining("未完了");
        verify(jdbc,never()).update(anyString(),any(Object[].class));
    }
    @Test void quickCannotWriteIndividualDeclarations() {
        UUID session=UUID.randomUUID(),device=UUID.randomUUID();
        when(jdbc.queryForList(contains("reception_mode"),eq(String.class),eq(session),eq(device))).thenReturn(List.of("CORPORATE_QUICK"));
        assertThatThrownBy(()->service.refusePersonal(session,device)).hasMessageContaining("個人情報");
    }
    @Test void quickDisplayDropsAllOldPersonAndCompanyPii() {
        var out=CounterQuickVisitService.sanitizeDisplay("{\"name\":\"OLD\",\"address\":\"OLD\",\"contact\":{\"id\":9},\"company\":{\"phone\":\"OLD\"},\"idDocument\":{},\"plateNo\":\"1234\",\"items\":[{\"productName\":\"鉄\"}]}","テスト株式会社");
        assertThat(out.path("company").size()).isEqualTo(1); assertThat(out.has("contact")).isFalse();
        assertThat(out.has("name")).isFalse();assertThat(out.has("idDocument")).isFalse();
        assertThat(out.path("plateNo").asText()).isEqualTo("1234"); assertThat(out.path("items").size()).isEqualTo(1);
    }
    @Test void pcProofDoesNotDependOnSignatureFallback() {
        assertThat(LedgerLawJudgment.antiqueLaw(10000,"鉄","PC_VISIT_VERIFIED","NONE",false,true,null,null,false).label())
                .isEqualTo(LedgerLawJudgment.CONFIRMED);
        assertThat(LedgerLawJudgment.theftLaw(true,"PRIOR_COPY_NO_PRESENTATION_TODAY","VALID",false).label())
                .isEqualTo(LedgerLawJudgment.ACTION_NEEDED);
    }
}
