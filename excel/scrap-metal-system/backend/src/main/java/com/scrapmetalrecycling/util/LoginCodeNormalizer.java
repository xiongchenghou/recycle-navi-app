package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.util.Locale;

/**
 * ログインIDの照合形（大王 2026-11-16「登録頁改版・全按推荐」）。
 *
 * <p>全角で打っても（ＩＭＥが日本語入力のまま）同じ人として照合する。NFKC で
 * 全角英数を半角へ、全角空白を半角へ寄せてから前後の空白を落とし、小文字にする。
 * 前端 {@code utils/loginCode.ts} の {@code normalizeLoginCode} と同じ形。
 * <b>片方だけ直すと、画面では入るのに後端で別人扱い（またはその逆）になる</b>。</p>
 *
 * <p>失敗回数の鍵もこの形で数える —— 全角と半角で別々に 5 回数えると、
 * 同じ ID を倍の回数試せてしまう。</p>
 */
public final class LoginCodeNormalizer {

    private LoginCodeNormalizer() {
    }

    public static String normalize(String raw) {
        if (raw == null) return null;
        return Normalizer.normalize(raw, Normalizer.Form.NFKC).trim().toLowerCase(Locale.ROOT);
    }
}
