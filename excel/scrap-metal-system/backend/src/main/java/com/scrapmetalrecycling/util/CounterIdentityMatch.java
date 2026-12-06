package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;

/**
 * 証件で読んだ人が、控えのどの顧客かを決める（便1・裁定 71-1）。
 *
 * <h2>なぜ純関数なのか</h2>
 *
 * <p>「この人は誰か」は法定の記録に直結する判断で、間違えると
 * <b>A の本人確認記録が B の伝票に載る</b>。画面や SQL に埋めると誰も守れないので、
 * 判断だけをここに集める。DB を引くのは呼び出し側、<b>引いた結果をどう読むかはここ</b>。</p>
 *
 * <h2>🔴 生年月日が無いときは自動で決めない</h2>
 *
 * <p>裁定 71-1 は「証件の全名<b>と</b>生年月日」で認めると言っている。
 * 氏名だけで当てにいくと同姓同名を掴む —— 本番の顧客 9,776 人のうち
 * <b>8 割は姓しか入っていない</b>（実測 2026-09-10）ので、氏名一致は驚くほど起きる。
 * だから生年月日が読めなかった回は、たとえ氏名が 1 件だけ当たっても
 * {@link Outcome#AMBIGUOUS} にして人へ回す。</p>
 *
 * <h2>過渡期（この機能のいちばん長い期間）</h2>
 *
 * <p>控えに証件の氏名・生年月日が入っている顧客は、<b>初日はゼロ</b>
 * （実測 2026-09-20: `customer_id_documents.id_name` は 0 件）。
 * つまり<b>常連でも最初の 1 回は必ず当たらない</b>。
 * そのとき「新しい客です」と言い切ってしまうと、300 回来ている人の隣に
 * 二人目が生える。だから当たらなかったときは<b>車号で引いた候補を手がかりとして返し</b>、
 * 操作員が「この人です」と結び付けられるようにする。結び付けた次からは自動で当たる。</p>
 */
public final class CounterIdentityMatch {

    private CounterIdentityMatch() {
    }

    /** 控えの側の 1 件。{@code birthDate} は控えに入っていなければ {@code null} */
    public record Candidate(long customerId, String name, LocalDate birthDate) {
    }

    public enum Outcome {
        /** 一人に決まった。そのまま結んでよい */
        ONE,
        /** 決め切れない。<b>人が選ぶ</b>（複数当たった／生年月日が無い） */
        AMBIGUOUS,
        /** 控えに居ない。{@code hints} が空でなければ過渡期の手がかり */
        NOT_FOUND
    }

    /**
     * @param customerId {@link Outcome#ONE} のときだけ入る
     * @param candidateIds 選ばせる相手（AMBIGUOUS）。順序は渡された順のまま
     * @param hints 当たらなかったときの手がかり＝車号で引いた顧客（NOT_FOUND のときだけ）
     * @param reason 画面とログに出す理由。<b>氏名や生年月日そのものは入れない</b>（PII）
     */
    public record Resolution(Outcome outcome, Long customerId,
                             List<Long> candidateIds, List<Long> hints, String reason) {
    }

    /**
     * @param declaredName 客が iPad で確かめた氏名。<b>OCR の生値ではない</b>
     *                     （OCR が読み違えていたら客が直しているので、当てにいくのは直った側）
     * @param declaredBirth 同じく生年月日。読めなかったら {@code null}
     * @param byIdentity 氏名＋生年月日で引いた結果（呼び出し側が SQL で引く）
     * @param byPlate 車号で引いた結果。過渡期の手がかりにだけ使う
     */
    public static Resolution resolve(String declaredName, LocalDate declaredBirth,
                                     List<Candidate> byIdentity, List<Candidate> byPlate) {
        List<Long> hints = ids(byPlate);

        String key = JapaneseNameNormalizer.identityKey(declaredName);
        if (key.isEmpty()) {
            // 名前が無いのに当てにいくと、控えの「姓だけ」の行に手当たり次第あたる
            return new Resolution(Outcome.NOT_FOUND, null, List.of(), hints, "氏名が読めていない");
        }
        if (declaredBirth == null) {
            // 🔴 ここを ONE に倒してはいけない（上のクラス注釈）
            return new Resolution(Outcome.AMBIGUOUS, null, ids(byIdentity), List.of(),
                    "生年月日が読めていないので自動では決めない");
        }

        List<Long> matched = ids(byIdentity);
        if (matched.isEmpty()) {
            return new Resolution(Outcome.NOT_FOUND, null, List.of(), hints,
                    hints.isEmpty() ? "控えに居ない" : "控えに居ない（車号の候補あり）");
        }
        if (matched.size() == 1) {
            return new Resolution(Outcome.ONE, matched.get(0), List.of(), List.of(), "氏名と生年月日が一致");
        }
        return new Resolution(Outcome.AMBIGUOUS, null, matched, List.of(),
                "同じ氏名と生年月日が " + matched.size() + " 件");
    }

    /** 同じ顧客が二重に来ても 1 件に畳む（控えの引き方によっては起こり得る） */
    private static List<Long> ids(List<Candidate> rows) {
        if (rows == null || rows.isEmpty()) return List.of();
        LinkedHashSet<Long> seen = new LinkedHashSet<>();
        for (Candidate c : rows) {
            if (c != null) seen.add(c.customerId());
        }
        return List.copyOf(new ArrayList<>(seen));
    }

    /**
     * 控えの氏名と、客が確かめた氏名が<b>同じ人を指しているか</b>。
     *
     * <p>記号の全半角・登録番号の残骸・空白（全角含む）を無視する。
     * 「田中　太郎」と「田中太郎」は同じ、<b>「田中」と「田中太郎」は別</b> ——
     * 控えの 8 割は姓しか無いので、ここを前方一致にすると同姓が全部当たる。</p>
     */
    public static boolean sameName(String a, String b) {
        String ka = JapaneseNameNormalizer.identityKey(a);
        String kb = JapaneseNameNormalizer.identityKey(b);
        return !ka.isEmpty() && Objects.equals(ka, kb);
    }
}
