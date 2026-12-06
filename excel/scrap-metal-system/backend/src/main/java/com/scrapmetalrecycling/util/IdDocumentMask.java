package com.scrapmetalrecycling.util;

/**
 * 証件番号の伏せ字（V74）。{@code operator_profiles.id_document_no} と同じ規約で、
 * 前端 {@code maskIdDocument} と<b>一字一句同じ規則</b>でなければならない。
 *
 * <p>規則:</p>
 * <ul>
 *   <li>空・空白のみ → {@code null}（画面はその項目ごと出さない）</li>
 *   <li>4 桁以下 → {@code ●●●●}（全部伏せる）</li>
 *   <li>5 桁以上 → {@code ●●●●} + 末尾 4 桁</li>
 * </ul>
 *
 * <p>4 桁以下を「そのまま出す」にしないのは、<b>短い番号ほど丸見えになる</b>という
 * 逆転を作らないため。伏せ字は「照合できる最小限」であって「短ければ安全」ではない。</p>
 */
public final class IdDocumentMask {

    private static final String MASK = "●●●●";

    private IdDocumentMask() {
    }

    public static String mask(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        if (trimmed.length() <= 4) return MASK;
        return MASK + trimmed.substring(trimmed.length() - 4);
    }
}
