package com.scrapmetalrecycling.util;

import java.text.Normalizer;

/**
 * 売鉄記録 G「買主の引き方」（裁定 282〔仮番〕）で、Excel の売鉄台帳とシステムの伝票を同じ買主・同じ品名として寄せる鍵の 1 か所。
 *
 * <ul>
 *   <li>買主: 開単の同名確認と同じ式（{@link SameNameKey#of}）—— 全半角を揃え（NFKC）、空白と法人格（株式会社・(株)・有限会社…）を落とす。
 *       Excel の会社名は「(株)○○」「株式会社○○」「○○ 株式会社」が混ざっているので、これで 1 社になる。</li>
 *   <li>品名: 全半角を揃え（NFKC）、空白を落とすだけ。「鉄くず」と「鉄 くず」・「Ｈ２」と「H2」は同じ。
 *       別の字（新断／新断ち など）は寄せない —— 似ているかどうかを推測しない。</li>
 * </ul>
 */
public final class SaleTendencyKeys {

    private SaleTendencyKeys() {}

    public static String buyer(String name) {
        return SameNameKey.of(name);
    }

    public static String product(String name) {
        if (name == null) return "";
        return Normalizer.normalize(name, Normalizer.Form.NFKC).replaceAll("\\s", "");
    }
}
