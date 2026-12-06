package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * wire v2 の canonical JSON と業務 checksum（{@code canonicalization.md} §2）。
 *
 * <h2>手順（そのまま実装している）</h2>
 * <ol>
 *   <li>完全な対象を深複製し、<b>トップレベルの {@code checksum} だけ</b>削除する</li>
 *   <li>トップレベル {@code items} の複製を {@code publicItemId} の ASCII 昇順に並べ替える
 *       —— <b>並べ替えは checksum の計算だけの話</b>で、wire 本体は共有 schema が決めた
 *       固定 18 項の順番のままでなければならない（乱序の載荷を通してはいけない）</li>
 *   <li>すべてのオブジェクトのキーを Unicode UTF-16 code unit 昇順に並べる
 *       （本契約のキーは全部 ASCII なのでバイト辞書順と同じ。
 *       Java の {@code String.compareTo} はまさに UTF-16 code unit 比較なのでそのまま使える）</li>
 *   <li>手順 2 の {@code items} 以外の配列は元の順序を保つ</li>
 *   <li>文字列は RFC 8259 の escaping。<b>普通の非 ASCII はそのまま出す</b>（\\uXXXX にしない）</li>
 *   <li>整数だけを許す。前置ゼロなし十進。浮動小数・NaN・Infinity・{@code -0}・
 *       {@code 9007199254740991} 超えは拒否する</li>
 *   <li>{@code true}/{@code false}/{@code null} はそのままのリテラル</li>
 *   <li>空白も改行も無い canonical UTF-8 JSON に SHA-256 をかけ、{@code sha256:} を前置する</li>
 * </ol>
 *
 * <h2>なぜ Jackson の ObjectMapper をそのまま使わないのか</h2>
 * <p>{@code ObjectMapper} は数値リテラルの<b>原文</b>を落とす。{@code -0} は {@code 0} に、
 * {@code 1.0} は {@code 1} になり得るので、「拒否すべき載荷」を黙って通してしまう。
 * ここでは {@code JsonParser} でトークンを直接見て、整数リテラルの原文を正規表現で
 * 確かめている。producer 側は型付きの値から組み立てるので本来 {@code -0} は出ないが、
 * 「出ないはず」を検査で裏づけないと、いつか出たときに気づけない。</p>
 */
public final class CatalogCanonicalJson {

    /** JSON の safe integer 上限（契約が明示している値） */
    public static final long MAX_SAFE_INTEGER = 9007199254740991L;

    /** 前置ゼロなし十進。{@code -0} は下で別途弾く */
    private static final java.util.regex.Pattern INT_LITERAL =
            java.util.regex.Pattern.compile("^-?(0|[1-9][0-9]*)$");

    private static final JsonFactory FACTORY = new JsonFactory();

    private CatalogCanonicalJson() {
    }

    /** {@code sha256:<64 桁小文字 hex>} を返す。publication と shadow candidate 共通 */
    public static String checksumOf(byte[] rawJsonUtf8) {
        Object root = parseStrict(rawJsonUtf8);
        if (!(root instanceof Map<?, ?> map)) {
            throw new IllegalArgumentException("checksum の対象はオブジェクトでなければならない");
        }
        Map<String, Object> copy = new LinkedHashMap<>(castMap(map));
        copy.remove("checksum");                 // 手順 1: トップレベルの checksum だけ落とす
        copy = sortTopLevelItems(copy);          // 手順 2
        String canonical = write(copy, true);    // 手順 3〜7
        return "sha256:" + Sha256.hex(canonical.getBytes(StandardCharsets.UTF_8));
    }

    public static String checksumOf(String rawJson) {
        return checksumOf(rawJson.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * shadow 回執の {@code differenceDigest}（{@code canonicalization.md} §2 末尾）。
     *
     * <p>publication の checksum と違い、<b>フィールドを削らず、配列も並べ替えない</b>。
     * 差異配列は「公開項目順 → field 列挙順」で既に並んでいる前提で、そのまま
     * canonical JSON にして SHA-256 する。</p>
     */
    public static String differenceDigestOf(String rawDifferencesJsonArray) {
        Object root = parseStrict(rawDifferencesJsonArray.getBytes(StandardCharsets.UTF_8));
        if (!(root instanceof List)) {
            throw new IllegalArgumentException("differenceDigest の対象は配列でなければならない");
        }
        String canonical = write(root, false);
        return "sha256:" + Sha256.hex(canonical.getBytes(StandardCharsets.UTF_8));
    }

    /** 空白・改行の無い canonical 形へ。checksum を取らずに文字列だけ欲しいとき用 */
    public static String canonicalize(byte[] rawJsonUtf8) {
        return write(parseStrict(rawJsonUtf8), false);
    }

    // ========== parse（数値リテラルの原文まで見る） ==========

    /**
     * 厳格パース。Map は挿入順を保った {@link LinkedHashMap}、配列は {@link List}、
     * 整数は {@link Long}、文字列は {@link String}、真偽は {@link Boolean}、null は Java の null。
     */
    static Object parseStrict(byte[] utf8) {
        try (JsonParser p = FACTORY.createParser(utf8)) {
            JsonToken t = p.nextToken();
            if (t == null) {
                throw new IllegalArgumentException("空の JSON");
            }
            Object value = readValue(p, t, 0);
            if (p.nextToken() != null) {
                throw new IllegalArgumentException("JSON の後ろに余分なトークンがある");
            }
            return value;
        } catch (IOException e) {
            throw new UncheckedIOException("canonical JSON のパースに失敗", e);
        }
    }

    private static Object readValue(JsonParser p, JsonToken t, int depth) throws IOException {
        if (depth > 64) {
            throw new IllegalArgumentException("JSON のネストが深すぎる");
        }
        switch (t) {
            case START_OBJECT -> {
                Map<String, Object> map = new LinkedHashMap<>();
                while (true) {
                    JsonToken n = p.nextToken();
                    if (n == JsonToken.END_OBJECT) break;
                    if (n != JsonToken.FIELD_NAME) {
                        throw new IllegalArgumentException("オブジェクトのキーが読めない");
                    }
                    String key = p.currentName();
                    if (map.containsKey(key)) {
                        throw new IllegalArgumentException("同じキーが 2 回出ている: " + key);
                    }
                    map.put(key, readValue(p, p.nextToken(), depth + 1));
                }
                return map;
            }
            case START_ARRAY -> {
                List<Object> list = new ArrayList<>();
                while (true) {
                    JsonToken n = p.nextToken();
                    if (n == JsonToken.END_ARRAY) break;
                    list.add(readValue(p, n, depth + 1));
                }
                return list;
            }
            case VALUE_STRING -> {
                return p.getText();
            }
            case VALUE_NUMBER_INT -> {
                String raw = p.getText();
                if (!INT_LITERAL.matcher(raw).matches()) {
                    throw new IllegalArgumentException("整数リテラルの形が不正（前置ゼロ等）: " + raw);
                }
                if ("-0".equals(raw)) {
                    throw new IllegalArgumentException("-0 は許されない");
                }
                // BigInteger で判定する（復審 P2-6）。
                // 以前は Long.parseLong してから Math.abs で範囲を見ていたが、
                // <b>Math.abs(Long.MIN_VALUE) は Long.MIN_VALUE のまま（負）</b>なので
                // -9223372036854775808 が「safe integer の範囲内」として素通りしていた。
                // 境界そのものを見に行けば、この種の取りこぼしは起きない。
                java.math.BigInteger big;
                try {
                    big = new java.math.BigInteger(raw);
                } catch (NumberFormatException e) {
                    throw new IllegalArgumentException("整数として読めない: " + raw);
                }
                if (com.scrapmetalrecycling.util.CatalogJsonRules.exceedsSafeInteger(big)) {
                    throw new IllegalArgumentException("safe integer の範囲外: " + raw);
                }
                return big.longValueExact();
            }
            case VALUE_NUMBER_FLOAT -> throw new IllegalArgumentException(
                    "浮動小数は許されない（価格は税込整数円）: " + p.getText());
            case VALUE_TRUE -> {
                return Boolean.TRUE;
            }
            case VALUE_FALSE -> {
                return Boolean.FALSE;
            }
            case VALUE_NULL -> {
                return null;
            }
            default -> throw new IllegalArgumentException("扱えないトークン: " + t);
        }
    }

    // ========== 手順 2: トップレベル items の並べ替え ==========

    @SuppressWarnings("unchecked")
    private static Map<String, Object> sortTopLevelItems(Map<String, Object> root) {
        Object items = root.get("items");
        if (!(items instanceof List<?> list)) {
            return root;
        }
        List<Object> sorted = new ArrayList<>((List<Object>) list);
        sorted.sort(Comparator.comparing(CatalogCanonicalJson::publicItemIdOf));
        Map<String, Object> copy = new LinkedHashMap<>(root);
        copy.put("items", sorted);
        return copy;
    }

    /** ASCII 昇順で並べるためのキー。UUID は ASCII なので {@code String.compareTo} で十分 */
    private static String publicItemIdOf(Object item) {
        if (item instanceof Map<?, ?> m) {
            Object id = m.get("publicItemId");
            if (id instanceof String s) return s;
        }
        throw new IllegalArgumentException("items の要素に publicItemId が無い");
    }

    // ========== 手順 3〜7: 直列化 ==========

    private static String write(Object value, boolean alreadySortedItems) {
        StringBuilder sb = new StringBuilder(8192);
        writeValue(sb, value);
        return sb.toString();
    }

    private static void writeValue(StringBuilder sb, Object value) {
        if (value == null) {
            sb.append("null");
        } else if (value instanceof String s) {
            writeString(sb, s);
        } else if (value instanceof Boolean b) {
            sb.append(b ? "true" : "false");
        } else if (value instanceof Long l) {
            sb.append(l.longValue());          // 前置ゼロなし十進
        } else if (value instanceof Integer i) {
            sb.append(i.intValue());
        } else if (value instanceof List<?> list) {
            sb.append('[');
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) sb.append(',');
                writeValue(sb, list.get(i));
            }
            sb.append(']');
        } else if (value instanceof Map<?, ?> map) {
            // 手順 3: キーを UTF-16 code unit 昇順に。TreeMap の自然順序 = String.compareTo
            TreeMap<String, Object> sorted = new TreeMap<>();
            for (Map.Entry<?, ?> e : map.entrySet()) {
                sorted.put((String) e.getKey(), e.getValue());
            }
            sb.append('{');
            boolean first = true;
            for (Map.Entry<String, Object> e : sorted.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                writeString(sb, e.getKey());
                sb.append(':');
                writeValue(sb, e.getValue());
            }
            sb.append('}');
        } else {
            throw new IllegalArgumentException("canonical JSON に出せない型: " + value.getClass());
        }
    }

    /**
     * RFC 8259 の escaping。<b>普通の非 ASCII はそのまま</b>出す
     * （JS の {@code JSON.stringify} と同じ挙動 —— 官网側と同じバイトにするため）。
     */
    private static void writeString(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castMap(Map<?, ?> map) {
        return (Map<String, Object>) map;
    }
}
