package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.entity.CompanyNameReview;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CompanyNameReviewMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CompanyCandidateService;
import com.scrapmetalrecycling.service.CompanyCandidateService.Attempt;
import com.scrapmetalrecycling.service.CompanyCandidateService.Candidate;
import com.scrapmetalrecycling.service.CompanyCandidateService.Result;
import com.scrapmetalrecycling.service.CompanyNameReviewService;
import com.scrapmetalrecycling.service.NtaLookupService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 社名点検の一覧（V125・BOARD #55/#61 ④）の SQL を実 DB で流す。
 *
 * <p>国税庁（{@link CompanyCandidateService}・{@link NtaLookupService}）だけを差し替え、顧客の選び方
 * （統合された顧客を外す・点検済みで名前の変わらない顧客を外す・改名したら拾い直す）、
 * 控えの書き方（消してから入れる＝前回の正式名が残らない）、一覧の絞り込みと並びを本物の PostgreSQL で確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
        "app.company-lookup.batch.enabled=true",
        // ジョブ自身は走らせない（試験が step を直接呼ぶ）
        "app.company-lookup.batch.initial-delay-ms=3600000",
})
@DisplayName("統合: 社名点検の一覧 —— 顧客の選び方・控えの書き直し・一覧（実 DB）")
class CompanyNameReviewIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @MockitoBean CompanyCandidateService candidates;
    @MockitoBean NtaLookupService nta;

    @Autowired CompanyNameReviewService service;
    @Autowired CompanyNameReviewMapper reviewMapper;
    @Autowired CustomerMapper customerMapper;

    private Customer customer(String name, String plateNo) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plateNo);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private static Result found(String name) {
        return new Result(List.of(new Candidate("1234567890123", "T1234567890123", name, null, "神奈川県",
                "横浜市鶴見区", "1-2-3", null, false, true, 1.0, List.of("NAME_EXACT"))),
                List.of(new Attempt("AS_IS", name, 1)), false);
    }

    private static Result none(String q) {
        return new Result(List.of(), List.of(new Attempt("AS_IS", q, 0), new Attempt("CORE", q, 0)), false);
    }

    private void runUntilIdle() {
        for (int i = 0; i < 200; i++) {
            if (service.step() == CompanyNameReviewService.StepOutcome.IDLE) return;
        }
        throw new AssertionError("一周しなかった");
    }

    @Test
    @DisplayName("個人は問い合わせず控える・統合された顧客は外す・改名したら点検し直し、前回の正式名は残らない")
    void reviewsLiveCorporationsAndRechecksRenamed() {
        when(nta.isConfigured()).thenReturn(true);
        when(nta.batchRemainingToday()).thenReturn(200);
        when(nta.batchDailyLimit()).thenReturn(200);
        when(candidates.find(any(), anyString(), any(), any(), any())).thenAnswer(inv -> none(inv.getArgument(1)));
        when(candidates.find(any(), eq("ｸｰﾙｽﾞ㈱"), any(), any(), any())).thenReturn(found("株式会社クールズ"));

        Customer person = customer("山田太郎", "1001");
        Customer cools = customer("ｸｰﾙｽﾞ㈱", "1002");
        Customer merged = customer("株式会社サクラ金属", "1003");
        merged.setMergedIntoCustomerId(cools.getId());
        customerMapper.updateById(merged);
        Customer miyata = customer("有限会社宮田商事", "1004");

        runUntilIdle();

        assertThat(reviewMapper.selectById(person.getId()).getGrade()).isEqualTo("NOT_CORPORATE");
        assertThat(reviewMapper.selectById(person.getId()).getNtaCalls()).isZero();
        CompanyNameReview c = reviewMapper.selectById(cools.getId());
        assertThat(c.getGrade()).isEqualTo("HIGH");
        assertThat(c.getOfficialName()).isEqualTo("株式会社クールズ");
        assertThat(c.getCheckedName()).isEqualTo("ｸｰﾙｽﾞ㈱");
        assertThat(reviewMapper.selectById(merged.getId())).as("統合された顧客は点検しない").isNull();
        assertThat(reviewMapper.selectById(miyata.getId()).getGrade()).isEqualTo("NOT_FOUND");

        // もう一周しても、名前の変わらない顧客は拾わない
        assertThat(reviewMapper.findNextToReview(0, 50)).isEmpty();

        // 改名 → 拾い直す。今度は見つからない → 前回の正式名が残っていないこと
        cools.setName("株式会社クールズ");
        customerMapper.updateById(cools);
        List<Map<String, Object>> next = reviewMapper.findNextToReview(0, 50);
        assertThat(next).extracting(m -> ((Number) m.get("id")).longValue()).containsExactly(cools.getId());
        runUntilIdle();
        CompanyNameReview again = reviewMapper.selectById(cools.getId());
        assertThat(again.getGrade()).isEqualTo("NOT_FOUND");
        assertThat(again.getCheckedName()).isEqualTo("株式会社クールズ");
        assertThat(again.getOfficialName()).as("消してから入れる —— 前回の正式名が残らない").isNull();

        // 一覧: 個人の行は出さない・いまの名前も返る
        Map<String, Object> list = service.list();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) list.get("rows");
        assertThat(rows).extracting(m -> ((Number) m.get("customerId")).longValue())
                .contains(cools.getId(), miyata.getId()).doesNotContain(person.getId(), merged.getId());
        assertThat(rows).filteredOn(m -> ((Number) m.get("customerId")).longValue() == cools.getId())
                .singleElement().satisfies(m -> assertThat(m.get("currentName")).isEqualTo("株式会社クールズ"));
        assertThat((Long) list.get("liveCustomers")).isGreaterThanOrEqualTo(3L);

        // 点検した後に統合された顧客の控えは、一覧から外れる（控え自体は統合先へ移さない）
        Customer later = customer("株式会社あとで統合", "1005");
        when(candidates.find(any(), eq("株式会社あとで統合"), any(), any(), any())).thenReturn(found("株式会社あとで統合"));
        runUntilIdle();
        assertThat(reviewMapper.selectById(later.getId())).isNotNull();
        later.setMergedIntoCustomerId(miyata.getId());
        customerMapper.updateById(later);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> afterMerge = (List<Map<String, Object>>) service.list().get("rows");
        assertThat(afterMerge).extracting(m -> ((Number) m.get("customerId")).longValue()).doesNotContain(later.getId());
        assertThat(list.get("enabled")).isEqualTo(true);
    }
}
