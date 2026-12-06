package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.CompanyCandidateService.Attempt;
import com.scrapmetalrecycling.service.CompanyCandidateService.Candidate;
import com.scrapmetalrecycling.service.CompanyCandidateService.Result;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

/**
 * 社名点検の一覧（BOARD #55/#61 ④）の「確からしさ」を決める<b>唯一の出どころ</b>。
 *
 * <p>草稿 v2 の表の 4 段（高／中／要確認／見つからない）。迷ったら低いほうへ倒す ——
 * この一覧は大王が見て 1 件ずつ決めるためのもので、高と書いた行は「そのまま反映してよい」と読まれる。</p>
 * <ul>
 *   <li><b>HIGH</b>: 番号で引けた／名前（整理後）が一致して、同じくらい似た別の会社が無く、閉鎖していない</li>
 *   <li><b>MEDIUM</b>: 一致だが同名がほかにも居て地域でしか分けられない／AI の読み・簡体字直し・英語名で当たった一致／
 *       部分一致で候補が 1 社だけ</li>
 *   <li><b>CHECK</b>: 同名が複数で地域でも分けられない／閉鎖／似ているだけ</li>
 *   <li><b>NOT_FOUND</b>: 候補なし</li>
 * </ul>
 * <p>国税庁側で途中で止まって（流量の関所など）候補が無いときは {@link #interrupted} —— 記録せず、あとでやり直す。
 * 「見つからない」と書くと、ただの混雑を「その会社は無い」に化けさせる。</p>
 */
public final class CompanyNameReviewGrade {

    private CompanyNameReviewGrade() {}

    public record Graded(String grade, String hitStep, Candidate top, String reasons, String attempts,
                         int ntaCalls, int candidateCount) {}

    /** 国税庁側で中断し、しかも候補が無い（＝判断材料が無い）。記録せずやり直す */
    public static boolean interrupted(Result r) {
        return r.candidates().isEmpty() && r.attempts().stream().anyMatch(a -> a.hits() < 0);
    }

    public static Graded grade(Result r) {
        String attempts = r.attempts().stream().map(a -> a.step() + ":" + a.hits()).collect(Collectors.joining(","));
        // 出網した回数（中断した段は出ていない）＋候補があれば登録状況をまとめて 1 回
        int calls = (int) r.attempts().stream().filter(a -> a.hits() >= 0).count()
                + (r.candidates().isEmpty() || r.candidates().get(0).reasons().contains("BY_NUMBER") ? 0 : 1);
        String hitStep = r.attempts().stream().filter(a -> a.hits() > 0).map(Attempt::step).reduce((a, b) -> b).orElse(null);
        if (r.candidates().isEmpty()) {
            return new Graded("NOT_FOUND", null, null, null, attempts, calls, 0);
        }
        Candidate top = r.candidates().get(0);
        List<String> reasons = new ArrayList<>();
        if (hitStep != null && !"AS_IS".equals(hitStep)) reasons.add(hitStep);
        reasons.addAll(top.reasons());
        String grade = decide(r.candidates(), hitStep);
        return new Graded(grade, hitStep, top, String.join(",", reasons), attempts, calls, r.candidates().size());
    }

    static String decide(List<Candidate> cs, String hitStep) {
        Candidate top = cs.get(0);
        if (top.reasons().contains("BY_NUMBER")) return top.closed() ? "CHECK" : "HIGH";
        if (top.closed()) return "CHECK";
        boolean exact = top.reasons().contains("NAME_EXACT");
        boolean indirect = "AI".equals(hitStep) || "SIMPLIFIED".equals(hitStep) || "ENGLISH".equals(hitStep);
        long sameNameOthers = cs.stream().skip(1).filter(c -> c.reasons().contains("NAME_EXACT") && !c.closed()).count();
        if (exact) {
            if (sameNameOthers == 0) return indirect ? "MEDIUM" : "HIGH";
            // 同名が他にも居る: 地域で 1 社に絞れていれば「たぶん」、絞れなければ要確認
            boolean onlyTopInRegion = top.reasons().contains("REGION") && cs.stream().skip(1)
                    .filter(c -> c.reasons().contains("NAME_EXACT")).noneMatch(c -> c.reasons().contains("REGION"));
            return onlyTopInRegion ? "MEDIUM" : "CHECK";
        }
        if (top.reasons().contains("NAME_PARTIAL") && cs.size() == 1) return "MEDIUM";
        return "CHECK";
    }
}
