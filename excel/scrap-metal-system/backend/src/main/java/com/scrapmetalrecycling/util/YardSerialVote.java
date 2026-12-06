package com.scrapmetalrecycling.util;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 同じ車を何枚も撮ったときの一連番号の決め方（大王 2026-11-25 問答卡「先写连拍，后台试跑」・連写）。
 *
 * <p>1 枚 1 枚は隠れ・ぶれで桁が欠ける。欠けた読み（{@code ?379}）は<b>それ自体では番号にならない</b>が、
 * 読めた桁が合うなら「その番号で間違いない」の 1 票にし、合わないなら反対の 1 票にする。
 * 11-25 の実写（2 台 4 回）: 欠けの無い読み 1 枚＋合う読み 1 枚で、8 枚なら 11 回中 10 回決まり、誤り 0。</p>
 *
 * <p>3 桁以下の番号（先頭が「・」）へは欠けた読みを賛成票にしない —— 「?379」の ? は「1」かもしれず「・」かもしれない。</p>
 */
public final class YardSerialVote {

    public enum Kind {
        /** 欠けの無い読みが 1 枚も無い */
        NONE,
        /** 欠けの無い読みが 1 枚だけ・裏づけも反対も無い */
        SINGLE,
        /** 2 票以上で揃った */
        AGREED,
        /** 割れている */
        AMBIGUOUS
    }

    /** @param serial SINGLE／AGREED のときだけ */
    public record Result(Kind kind, String serial) {}

    /** これより少ない桁しか読めていない欠けた読みは票にしない。 */
    static final int MIN_KNOWN_DIGITS = 3;

    private static final int SEATS = 4;

    private YardSerialVote() {}

    /**
     * 欠けた読みを 4 席の形にする。桁が欠けていない・席の数が合わない・読めた桁が 3 つ未満なら null（票にしない）。
     * 3 つ読めて 1 つ欠けた読みだけが残るので、「・」の入る欠けた読み（{@code ・?79}）は残らない。
     */
    public static String partial(String raw) {
        if (raw == null) return null;
        StringBuilder seats = new StringBuilder();
        int known = 0;
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch >= '０' && ch <= '９') ch = (char) (ch - 0xFEE0);
            if (ch >= '0' && ch <= '9') {
                seats.append(ch);
                known++;
            } else if (ch == '?' || ch == '？') {
                seats.append('?');
            } else if (ch != '-' && ch != '－' && !Character.isWhitespace(ch)) {
                return null;
            }
        }
        if (seats.length() != SEATS || known < MIN_KNOWN_DIGITS || known == SEATS || seats.charAt(0) == '0') return null;
        return seats.toString();
    }

    private static final java.util.regex.Pattern STORED = java.util.regex.Pattern.compile("\"partial\":\"([0-9?]{4})\"");

    /** {@code yard_vehicle_events.observation_json} へ置く形。票にならなければ null。 */
    public static String toObservation(String partial) {
        return partial == null ? null : "{\"partial\":\"" + partial + "\"}";
    }

    /** {@link #toObservation} の逆。知らない形・票にならない形は null。 */
    public static String fromObservation(String json) {
        if (json == null) return null;
        java.util.regex.Matcher m = STORED.matcher(json);
        return m.find() ? partial(m.group(1)) : null;
    }

    /** 外した番号（「この車は不要」）の欠けた読みか。 */
    static boolean belongsTo(String partial, java.util.Set<String> serials) {
        return partial != null && serials != null && serials.stream().anyMatch(s -> s != null
                && s.length() <= SEATS && matches(partial, s) > 0);
    }

    /**
     * @param clean    欠けの無い一連番号（{@link YardPlateReading} が通した物）
     * @param partials {@link #partial} が通した欠けた読み
     */
    public static Result decide(List<String> clean, List<String> partials) {
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (String s : clean) if (s != null && !s.isBlank()) counts.merge(s, 1, Integer::sum);
        if (counts.isEmpty()) return new Result(Kind.NONE, null);
        List<String> parts = new ArrayList<>();
        for (String p : partials) if (p != null) parts.add(p);

        String best = null;
        int bestCount = 0;
        int bestFor = 0;
        for (Map.Entry<String, Integer> e : counts.entrySet()) {
            int agree = e.getValue() + (int) parts.stream().filter(p -> matches(p, e.getKey()) > 0
                    // 別の候補にも合う欠けた読み（1234 と 7234 に対する ?234）は、どちらの裏づけにもならない
                    && counts.keySet().stream().noneMatch(o -> !o.equals(e.getKey()) && matches(p, o) > 0)).count();
            if (agree > bestFor || (agree == bestFor && e.getValue() > bestCount)) {
                best = e.getKey();
                bestCount = e.getValue();
                bestFor = agree;
            }
        }
        String serial = best;
        int against = counts.entrySet().stream().filter(e -> !e.getKey().equals(serial)).mapToInt(Map.Entry::getValue).sum()
                + (int) parts.stream().filter(p -> matches(p, serial) < 0).count();
        boolean rival = counts.entrySet().stream().anyMatch(e -> !e.getKey().equals(serial) && e.getValue() >= 2);
        if (!rival && bestFor >= 2 && bestFor >= 2 * against) return new Result(Kind.AGREED, serial);
        if (bestFor == 1 && against == 0) return new Result(Kind.SINGLE, serial);
        return new Result(Kind.AMBIGUOUS, null);
    }

    /** 合う 1・合わない -1・どちらとも言えない 0（? の席が「・」に当たる）。 */
    static int matches(String partial, String serial) {
        String seats = "・".repeat(SEATS - serial.length()) + serial;
        boolean neutral = false;
        for (int i = 0; i < SEATS; i++) {
            char p = partial.charAt(i);
            char s = seats.charAt(i);
            if (p == '?') {
                if (s == '・') neutral = true;
            } else if (p != s) {
                return -1;
            }
        }
        return neutral ? 0 : 1;
    }
}
