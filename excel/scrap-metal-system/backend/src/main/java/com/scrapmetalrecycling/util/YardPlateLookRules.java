package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * 「看车牌」（開単の手動の釦・大王 2026-11-25 問答卡「手动先开」）の判断。主＝大秤の車頭のカメラ・補助＝車尾のカメラ。
 *
 * <p>2 台を<b>そのまま混ぜない</b>。主の番号に補助の読みを足すのは、補助が同じ番号を読んだときだけ
 * （2 台が別の車を写していることがある）。主が何も読めないときだけ補助で決める。票の数え方は
 * {@link YardScaleRules#decideVoted}／{@link YardSerialVote} のまま。<b>迷ったら書かない</b>のも同じで、
 * 書くのは人が「填入」を押したときだけ。</p>
 */
public final class YardPlateLookRules {

    public enum Kind {
        /** 番号・地名・分類番号・かなが全部ある */
        FULL,
        /** 番号は読めた（詳細が欠けている） */
        PART,
        /** 2 台が違う番号で揃った。主の番号を答えにして、補助の番号も見せる */
        SPLIT,
        /** 割れていて決められない */
        UNSURE,
        /** 番号が 1 枚も読めない */
        NONE
    }

    /** 1 枚の読み。{@code serial} は欠けの無い番号・{@code partial} は {@link YardSerialVote#partial} の形。 */
    public record Read(int channel, String serial, String region, String classNo, String kana, String partial) {}

    /** @param other SPLIT のときだけ: 補助の番号 */
    public record Base(Kind kind, YardScaleRules.Voted voted, String other) {}

    /**
     * @param single      1 枚だけの読み（人が写真と見比べる）
     * @param fromHistory 欠けた詳細を過去の伝票で補った
     * @param differs     過去の伝票のどの詳細とも違う
     */
    public record Answer(Kind kind, String plateNo, String region, String classNo, String kana, String other,
                         boolean single, boolean fromHistory, boolean differs) {
        /** もう撮らなくてよい（確かに読めた）。過去と違う・補った・割れたは、残りの枚数も見る */
        public boolean enough() {
            return kind == Kind.FULL && !single && !fromHistory && !differs;
        }
    }

    private YardPlateLookRules() {}

    public static Base decide(List<Read> primary, List<Read> sub) {
        YardSerialVote.Result p = vote(primary);
        YardSerialVote.Result s = vote(sub);
        if (p.kind() == YardSerialVote.Kind.AMBIGUOUS) return new Base(Kind.UNSURE, null, null);
        List<Read> rows = new ArrayList<>(primary);
        if (p.kind() == YardSerialVote.Kind.NONE) {
            rows.addAll(sub);
        } else {
            for (Read r : sub) if (supports(r, p.serial())) rows.add(r);
        }
        boolean otherAgreed = p.serial() != null && s.kind() == YardSerialVote.Kind.AGREED && !s.serial().equals(p.serial());
        // 主が 1 枚だけで補助が別の番号で揃った: どちらが秤の上の車か言えない
        if (otherAgreed && p.kind() != YardSerialVote.Kind.AGREED) return new Base(Kind.UNSURE, null, null);

        LocalDateTime t = LocalDateTime.of(2000, 1, 1, 0, 0);
        List<YardScaleRules.Shot> shots = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Read r = rows.get(i);
            shots.add(new YardScaleRules.Shot(i, String.valueOf(r.channel()), "DONE", r.serial(), r.region(), r.classNo(),
                    r.kana(), t, false, t, r.partial()));
        }
        YardScaleRules.Voted v = YardScaleRules.decideVoted(shots, Set.of(), t, null);
        return switch (v.answer().state()) {
            case SOLID, WEAK -> otherAgreed ? new Base(Kind.SPLIT, v, s.serial())
                    : new Base(v.answer().full() ? Kind.FULL : Kind.PART, v, null);
            case AMBIGUOUS -> new Base(Kind.UNSURE, null, null);
            default -> new Base(Kind.NONE, null, null);
        };
    }

    /** {@link #decide} に過去の伝票の詳細を重ねる（{@link YardScaleRules#withHistory} と同じ決まり）。 */
    public static Answer answer(Base base, List<YardScaleRules.Detail> history) {
        YardScaleRules.Voted v = base.voted();
        if (v == null) return new Answer(base.kind(), null, null, null, null, null, false, false, false);
        YardScaleRules.ScaleNow a = YardScaleRules.withHistory(v, history);
        boolean readFull = v.answer().full();
        boolean filled = !readFull && a.full();
        boolean differs = readFull && v.answer().state() == YardScaleRules.State.SOLID && a.state() != YardScaleRules.State.SOLID;
        Kind kind = base.kind() == Kind.PART && filled ? Kind.FULL : base.kind();
        return new Answer(kind, a.plateNo(), a.full() ? a.region() : v.region(), a.full() ? a.classNo() : v.classNo(),
                a.full() ? a.kana() : v.kana(), base.other(), !v.agreed(), filled, differs);
    }

    private static boolean supports(Read r, String serial) {
        if (r.serial() != null) return r.serial().equals(serial);
        return r.partial() != null && YardSerialVote.matches(r.partial(), serial) > 0;
    }

    private static YardSerialVote.Result vote(List<Read> rows) {
        return YardSerialVote.decide(rows.stream().map(Read::serial).toList(), rows.stream().map(Read::partial).toList());
    }
}
