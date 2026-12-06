package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 凍結した JSON の文字列と、DB／要求の値（NULL あり）を比べる。
 *
 * <p>🔴 {@code ObjectNode.put(key, (String) null)} は JSON の null を書き、{@code NullNode.asText()} は文字列 {@code "null"}
 * を返す。そのまま SQL の NULL と {@code Objects.equals} で比べると<b>永久に不一致</b>になる —— 車号の無い受付で
 * 本次の来店者が署名の段へ入ると必ず 409 COUNTER_VISITOR_CHANGED だった（2026-10-10 P0）。
 * ここでは「無い」（欠落・JSON null・空文字・SQL NULL）を同じ物として扱い、在る値は完全一致だけ。</p>
 */
public final class NullableJsonText {
    private NullableJsonText() {}

    /** JSON の欠落・null は null、文字列はその値 */
    public static String textOrNull(JsonNode node) {
        return node == null || node.isMissingNode() || node.isNull() ? null : node.asText();
    }

    /** 「無い」同士は一致、在る値は完全一致 */
    public static boolean same(JsonNode frozen, String current) {
        String a = textOrNull(frozen);
        String left = a == null || a.isEmpty() ? null : a;
        String right = current == null || current.isEmpty() ? null : current;
        return java.util.Objects.equals(left, right);
    }
}
