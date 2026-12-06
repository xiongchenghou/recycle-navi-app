package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 契約 JSON を読むときの<b>厳格な取り出し</b>を 1 箇所に閉じる（Codex 復審 P1-11 / P1-12）。
 *
 * <h2>なぜ共通化するのか</h2>
 * <p>同じ緩さが receipt / shadow-receipt / active-state / error の 4 つの検証に
 * 散らばっていた。とくに {@code asLong()} は<b>long に収まらない整数を黙って切り詰める</b> ——
 * {@code 2^64 + n} が {@code n} になるので、攻撃者でなくても実装差で
 * 「正しい revision に見える偽値」が通る。1 箇所で塞がないと、次に足す検証でまた漏れる。</p>
 *
 * <p>もう一つは {@code asInt()} / {@code asBoolean(false)} が<b>型を勝手に寄せる</b>こと。
 * 文字列 {@code "2"} が 2 に、{@code "true"} が true に化ける。契約の schema は
 * {@code additionalProperties: false} と型指定を持っているので、こちらもそれに合わせる。</p>
 */
public final class CatalogJsonRules {

    private CatalogJsonRules() {
    }

    /** JS の {@code Number.MAX_SAFE_INTEGER}。官网は JS なので、これを超えると向こうで静かに丸まる。 */
    public static final long MAX_SAFE_INTEGER = 9007199254740991L;

    private static final BigInteger MAX_SAFE = BigInteger.valueOf(MAX_SAFE_INTEGER);

    public static final Pattern UUID_RE = Pattern.compile(
            "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    public static final Pattern CHECKSUM_RE = Pattern.compile("^sha256:[a-f0-9]{64}$");

    // ───────────────────────── 鍵集合（additionalProperties: false） ─────────────────────────

    /**
     * schema の {@code additionalProperties: false} を実装する。
     * 余分な鍵を黙って捨てると、相手の実装差や差し込みに気づけない。
     */
    public static void exactKeys(List<String> problems, JsonNode node, String at,
                                 Collection<String> allowed) {
        if (node == null || !node.isObject()) {
            problems.add(at + " がオブジェクトでない");
            return;
        }
        Set<String> ok = Set.copyOf(allowed);
        List<String> extra = new ArrayList<>();
        for (Iterator<String> it = node.fieldNames(); it.hasNext(); ) {
            String name = it.next();
            if (!ok.contains(name)) extra.add(name);
        }
        if (!extra.isEmpty()) {
            problems.add(at + " に契約外の項目がある: " + String.join(", ", extra));
        }
    }

    // ───────────────────────── 安全な整数 ─────────────────────────

    /**
     * 整数を<b>切り詰めずに</b>読む。{@code canConvertToLong()} で long 範囲を確かめ、
     * さらに BigInteger で上下限を厳密に比べてから変換する。
     *
     * @return 妥当なら値、そうでなければ null（problems に理由が入る）
     */
    public static Long safeInteger(List<String> problems, JsonNode parent, String field,
                                   long min, long max) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isIntegralNumber()) {
            problems.add(field + " が整数でない（実際: " + describe(v) + "）");
            return null;
        }
        // ここが本体: asLong() を呼ぶ前に long に収まるかを見る
        if (!v.canConvertToLong()) {
            problems.add(field + " が long に収まらない整数（切り詰めを拒否する。実際: "
                    + v.bigIntegerValue() + "）");
            return null;
        }
        BigInteger big = v.bigIntegerValue();
        if (big.compareTo(BigInteger.valueOf(min)) < 0 || big.compareTo(BigInteger.valueOf(max)) > 0) {
            problems.add(field + " が " + min + ".." + max + " の外（実際: " + big + "）");
            return null;
        }
        return big.longValueExact();
    }

    /** 1..MAX_SAFE_INTEGER。 */
    public static Long safePositive(List<String> problems, JsonNode parent, String field) {
        return safeInteger(problems, parent, field, 1L, MAX_SAFE_INTEGER);
    }

    /** 0..MAX_SAFE_INTEGER。 */
    public static Long safeNonNegative(List<String> problems, JsonNode parent, String field) {
        return safeInteger(problems, parent, field, 0L, MAX_SAFE_INTEGER);
    }

    /** MAX_SAFE_INTEGER を超えるか判定する（生成側の門番用）。 */
    public static boolean exceedsSafeInteger(BigInteger value) {
        return value.abs().compareTo(MAX_SAFE) > 0;
    }

    // ───────────────────────── 型を寄せない取り出し ─────────────────────────

    /** 真偽値。文字列 {@code "true"} などは<b>受けない</b>。 */
    public static Boolean strictBoolean(List<String> problems, JsonNode parent, String field) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isBoolean()) {
            problems.add(field + " が真偽値でない（実際: " + describe(v) + "）");
            return null;
        }
        return v.booleanValue();
    }

    /** 文字列。数値や真偽値は受けない。 */
    public static String strictText(List<String> problems, JsonNode parent, String field) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isTextual()) {
            problems.add(field + " が文字列でない（実際: " + describe(v) + "）");
            return null;
        }
        return v.textValue();
    }

    public static void constInt(List<String> problems, JsonNode parent, String field, int expected) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isIntegralNumber() || !v.canConvertToInt() || v.intValue() != expected) {
            problems.add(field + " が " + expected + " でない（実際: " + describe(v) + "）");
        }
    }

    public static void constText(List<String> problems, JsonNode parent, String field, String expected) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isTextual() || !expected.equals(v.textValue())) {
            problems.add(field + " が " + expected + " でない（実際: " + describe(v) + "）");
        }
    }

    public static void constBoolean(List<String> problems, JsonNode parent, String field, boolean expected) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v == null || !v.isBoolean() || v.booleanValue() != expected) {
            problems.add(field + " が " + expected + " でない（実際: " + describe(v) + "）");
        }
    }

    public static String uuid(List<String> problems, JsonNode parent, String field) {
        String s = strictText(problems, parent, field);
        if (s != null && !UUID_RE.matcher(s).matches()) {
            problems.add(field + " が UUID でない（実際: " + s + "）");
            return null;
        }
        return s;
    }

    public static String checksum(List<String> problems, JsonNode parent, String field) {
        String s = strictText(problems, parent, field);
        if (s != null && !CHECKSUM_RE.matcher(s).matches()) {
            problems.add(field + " が sha256:<64桁小文字hex> でない（実際: " + s + "）");
            return null;
        }
        return s;
    }

    /** null であることを要求する（対の規則の「片方だけ」を弾く側）。 */
    public static void mustBeNull(List<String> problems, JsonNode parent, String field, String why) {
        JsonNode v = parent == null ? null : parent.get(field);
        if (v != null && !v.isNull()) {
            problems.add(field + " は null でなければならない（" + why + "。実際: " + describe(v) + "）");
        }
    }

    public static boolean isPresentAndNotNull(JsonNode parent, String field) {
        JsonNode v = parent == null ? null : parent.get(field);
        return v != null && !v.isNull();
    }

    private static String describe(JsonNode v) {
        if (v == null) return "無し";
        if (v.isNull()) return "null";
        String s = v.toString();
        return s.length() > 80 ? s.substring(0, 80) + "…" : s;
    }
}
