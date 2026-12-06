package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.RetentionCandidateReview;
import com.scrapmetalrecycling.service.RetentionService.AbsentCustomer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 候補への答えの効き方（D 稿: ちがう→90 日・あとで→翌朝）と一覧の並び（来ない倍率 × 直近の売上） */
@DisplayName("引き留め: 答えの効き方と一覧の並び")
class RetentionReviewRuleTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 21);

    private static RetentionCandidateReview review(String decision, LocalDate decidedOn, LocalDate snooze) {
        return RetentionCandidateReview.builder().decision(decision).decidedAt(decidedOn.atTime(10, 0))
                .snoozeUntil(snooze).build();
    }

    @Test
    @DisplayName("「ちがう」は答えた日から 90 日出さず、90 日目にまた出る")
    void noSuppresses90Days() {
        assertThat(RetentionService.suppressedByReview(review("NO", TODAY, null), TODAY, 90)).isTrue();
        assertThat(RetentionService.suppressedByReview(review("NO", TODAY.minusDays(89), null), TODAY, 90)).isTrue();
        assertThat(RetentionService.suppressedByReview(review("NO", TODAY.minusDays(90), null), TODAY, 90)).isFalse();
    }

    @Test
    @DisplayName("「あとで」は期日の朝にまた出る・「はい」は出さない・答えが無ければ出す")
    void laterAndYes() {
        assertThat(RetentionService.suppressedByReview(review("LATER", TODAY, TODAY.plusDays(1)), TODAY, 90)).isTrue();
        assertThat(RetentionService.suppressedByReview(review("LATER", TODAY.minusDays(1), TODAY), TODAY, 90)).isFalse();
        assertThat(RetentionService.suppressedByReview(review("YES", TODAY.minusDays(400), null), TODAY, 90)).isTrue();
        assertThat(RetentionService.suppressedByReview(null, TODAY, 90)).isFalse();
    }

    private static AbsentCustomer row(long id, boolean watched, double ratio, long total) {
        return new AbsentCustomer(id, "客" + id, null, watched, false, TODAY.minusDays(20), 7.0, 20, ratio,
                5, 5, BigDecimal.ZERO, BigDecimal.valueOf(total), List.of(), List.of(), null, null);
    }

    @Test
    @DisplayName("並び: 来ない倍率 × 直近の売上の大きい順（札の有無では分けない）")
    void absentOrder() {
        List<AbsentCustomer> rows = new ArrayList<>(List.of(
                row(1, true, 2.1, 702_300),     // 1,474,830
                row(2, false, 2.5, 1_240_500),  // 3,101,250
                row(3, true, 2.2, 318_900),     //   701,580
                row(4, false, 1.8, 415_600)));  //   748,080
        rows.sort(RetentionService.ABSENT_ORDER);
        assertThat(rows).extracting(AbsentCustomer::customerId).containsExactly(2L, 1L, 4L, 3L);
    }
}
