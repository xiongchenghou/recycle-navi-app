package com.scrapmetalrecycling.util;

/**
 * 「車号＋証件の姓」で客を機械認定するときの、<b>姓の比較（語の境界つき）</b>（大王 2026-10-08 Q-20261008-01・A 審）。
 *
 * <p>{@link CounterDocumentMatch#legacyNameCompatible} は identityKey（空白を全部取る）の<b>文字の前方一致</b>なので、
 * 主档「林」は証件「林田 太郎」にも、主档「田村」は「田村原 弘己」にも当たる。人の確認が間に入る道（PC の手選び）には
 * それで足りるが、<b>機械が 100% 認定する道には使わない</b>: 別の姓の人を「林」名下へ挂け、認定後の補完で主档名を書き換えてしまう。</p>
 *
 * <p>ここでは証件の<b>原文を空白（半角・全角）で切った最初の語</b>を姓とし、主档名＝その姓、または主档名＝証件の全名のときだけ
 * 兼容とする。証件の名に空白が無く姓が切れないときは<b>全名が等しい場合だけ</b>（姓だけで当てない）。</p>
 */
public final class CounterSurname {
    private CounterSurname() {}

    /** 原文を空白で切った最初の語。空白が無い（姓が切れない）・空なら null */
    static String firstWord(String scanned) {
        if (scanned == null) return null;
        String[] words = scanned.strip().split("[\\s\\u3000]+");
        return words.length >= 2 && !words[0].isEmpty() ? words[0] : null;
    }

    /**
     * 機械認定に使ってよい兼容か: 主档名＝証件の姓（最初の語）、または主档名＝証件の全名（識別キー同士で比べる）。
     * <p>🔴 旧字体・異体字（渡辺/渡邉・高/髙）は<b>同じ姓</b>として比べる（大王 2026-10-11「异体字＝同一人」——
     * 以前の「わざと同じにしない」は撤回。生産で「渡辺」の老客が「渡邉 謙成」の証件で認められず重複の新客になった）。
     * 比べるキーは {@link CounterDocumentMatch#foldedIdentityKey}（対照表は nameKey と同じ 1 つ）。</p>
     */
    public static boolean boundaryCompatible(String stored, String scanned) {
        String master = CounterDocumentMatch.foldedIdentityKey(stored);
        String full = CounterDocumentMatch.foldedIdentityKey(scanned);
        if (master.isEmpty() || full.isEmpty()) return false;
        if (master.equals(full)) return true;
        String surname = firstWord(scanned);
        return surname != null && master.equals(CounterDocumentMatch.foldedIdentityKey(surname));
    }

    /**
     * 主档名が証件の全名の<b>語の境界で成り立つ真の前方</b>（＝姓だけが主档に在り、証件で全名へ広げられる）か。
     * 補完で姓→全名へ広げてよいのはこのときだけ（「林」→「林田 太郎」は成り立たない）。
     */
    public static boolean expandsAtWordBoundary(String stored, String scanned) {
        String master = CounterDocumentMatch.foldedIdentityKey(stored);
        String full = CounterDocumentMatch.foldedIdentityKey(scanned);
        if (master.isEmpty() || full.isEmpty() || master.equals(full)) return false;
        String surname = firstWord(scanned);
        return surname != null && master.equals(CounterDocumentMatch.foldedIdentityKey(surname));
    }
}
