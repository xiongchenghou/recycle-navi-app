package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

/**
 * 取引履歴の名前検索で「同じ名前」とみなす比較用の鍵（裁定〔仮番〕・大王 2026-11-04「空格打在哪都是同一个人」）。
 *
 * <p>本番の控え名は 78% が空白入り、ふりがなは 99.9% がひらがな、法人は（株）と株式会社が混在している。
 * 打った語をそのまま LIKE すると、全部「見つかりません」になる。そこで<b>両側を同じ鍵へ畳んで</b>から比べる:</p>
 * <ul>
 *   <li>NFKC（全角英数・半角カナ・㈱ を揃える）→ 小文字</li>
 *   <li>カタカナ → ひらがな、異体字 → 新字体（{@link CounterDocumentMatch} の表と同じ・大王 2026-10-11）</li>
 *   <li>空白と「・」を捨てる</li>
 *   <li>株式会社・有限会社・(株)・(有) を捨てる</li>
 * </ul>
 *
 * <p>打った語は空白で分け、<b>どの語も含む</b>ときに当たる（語の順は問わない）。
 * だから「山田太郎」「山田 太郎」「山田太 郎」「太郎 山田」はどれも「山田 太郎」に当たる。</p>
 *
 * <p>Java と SQL は {@link #FOLD_FROM}・{@link #FOLD_TO} を共有する（片方だけ増やせない）。
 * 実 PostgreSQL での一致は {@code NameSearchKeyParityIntegrationTest} が見る。保存する値は変えない。</p>
 */
public final class NameSearchKey {

    private NameSearchKey() {}

    private static final String KATAKANA =
            "ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノ"
            + "ハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ";
    private static final String HIRAGANA =
            "ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねの"
            + "はばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ";
    /** 異体字。{@code CounterDocumentMatch.OLD_TO_NEW} と同じ組（試験が突き合わせる） */
    static final String VARIANT_OLD = "髙﨑嵜邊邉齋齊澤濱廣櫻國德瀨藏惠條壽眞嶋冨淺實黑關榮靜豐龜學圓會";
    static final String VARIANT_NEW = "高崎崎辺辺斎斉沢浜広桜国徳瀬蔵恵条寿真島富浅実黒関栄静豊亀学円会";

    /** FOLD_TO に相方の無い末尾の文字（空白と「・」）は、PostgreSQL の translate と同じく捨てる */
    private static final String FOLD_FROM = KATAKANA + VARIANT_OLD + " ・";
    private static final String FOLD_TO = HIRAGANA + VARIANT_NEW;

    private static final String[] CORPORATE_WORDS = {"株式会社", "有限会社", "(株)", "(有)"};

    /** SQL 側の鍵の前半。{@code SQL_KEY_HEAD + 列名 + SQL_KEY_TAIL} で 1 つの式になる（注解に書けるよう定数） */
    public static final String SQL_KEY_HEAD = "replace(replace(replace(replace(translate(lower(normalize(";
    public static final String SQL_KEY_TAIL = ", NFKC)), '" + FOLD_FROM + "', '" + FOLD_TO + "'), "
            + "'株式会社', ''), '有限会社', ''), '(株)', ''), '(有)', '')";

    /** 比較用の鍵。SQL の {@code SQL_KEY_HEAD + 列 + SQL_KEY_TAIL} と同じ結果になる */
    public static String key(String raw) {
        if (raw == null) return "";
        String s = Normalizer.normalize(raw, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            int at = FOLD_FROM.indexOf(c);
            if (at < 0) out.append(c);
            else if (at < FOLD_TO.length()) out.append(FOLD_TO.charAt(at));
        }
        String folded = out.toString();
        for (String word : CORPORATE_WORDS) folded = folded.replace(word, "");
        return folded;
    }

    /** 打った語を空白で分けて鍵にしたもの。法人の語だけ（「株式会社」）なら空 */
    public static List<String> tokens(String query) {
        if (query == null) return List.of();
        List<String> out = new ArrayList<>();
        for (String word : Normalizer.normalize(query, Normalizer.Form.NFKC).trim().split("\\s+")) {
            String token = key(word);
            if (!token.isEmpty() && !out.contains(token)) out.add(token);
        }
        return out;
    }

    /** {@link #tokens} をそれぞれ LIKE の部分一致の形にしたもの */
    public static List<String> likePatterns(String query) {
        return tokens(query).stream().map(NameSearchKey::containsLike).collect(Collectors.toList());
    }

    /** 文字そのものを含む LIKE の形。% _ \ はワイルドカードとして働かせない（PostgreSQL の既定の逃がし文字は \） */
    public static String containsLike(String literal) {
        return "%" + literal.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    /** wrapper の apply に渡す「列の鍵がどの語も含む」条件。引数は {@link #likePatterns} の順 */
    public static String allMatchSql(String column, int patternCount) {
        return IntStream.range(0, patternCount)
                .mapToObj(i -> SQL_KEY_HEAD + column + SQL_KEY_TAIL + " LIKE {" + i + "}")
                .collect(Collectors.joining(" AND ", "(", ")"));
    }

    /** 名前がその検索語に当たるか（SQL と同じ判定の Java 版）。語が無ければ偽 */
    public static boolean matches(String name, String query) {
        List<String> tokens = tokens(query);
        if (tokens.isEmpty()) return false;
        String nameKey = key(name);
        return tokens.stream().allMatch(nameKey::contains);
    }
}
