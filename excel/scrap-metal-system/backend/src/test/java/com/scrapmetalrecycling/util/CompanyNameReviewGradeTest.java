package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.CompanyCandidateService.Attempt;
import com.scrapmetalrecycling.service.CompanyCandidateService.Candidate;
import com.scrapmetalrecycling.service.CompanyCandidateService.Result;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("CompanyNameReviewGrade: 社名点検の確からしさ（迷ったら低いほうへ）")
class CompanyNameReviewGradeTest {

    private static Candidate c(String name, boolean closed, String... reasons) {
        return new Candidate("1234567890123", "T1234567890123", name, null, "神奈川県", "横浜市", "1-2-3", null,
                closed, null, 1.0, List.of(reasons));
    }

    private static Result r(List<Candidate> cs, Attempt... attempts) {
        return new Result(cs, List.of(attempts), false);
    }

    @Test
    @DisplayName("番号で引けた → 高・出網は番号の 1 回だけ")
    void byNumber() {
        var g = CompanyNameReviewGrade.grade(r(List.of(c("株式会社クールズ", false, "BY_NUMBER")),
                new Attempt("NUMBER", "T1234567890123", 1)));
        assertThat(g.grade()).isEqualTo("HIGH");
        assertThat(g.ntaCalls()).isEqualTo(1);
        assertThat(g.hitStep()).isEqualTo("NUMBER");
    }

    @Test
    @DisplayName("会社の種類を外して一致・同名なし → 高。理由に CORE が付く。出網 = 2 段 + 登録状況 1")
    void coreExactIsHigh() {
        var g = CompanyNameReviewGrade.grade(r(List.of(c("株式会社クールズ", false, "NAME_EXACT")),
                new Attempt("AS_IS", "ｸｰﾙｽﾞ㈱", 0), new Attempt("CORE", "ｸｰﾙｽﾞ", 1)));
        assertThat(g.grade()).isEqualTo("HIGH");
        assertThat(g.reasons()).isEqualTo("CORE,NAME_EXACT");
        assertThat(g.attempts()).isEqualTo("AS_IS:0,CORE:1");
        assertThat(g.ntaCalls()).isEqualTo(3);
    }

    @Test
    @DisplayName("AI の読み・簡体字直しでの一致は「中」止まり")
    void indirectExactIsMedium() {
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("株式会社クールズ", false, "AI_READING", "NAME_EXACT")),
                new Attempt("AS_IS", "Cools株式会社", 0), new Attempt("AI", "クールズ", 1))).grade()).isEqualTo("MEDIUM");
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("宮田商事株式会社", false, "NAME_EXACT")),
                new Attempt("SIMPLIFIED", "宮田商事", 1))).grade()).isEqualTo("MEDIUM");
    }

    @Test
    @DisplayName("同名が複数: 地域で 1 社に絞れれば中、絞れなければ要確認")
    void sameNameElsewhere() {
        var twoInRegion = List.of(c("株式会社クールズ", false, "NAME_EXACT", "REGION"), c("株式会社クールズ", false, "NAME_EXACT"));
        assertThat(CompanyNameReviewGrade.grade(r(twoInRegion, new Attempt("AS_IS", "x", 2))).grade()).isEqualTo("MEDIUM");
        var noRegion = List.of(c("株式会社クールズ", false, "NAME_EXACT"), c("株式会社クールズ", false, "NAME_EXACT"));
        assertThat(CompanyNameReviewGrade.grade(r(noRegion, new Attempt("AS_IS", "x", 2))).grade()).isEqualTo("CHECK");
    }

    @Test
    @DisplayName("閉鎖・似ているだけ・部分一致が複数 → 要確認。部分一致が 1 社だけ → 中")
    void weakMatches() {
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("株式会社クールズ", true, "NAME_EXACT", "CLOSED")),
                new Attempt("AS_IS", "x", 1))).grade()).isEqualTo("CHECK");
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("クールズ商会", false, "NAME_CLOSE")),
                new Attempt("AS_IS", "x", 1))).grade()).isEqualTo("CHECK");
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("クールズプロダクツ", false, "NAME_PARTIAL")),
                new Attempt("AS_IS", "x", 1))).grade()).isEqualTo("MEDIUM");
        assertThat(CompanyNameReviewGrade.grade(r(List.of(c("クールズプロダクツ", false, "NAME_PARTIAL"),
                c("クールズ運輸", false, "NAME_PARTIAL")), new Attempt("AS_IS", "x", 2))).grade()).isEqualTo("CHECK");
    }

    @Test
    @DisplayName("候補なし → 見つからない。国税庁側で中断して候補なし → 記録しない（混雑を「無い」にしない）")
    void notFoundVsInterrupted() {
        Result none = r(List.of(), new Attempt("AS_IS", "x", 0), new Attempt("CORE", "y", 0));
        assertThat(CompanyNameReviewGrade.interrupted(none)).isFalse();
        assertThat(CompanyNameReviewGrade.grade(none).grade()).isEqualTo("NOT_FOUND");
        assertThat(CompanyNameReviewGrade.grade(none).ntaCalls()).isEqualTo(2);
        Result cut = r(List.of(), new Attempt("AS_IS", "x", 0), new Attempt("CORE", "y", -1));
        assertThat(CompanyNameReviewGrade.interrupted(cut)).isTrue();
    }
}
