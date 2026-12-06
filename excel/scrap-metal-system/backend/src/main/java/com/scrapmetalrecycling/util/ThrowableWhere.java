package com.scrapmetalrecycling.util;

import java.util.IdentityHashMap;
import java.util.Map;

/**
 * 例外を「どの型が・どこで」だけの 1 行にする（本文は載せない）。
 *
 * <p>🔴 <b>例外の本文をログへ書かない</b>ための道具。SQL の例外は {@code Detail: Key (name)=(…)} のように
 * 客の資料を本文へ載せることがあり、受付・台帳まわりは特に危ない。かといってクラス名だけでは
 * どこで落ちたか分からず、後から直せない（2026-11-13 監査 08-swallow P1）。
 * そこで cause の鎖をたどり、型の名前と<b>この製品のコードで最初に現れる位置</b>（ファイル:行）だけを並べる。</p>
 *
 * <p>例: {@code IllegalStateException@CounterController.java:540 <- PSQLException@SlipLegalLedgerService.java:702}</p>
 */
public final class ThrowableWhere {

    private static final String OWN_PACKAGE = "com.scrapmetalrecycling.";
    /** cause の鎖をたどる上限（循環・極端に深い鎖でログを膨らませない） */
    static final int MAX_DEPTH = 6;

    private ThrowableWhere() {}

    public static String of(Throwable t) {
        if (t == null) return "null";
        StringBuilder out = new StringBuilder();
        Map<Throwable, Boolean> seen = new IdentityHashMap<>();
        Throwable cur = t;
        for (int depth = 0; cur != null && depth < MAX_DEPTH && seen.put(cur, Boolean.TRUE) == null; depth++) {
            if (depth > 0) out.append(" <- ");
            out.append(cur.getClass().getSimpleName()).append('@').append(where(cur.getStackTrace()));
            cur = cur.getCause();
        }
        return out.toString();
    }

    private static String where(StackTraceElement[] frames) {
        if (frames == null || frames.length == 0) return "?";
        StackTraceElement pick = frames[0];
        for (StackTraceElement f : frames) {
            if (f.getClassName().startsWith(OWN_PACKAGE)) { pick = f; break; }
        }
        String file = pick.getFileName() != null ? pick.getFileName() : pick.getClassName();
        return file + ":" + pick.getLineNumber();
    }
}
