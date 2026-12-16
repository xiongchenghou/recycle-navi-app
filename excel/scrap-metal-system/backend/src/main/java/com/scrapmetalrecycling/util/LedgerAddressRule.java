package com.scrapmetalrecycling.util;

/**
 * 法定台帳の「住所」欄に<b>どの住所を載せるか</b>の唯一の口径（大王 2026-09-27 10:4x）。
 *
 * <p>🔴 <b>証件で本人確認した便は、その証件の住所を載せる。</b>古物営業法 施行規則 15 条・
 * 金属盗対策法の本人確認記録はどちらも相手方の住所を要る。V101 以来「証件の住所は社外へ出る紙に
 * 載せない」（裁定 C-0 / G4b）としてきた結果、09-26 に証件を読んだ 80 行のうち 73 行の住所が
 * 空のまま台帳になった（0 の本番只読実測）。09-27 00:4x の「证件 100% 无条件信」と同じ向きで
 * 台帳にも開く。</p>
 *
 * <h2>順序</h2>
 * <ol>
 *   <li>法人 → 主档の住所（＝本店所在地）。無ければ申告</li>
 *   <li>この便で証件を読めた → 客が iPad で確かめた住所（初期値は証件の読み。09-27 の自動転記と
 *       同じ値）。無ければこの便で預かった証件の読み</li>
 *   <li>証件なし（第④種）→ 客が申告した住所</li>
 *   <li>上が全部空 → 主档の住所。それも空なら、この客の手元に在る証件（表）の住所</li>
 * </ol>
 *
 * <p>「未定（届出後裏面に記載）」は住所ではないので空と同じに扱い、次の順へ進む（{@link #undetermined}）。</p>
 *
 * <p>受付を通らなかった便（Excel 経由・直接入力）は 4 だけを通る。</p>
 */
public final class LedgerAddressRule {

    private LedgerAddressRule() {}

    /**
     * @param corporate        法人か（{@link CustomerCategoryResolver#isCorporate} の判定）
     * @param counterVisit     この伝票に受付（送信済み）が結び付いているか
     * @param idPresented      この便で証件を読めたか（預かりが在る／申告に証件が在る）
     * @param declaredAddress  客が iPad で答えた（確かめた）住所
     * @param intakeIdAddress  この便で預かった証件（表）の住所の読み
     * @param masterAddress    顧客主档の住所
     * @param storedIdAddress  この客の手元に在る証件（表）の住所
     */
    public static String resolve(boolean corporate, boolean counterVisit, boolean idPresented,
                                 String declaredAddress, String intakeIdAddress,
                                 String masterAddress, String storedIdAddress) {
        if (corporate) return first(masterAddress, counterVisit ? declaredAddress : null);
        if (counterVisit) {
            String fromVisit = idPresented ? first(declaredAddress, intakeIdAddress) : usable(declaredAddress);
            if (fromVisit != null) return fromVisit;
        }
        return first(masterAddress, storedIdAddress);
    }

    private static String first(String a, String b) {
        String x = usable(a);
        return x != null ? x : usable(b);
    }

    /**
     * 住所の欄に書いてあるが住所ではない物か。在留カードの表面は「未定（届出後裏面に記載）」と刷られていることがあり、
     * これを住所として扱うと、分かっていた本当の住所を上書きしてしまう。
     */
    public static boolean undetermined(String s) {
        if (s == null) return false;
        String t = java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFKC).replaceAll("\\s", "");
        return t.startsWith("未定") || t.startsWith("届出後");
    }

    /** 住所として使える値（空・「未定…」は null） */
    public static String usable(String s) {
        return s == null || s.isBlank() || undetermined(s) ? null : s.trim();
    }
}
