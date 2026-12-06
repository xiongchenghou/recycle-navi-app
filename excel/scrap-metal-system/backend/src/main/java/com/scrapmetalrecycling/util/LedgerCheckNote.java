package com.scrapmetalrecycling.util;

/**
 * 法定台帳の「確認の理由（文）」（{@code check_reason_text}）の読み方。<b>この 1 本だけが口径</b>。
 *
 * <p>🔴 裁定 92（2026-10-14・FORCED_PRINT / SAVE_FALLBACK）: 強制印刷は台帳で「未確認・要補完」、止めずに保存した伝票は
 * 「客の確認ではない」と分かること。理由の文は書いていたのに読み手が 1 つも無く、紙・CSV・Excel・本人確認書の
 * どこにも出ていなかった（11-05 取証・生産 16 張）。読み手はここを通す。</p>
 *
 * <p>⚠️ 判定の語（対象・確認済 等・裁定 83）は変えない。この印は判定の隣に添えるだけ。
 * ⚠️ SAVE_FALLBACK に「要補完」を名乗らせない —— 裁定 92 が要補完と言うのは強制印刷だけ。</p>
 */
public final class LedgerCheckNote {

    /** 強制印刷の印。理由の文の<b>先頭</b>に在る（{@code withFallbackNote} が 200 字で切られない位置へ置く） */
    public static final String NEEDS_COMPLETION = "未確認・要補完";
    /** 止めずに保存した伝票の印 */
    public static final String NOT_CUSTOMER_CONFIRMED = "客の確認ではない";
    private static final String VISUAL_MATCH = "目視照合";

    /** 「要補完」の行の条件。紙・CSV・Excel・件数・画面の一覧が全部これを通す */
    public static final String NEEDS_COMPLETION_SQL = "check_reason_text LIKE '" + NEEDS_COMPLETION + "%'";

    private LedgerCheckNote() {}

    /** 判定の隣に添える一言。添える物が無ければ null */
    public static String marker(String reasonText) {
        if (reasonText == null) return null;
        if (reasonText.startsWith(NEEDS_COMPLETION)) return NEEDS_COMPLETION;
        if (reasonText.contains(NOT_CUSTOMER_CONFIRMED)) return NOT_CUSTOMER_CONFIRMED;
        return null;
    }

    /**
     * 目視照合の便か。🔴 {@code startsWith} で見ない —— 代替保存の一言が先頭に付くと（{@code 一言／目視照合：…}）
     * 印が黙って消える。
     */
    public static boolean visualMatch(String reasonText) {
        return reasonText != null && reasonText.contains(VISUAL_MATCH);
    }
}
