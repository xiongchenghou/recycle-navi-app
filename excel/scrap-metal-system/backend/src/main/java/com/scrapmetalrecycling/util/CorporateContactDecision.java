package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.util.List;

/**
 * 法人の取引に「今日は誰が来たか」を残すかどうかの判断（便5）。
 *
 * <h2>これは省力の話ではなく、合規の本題</h2>
 *
 * <p>金属盗対策法（解釈運用基準 第7の8）は、法人と取引するとき
 * <b>実際に取引の任に当たっている自然人</b>を確かめて記録することを求めている。
 * 古物営業法も 1 万円以上の取引で相手方の住所・氏名・職業・年齢を要求する。</p>
 *
 * <p>ところが実測（2026-09-20・本番）では担当者名簿 {@code customer_contacts} は
 * <b>0 行</b>。表も画面も 2026-08 から在るのに、カウンター導線から一度も書かれていない。
 * 最も来る法人は直近 1 年で <b>312 回</b>来ているのに、
 * 「誰が来たか」の記録が 312 回ぶん丸ごと無い。</p>
 *
 * <h2>2 回目から訊かなくなる（副産物）</h2>
 *
 * <p>1 回目は今までどおり訊く。操作員が「担当者として登録」を 1 回押す。
 * 2 回目からは証件を置いた瞬間に「〇〇社の△△さん」と出る。
 * 消えるのは「訊く」ではなく<b>「毎回訊く」</b>。</p>
 *
 * <h2>なぜ純関数にするか</h2>
 *
 * <p>「同じ人か」の判定を SQL や画面に散らすと、片方だけ直った形で残る
 * （この仓库が繰り返している事故）。判断はここ 1 つ。</p>
 */
public final class CorporateContactDecision {

    private CorporateContactDecision() {
    }

    /** 名簿に既に居る 1 人 */
    public record Existing(long contactId, String name, LocalDate birthDate) {
    }

    public enum Action {
        /** 法人ではない ―― 個人客の証件は本人の物なので担当者名簿は使わない */
        NOT_CORPORATE,
        /** 証件から名前が読めていない ―― 名無しの担当者を作らない */
        NO_IDENTITY,
        /** 名簿に居る ―― 新しく作らず、その人が来たことにする */
        MATCH,
        /** 名簿に居ない ―― 新しい担当者として登録してよい */
        CREATE,
        /**
         * 同姓が複数居て決められない ―― <b>黙って 1 人目を選ばない</b>。
         * 操作員に訊く（客の目の前に居るので 5 秒で済む）。
         */
        AMBIGUOUS,
    }

    public record Decision(Action action, Long contactId, List<Long> candidates, String reason) {
    }

    /**
     * @param corporate     この顧客が法人か（顧客区分または名称から呼ぶ側が決める）
     * @param identityName  証件から読めた氏名（客が直していない生の値）
     * @param identityBirth 証件から読めた生年月日
     * @param roster        その法人に既に登録されている担当者
     */
    public static Decision decide(boolean corporate, String identityName, LocalDate identityBirth,
                                  List<Existing> roster) {
        if (!corporate) {
            return new Decision(Action.NOT_CORPORATE, null, List.of(),
                    "個人客なので担当者名簿は使わない");
        }
        // 旧字体・異体字（髙/高…）は同じ人（交接・直接署名と同じ口径）。名簿の「高田」と証件の「髙田」で別の担当者を作らない
        String key = CounterDocumentMatch.nameKey(identityName);
        if (key == null || key.isBlank()) {
            return new Decision(Action.NO_IDENTITY, null, List.of(),
                    "証明書から氏名が読めていない（名無しの担当者を作らない）");
        }
        List<Existing> safe = roster == null ? List.of() : roster;

        // ① 氏名＋生年月日で一致すれば、それが同じ人
        if (identityBirth != null) {
            List<Existing> exact = safe.stream()
                    .filter(e -> identityBirth.equals(e.birthDate())
                            && key.equals(CounterDocumentMatch.nameKey(e.name())))
                    .toList();
            if (exact.size() == 1) {
                return new Decision(Action.MATCH, exact.get(0).contactId(), List.of(),
                        "氏名と生年月日が名簿の 1 人と一致");
            }
            if (exact.size() > 1) {
                return new Decision(Action.AMBIGUOUS, null,
                        exact.stream().map(Existing::contactId).toList(),
                        "氏名も生年月日も同じ人が名簿に複数居る");
            }
        }

        // ② 氏名だけの一致。生年月日が無い側が居るので「同じ人かもしれない」止まり
        List<Existing> byName = safe.stream()
                .filter(e -> key.equals(CounterDocumentMatch.nameKey(e.name())))
                .toList();
        if (byName.size() == 1) {
            Existing one = byName.get(0);
            // 生年月日が両方あって食い違うなら別人（同姓同名）
            if (identityBirth != null && one.birthDate() != null && !identityBirth.equals(one.birthDate())) {
                return new Decision(Action.CREATE, null, List.of(),
                        "同姓同名だが生年月日が違う ―― 別の人として登録する");
            }
            return new Decision(Action.MATCH, one.contactId(), List.of(),
                    "氏名が名簿の 1 人と一致（生年月日は片方が未取得）");
        }
        if (byName.size() > 1) {
            return new Decision(Action.AMBIGUOUS, null,
                    byName.stream().map(Existing::contactId).toList(),
                    "同じ氏名の担当者が名簿に複数居る");
        }

        return new Decision(Action.CREATE, null, List.of(), "名簿に居ない新しい担当者");
    }

    /** 同じ人と思われる 1 行（名簿の重複の決め打ち用） */
    public record Seen(long contactId, boolean hidden, LocalDate lastVisit) {
    }

    /**
     * 同じ会社に同じ人が複数行ある（重複・合併前）とき、受付を止めずにどれへ記録するか（2026-10-31 司機管理 V12）。
     *
     * <p>以前は例外で止めていた ——「重複が増えるほど受付で詰まる」形だった。
     * 最高指示「宁可记错，也不能挡营业」に従い決め打ちし、重複そのものは画面の「合併」で 1 人にする。</p>
     *
     * <p>順: 名簿に出している人（「不再来了」で収起していない）→ 最近来た人 → 先に登録された人。</p>
     */
    public static long prefer(List<Seen> candidates) {
        if (candidates == null || candidates.isEmpty()) throw new IllegalArgumentException("候補がありません");
        return candidates.stream().min(java.util.Comparator
                        .comparing(Seen::hidden)
                        .thenComparing(Seen::lastVisit, java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder()))
                        .thenComparingLong(Seen::contactId))
                .orElseThrow().contactId();
    }
}
