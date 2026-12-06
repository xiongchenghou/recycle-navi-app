package com.scrapmetalrecycling.util;

/**
 * 日本語の名前（品名・顧客名）の表記ゆれを吸収する。
 *
 * <p>表記規約は「<b>記号は全角、数字は半角</b>」（オーナー指示 2026-08-07、V32/V33 で既存データを揃えた）。
 * だが<b>データを揃えるだけでは終わらない</b> — 外から半角のまま入ってくる経路があるため。</p>
 *
 * <h3>揃えるだけでは足りなかった理由（本番で起きたこと）</h3>
 * <pre>
 * V32 が商品マスタを全角化      「雑線（銅率：70%）」
 * VBA 同期は半角のまま送ってくる 「雑線(銅率:70%)」
 * SlipService.ensureProductExists は<b>完全一致</b>で探す → 見つからない
 * → <b>半角の品名で新しい商品を自動作成する</b>（autoCreated=true, category=未分類）
 * </pre>
 * <p>つまり揃えた直後から、伝票が 1 枚来るたびに半角の重複品目が生える。
 * 顧客名も同じ構造（{@code ensureCustomerExists} が完全一致 → 無ければ自動作成）。</p>
 *
 * <h3>方針</h3>
 * <ul>
 *   <li><b>照合は記号の差を無視する</b> — 半角で来ても全角のマスタに当たる（重複を作らない）</li>
 *   <li><b>新規作成は正規化した名前で保存する</b> — 新しい行が半角で生まれない</li>
 * </ul>
 * <p>入力そのものを書き換えるのではなく「探すときに寛容、記録するときに厳格」。
 * 打った内容を勝手に直すと、意図した表記まで変えてしまう。</p>
 *
 * <p><b>数字は触らない。</b> 全角数字を半角へ寄せるのは {@code toHalfWidthNum}（前端）の役目で、
 * ここで両方やると責任が分かれなくなる。</p>
 */
public final class JapaneseNameNormalizer {

    private JapaneseNameNormalizer() {}

    /**
     * SQL 側で同じ正規化をする式。{@code name} 列を持つテーブルの検索条件に使う:
     * <pre>wrapper.apply(SQL_NORMALIZED_NAME + " = {0}", matchKey(入力))</pre>
     *
     * <p>ここに置いてあるのは、Java の {@link #normalize} と<b>変換対象の文字がずれると
     * 「Java では一致するのに SQL では引けない」が起きる</b>ため。同じ文字列を各所に
     * 書き写すと片方だけ増える。両者が同じ変換をすることは
     * {@code JapaneseNameNormalizerTest} が機械で突き合わせている。</p>
     */
    public static final String SQL_NORMALIZED_NAME = "translate(name, '():', '（）：')";

    /** 記号の全角化だけを行う。前後の空白も落とす（{@code null} はそのまま返す） */
    public static String normalize(String name) {
        if (name == null) return null;
        return name.trim()
                .replace('(', '（')
                .replace(')', '）')
                .replace(':', '：');
    }

    /**
     * 照合用のキー。記号の差を無視して比べるために使う。
     *
     * <p>SQL 側の相方は {@link #SQL_NORMALIZED_NAME}。変換する文字を増やすときは
     * <b>必ず両方</b>を直すこと（テストが突き合わせているので、片方だけだと落ちる）。</p>
     */
    public static String matchKey(String name) {
        return normalize(name);
    }

    /**
     * 顧客名に混入したインボイス登録番号のかたまり。<b>V35 の錨と同じ</b>:
     * 13 桁の連続数字（空白混じり許容）を括弧・T ごと 1 かたまりとして掴む。
     *
     * <p>V35 がマスタから番号を外した後も、Excel 側の顧客名は書き換わらないので
     * VBA は「（株）村井紙業（T1021001000498）」を送り続ける。照合の前に
     * このかたまりを外さないと、マスタに当たらず幽霊顧客が自動作成される
     * （デプロイ前査読の実測: 対象 902 社・週あたり +36 行のペース）。</p>
     *
     * <p>文字クラスの {@code 　}（全角空白）は PostgreSQL の {@code [[:space:]]} が
     * UTF-8 で全角空白も拾うことに合わせたもの。V35 の正規表現を変えるときは
     * ここも必ず揃えること。</p>
     */
    private static final java.util.regex.Pattern INVOICE_REG_CHUNK =
            java.util.regex.Pattern.compile(
                    "[（(「]?[\\s　]*[TＴ]?[\\s　]*[0-9][0-9\\s　]{11,18}[0-9][\\s　]*[）)」]?");

    /**
     * 名前から登録番号のかたまりを外した「掃除後の名前」を返す。
     *
     * <p>V35 と同じ保留規則: 数字が 13 桁ちょうどでない（14 桁の打ち間違いなど）、
     * または外すと名前が空になる場合は<b>触らず原文を返す</b>。
     * V35 が保留した 34 行は名前に番号を持ったままなので、原文どうしの照合で当たる。</p>
     */
    public static String stripInvoiceRegistration(String name) {
        if (name == null) return null;
        java.util.regex.Matcher m = INVOICE_REG_CHUNK.matcher(name);
        if (!m.find()) return name;
        String digits = m.group().replaceAll("[^0-9]", "");
        if (digits.length() != 13) return name;                       // 打ち間違いは保留（V35 と同じ）
        String cleaned = (name.substring(0, m.start()) + name.substring(m.end()))
                .replaceAll("^[\\s　]+|[\\s　]+$", "");
        return cleaned.isEmpty() ? name : cleaned;                    // 名前が消えるなら触らない
    }

    /**
     * 名前から登録番号を取り出す（{@code T}+13 桁に整形）。無ければ {@code null}。
     * 自動作成する顧客行に最初から番号を入れておくために使う —
     * V35 が後からやることを、新しい行には生まれた時点でやっておく。
     */
    public static String extractInvoiceRegistration(String name) {
        if (name == null) return null;
        java.util.regex.Matcher m = INVOICE_REG_CHUNK.matcher(name);
        if (!m.find()) return null;
        String digits = m.group().replaceAll("[^0-9]", "");
        return digits.length() == 13 ? "T" + digits : null;
    }

    /**
     * 「改名か」を決める判定キー（留痕用。大王裁定 2026-09-16 Q4）。
     *
     * <p>記号の全半角（{@link #matchKey}）・登録番号のかたまり（V35 の錨 {@link #stripInvoiceRegistration}
     * と広い掃除 {@link InvoiceRegistrationNormalizer#stripLegacyChunk} の両方）・前後と内部の空白を
     * 無視して比べる。画面が「名前に残った旧番号を外す」ために送る {@code name} や、全角空白で
     * 姓と名を繋ぎ直しただけの保存を「改名」と数えて旧識別子表に紙屑を積まないため。
     * SQL 側の相方は無い（Java でだけ使う）。{@code null} は空文字。</p>
     */
    public static String identityKey(String name) {
        if (name == null) return "";
        String key = matchKey(name);
        key = stripInvoiceRegistration(key);
        key = InvoiceRegistrationNormalizer.stripLegacyChunk(key);
        return key.replaceAll("[\\s　]+", "");
    }
}
