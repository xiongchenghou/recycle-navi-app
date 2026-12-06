package com.scrapmetalrecycling.util;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 通知本文のテンプレート差し込み（V39）。
 *
 * <p>これまで本文は {@code NotificationService} にべた書きで、画面から編集できなかった。
 * オーナーが文言を1文字変えるのに開発が要る状態だったので、差し込み方式へ切り出した。</p>
 *
 * <h3>既定は「今までと1文字も変わらない」</h3>
 * {@link #DEFAULT_SLIP_TEMPLATE} / {@link #DEFAULT_SLIP_ITEM_TEMPLATE} は、
 * 移行前の {@code buildSlipMessage} の出力と<b>逐字一致</b>させてある。
 * テンプレート未設定（NULL/空）ならこの既定が使われるので、
 * <b>誰も設定を触らなければ通知の見た目は一切変わらない</b>。
 * これは `NotificationTemplateRendererTest` が固定している。
 *
 * <h3>差し込みの規則</h3>
 * <ul>
 *   <li>プレースホルダは {@code {名前}}。<b>1回の走査で置換する</b>ので、
 *       値の中に {@code {…}} が現れても再解釈されない
 *       （品名に「{合計金額}」と入力されても値として出るだけ）。</li>
 *   <li>未知のプレースホルダは<b>そのまま残す</b>。黙って消すと
 *       「打ち間違えたのに空白で出た」に気づけない。</li>
 * </ul>
 */
public final class NotificationTemplateRenderer {

    private NotificationTemplateRenderer() {}

    /** 罫線。旧 Excel VBA と同じ U+2501 × 20。テンプレートを編集すれば自由に変えられる。 */
    public static final String LINE = "━━━━━━━━━━━━━━━━━━━━";

    /**
     * 伝票通知の既定本文。<b>旧 Excel VBA の版面をそのまま持ってきたもの。</b>
     *
     * <p>Slack で「体裁が整って見える」のは以下の 5 点であって、詰めることではない
     * （こちらは一度これを取り違えて、詰めた結果「素人くさい」と言われた）:</p>
     * <ol>
     *   <li><b>{@code `バッククォート`} を値のバッジに使う</b> — Slack では
     *       薄い背景＋色つき等幅で描かれ、伝票No や車号がラベルから視覚的に独立する</li>
     *   <li><b>節見出しを太字で置く</b>（取引情報 / 明細 / 集計）— 目が段落を掴める</li>
     *   <li><b>節と節の間に空行</b> — 詰めると密度だけ上がって読めなくなる</li>
     *   <li><b>罫線は節の切れ目に</b>（U+2501 × 20）— 情報は無いが「区切り」という仕事をしている</li>
     *   <li><b>本文は通常サイズのまま、金額を太字に</b> — コードブロックは灰色・小さく・低コントラストで、
     *       Slack の中で<b>いちばん目立たない</b>。明細をそこへ入れてはいけない</li>
     * </ol>
     */
    public static final String DEFAULT_SLIP_TEMPLATE = String.join("\n",
            "*{会社名} | 伝票通知*",
            "",
            "`本日第 {本日件数} 件目`　`{取引日}`",
            LINE,
            "*取引情報*",
            "伝票No：`{伝票番号}`",
            "車両番号：`{車号}`",
            "顧客：*{顧客名} 様*{新規タグ}",
            "日時：{取引日時}",
            "入力者：{入力者}",
            "",
            "*明細*",
            "{明細}",
            "",
            LINE,
            "*集計*",
            "正味総重量：*{合計重量}kg*",
            "税込合計：*¥{合計金額}*",
            "本日売上：*¥{本日売上}*");

    /**
     * 明細1行の既定（VBA と同じ 2 行組）。品名を太字、金額を太字にし、間の数字は素のまま。
     *
     * <p><b>末尾に改行を置かない。</b>品目間の空きは、テンプレート自身が
     * 先頭に空行を持つ（{@code \n} 始まり）ことで作る — 末尾改行方式だと
     * 最後の品目のあとにも空行が残り、集計の前が間延びする。</p>
     */
    public static final String DEFAULT_SLIP_ITEM_TEMPLATE =
            "*{行番号}. {品名}*\n　{正味重量}{単位} × ¥{単価} = *¥{金額}*";

    /**
     * 単位が不明（記録時にマスタが引けなかった行）のときの表示。
     * <p>V40 以前の明細は単位を持たないので、ここで従来どおり kg に落ちる
     * — <b>既存の伝票の見た目は変わらない</b>。</p>
     */
    public static final String DEFAULT_UNIT = "kg";

    /** 画面のガイドに出す、本文で使えるプレースホルダ一覧（順序が説明の並び順になる）。 */
    public static final Map<String, String> SLIP_PLACEHOLDERS = placeholders(
            "本日件数", "その日の伝票が何件目か",
            "伝票番号", "伝票No.",
            "顧客名", "顧客名（様 は付かない）",
            "車号", "車番",
            "新規タグ", "初めての車番なら「 🆕新規」、そうでなければ空",
            "取引日時", "yyyy/MM/dd HH:mm",
            "取引日", "yyyy/MM/dd（時刻なし。見出しのバッジ用）",
            "会社名", "会社設定の会社名（未設定なら空）",
            "入力者", "入力した操作員",
            "明細", "明細ブロック（下の明細テンプレートを行数ぶん繰り返したもの）",
            "合計重量", "記録時の単位ごとの正味数量（例：160 kg · 2 本）。単位不明は別表示",
            "合計金額", "合計金額（3桁区切り）",
            "本日売上", "その日の売上累計（3桁区切り）",
            "環境", "環境ラベル（Web-Prod など）。**既定では出さない** — "
                  + "本番では常に同じ値でノイズにしかならないため。ローカルや検証環境の通知を "
                  + "本番と見分けたいときだけ足す");

    /** 明細テンプレートで使えるプレースホルダ一覧。 */
    public static final Map<String, String> ITEM_PLACEHOLDERS = placeholders(
            "行番号", "1 から始まる明細の番号",
            "品名", "品名",
            "正味重量", "正味重量（小数1桁）",
            "単価", "単価（3桁区切り）",
            "金額", "金額（3桁区切り）",
            "単位", "その品目の数え方（タイヤは「本」、それ以外は「kg」）");

    /** 選べる既製テンプレート（画面のプリセット）。 */
    public record Preset(String key, String name, String description,
                         String bodyTemplate, String itemTemplate) {}

    private static final String RULE = "------------------------------";   // 30桁

    /**
     * 既製テンプレート 3 種。<b>どれも取捨の立場が違う</b>ので、好みではなく用途で選ぶ。
     *
     * <p>3 種とも<b>同じ見せ方</b>（バッジ・節見出し・空行・通常サイズ）で、違うのは情報の畳み方だけ。
     * かつてコードブロックで桁揃えする案を出したが、<b>あれは誤り</b>だった —
     * Slack のコードブロックは灰色・小さく・低コントラストで、明細を入れると
     * いちばん読ませたいものがいちばん目立たなくなる。桁揃え記法（{@code {金額:>9}}）は
     * 残してあるので使えるが、既製デザインでは使っていない。</p>
     *
     * <p>{@code {新規タグ}} は必ず行末に置く（空のとき区切り記号が宙に浮かないため）。</p>
     */
    public static final java.util.List<Preset> PRESETS = java.util.List.of(
            new Preset("denpyo", "伝票（標準）",
                    "旧 Excel と同じ版面。節見出し・バッジ・空行で組んだ、いちばん体裁の整った形。情報も全部載る。",
                    DEFAULT_SLIP_TEMPLATE, DEFAULT_SLIP_ITEM_TEMPLATE),

            new Preset("compact", "簡潔",
                    "標準と同じ見せ方のまま、ラベルを畳んで背を低くした形。1日に何十件も流れるチャンネル向け。",
                    String.join("\n",
                            "*{会社名} | 伝票通知*　`本日第 {本日件数} 件目`",
                            "",
                            "顧客：*{顧客名} 様*{新規タグ}",
                            "伝票No：`{伝票番号}`　車両番号：`{車号}`",
                            "{取引日時}　{入力者}",
                            "",
                            "*明細*",
                            "{明細}",
                            LINE,
                            "正味総重量：*{合計重量}kg*　税込合計：*¥{合計金額}*",
                            "本日売上：*¥{本日売上}*"),
                    "*{行番号}. {品名}*　{正味重量}{単位} × ¥{単価} = *¥{金額}*"),

            new Preset("kingaku", "金額先出し",
                    "金額を最初の行に置く。顧客名が長くてもスマホの1行目で「いくら」が読める。詳細は下に全部残す。",
                    String.join("\n",
                            "*¥{合計金額}*　{顧客名} 様{新規タグ}",
                            "`本日第 {本日件数} 件目`　`{取引日}`",
                            LINE,
                            "*取引情報*",
                            "伝票No：`{伝票番号}`",
                            "車両番号：`{車号}`",
                            "日時：{取引日時}",
                            "入力者：{入力者}",
                            "",
                            "*明細*",
                            "{明細}",
                            "",
                            LINE,
                            "*集計*",
                            "正味総重量：*{合計重量}kg*",
                            "税込合計：*¥{合計金額}*",
                            "本日売上：*¥{本日売上}*"),
                    DEFAULT_SLIP_ITEM_TEMPLATE));

    // ════════════════════════════════════════════════════════════════════
    //  売掛金リマインダ（V41）
    // ════════════════════════════════════════════════════════════════════

    /**
     * 売掛金リマインダの既定本文。版面は伝票通知と同じ五則
     * （バッジ・節見出し太字・空行・罫線は節の切口・コードブロック禁止）。
     * {@code {明細}} には買主ごとのブロック（DEFAULT_RECEIVABLE_ITEM_TEMPLATE ×社数）が入る。
     */
    public static final String DEFAULT_RECEIVABLE_TEMPLATE = String.join("\n",
            "*{会社名} | 売掛金リマインダ*",
            "",
            "`{対象日}`　対象 `{買主数} 社`　合計 *¥{合計金額}*",
            LINE,
            "{明細}",
            LINE,
            "_売掛金画面から入金登録・督促記録ができます_");

    /**
     * 買主 1 社ぶんのブロック。社数ぶん繰り返される。<b>末尾に改行を持たない</b>
     * （社間の空行は組み立て側が入れる — DEFAULT_SLIP_ITEM_TEMPLATE と同じ契約）。
     */
    public static final String DEFAULT_RECEIVABLE_ITEM_TEMPLATE =
            "*{買主名}*\n　未収 *¥{未収額}*（{件数}件）{状態}";

    /** リマインダ本文で使えるプレースホルダ一覧（順序が説明の並び順になる）。 */
    public static final Map<String, String> RECEIVABLE_PLACEHOLDERS = placeholders(
            "対象日", "通知を組み立てた日（yyyy/MM/dd）",
            "会社名", "会社設定の会社名（未設定なら空）",
            "買主数", "リマインド対象の買主の数",
            "件数合計", "対象の出荷の枚数合計",
            "合計金額", "対象の未収残高の合計（3桁区切り）",
            "明細", "買主ごとのブロック（未収額・件数・超過日数など）",
            "環境", "環境ラベル（Web-Prod など）。**既定では出さない** — "
                  + "本番では常に同じ値でノイズにしかならないため（伝票通知と同じ扱い）");

    /**
     * リマインダの既製テンプレート。伝票の {@link #PRESETS} と同じ思想 —
     * 見せ方は同じで、情報の畳み方だけ違う。
     */
    public static final java.util.List<Preset> RECEIVABLE_PRESETS = java.util.List.of(
            new Preset("standard", "リマインダ（標準）",
                    "見出し・合計・買主ごとのブロック。いちばん体裁の整った形。",
                    DEFAULT_RECEIVABLE_TEMPLATE, DEFAULT_RECEIVABLE_ITEM_TEMPLATE),

            new Preset("gokei-saki", "合計先出し",
                    "合計金額を最初の行に置く。スマホの1行目で「いくら焦げているか」が読める。",
                    String.join("\n",
                            "*¥{合計金額}* の売掛が要対応　`{対象日}`",
                            LINE,
                            "{明細}",
                            LINE,
                            "_{会社名} 売掛金リマインダ_"),
                    DEFAULT_RECEIVABLE_ITEM_TEMPLATE),

            new Preset("hitokoto", "一言",
                    "1社1行の最小形。毎朝の定点観測として流し読みするチャンネル向け。",
                    String.join("\n",
                            "*{会社名} | 売掛 {買主数} 社 ¥{合計金額}*　`{対象日}`",
                            "{明細}"),
                    "・*{買主名}*　¥{未収額}（{件数}件）{状態}"));

    private static Map<String, String> placeholders(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return java.util.Collections.unmodifiableMap(m);
    }

    /** テンプレートが未設定（NULL / 空白のみ）なら既定を返す。 */
    public static String orDefault(String template, String fallback) {
        return (template == null || template.isBlank()) ? fallback : template;
    }

    /**
     * {@code {名前}} を値へ差し替える。
     *
     * <p><b>1回の走査で置換する</b> — 置換後の文字列を再走査しないので、
     * 値に {@code {…}} が含まれても差し込み対象にならない。
     * 単純な {@code String.replace} の連鎖だと、先に差し込んだ値の中の
     * {@code {合計金額}} が後段で置換されてしまう。</p>
     *
     * <p>未知のプレースホルダは<b>そのまま残す</b>（打ち間違いに気づけるように）。</p>
     */
    public static String render(String template, Map<String, String> values) {
        if (template == null) return "";
        StringBuilder out = new StringBuilder(template.length() + 64);
        int i = 0;
        while (i < template.length()) {
            char c = template.charAt(i);
            if (c != '{') {
                out.append(c);
                i++;
                continue;
            }
            int close = template.indexOf('}', i + 1);
            if (close < 0) {                       // 閉じ括弧が無い → 残りは素通し
                out.append(template, i, template.length());
                break;
            }
            String token = template.substring(i + 1, close);

            // 桁揃え指定 {名前:16} / {名前:>9} を切り出す
            String key = token;
            String spec = null;
            int colon = token.indexOf(':');
            if (colon > 0) {
                key = token.substring(0, colon);
                spec = token.substring(colon + 1);
            }

            if (values.containsKey(key)) {
                String v = values.get(key);
                out.append(pad(v == null ? "" : v, spec));
            } else {
                out.append('{').append(token).append('}');   // 未知はそのまま
            }
            i = close + 1;
        }
        return out.toString();
    }

    /**
     * 桁揃え。{@code "16"} = 右を空白で埋めて表示幅16（左寄せ）、
     * {@code ">9"} = 左を埋めて表示幅9（右寄せ）。
     *
     * <p>幅は<b>表示幅</b>で数える（全角=2）。文字数で数えると、日本語の品名が混ざった瞬間に
     * 列がずれる。指定が読めなければ何もしない（テンプレートの打ち間違いで本文を壊さない）。</p>
     *
     * <p>すでに幅を超えている値は<b>切り詰めない</b> — 金額や品名を黙って削るほうが害が大きい。
     * その行だけ列がずれる。</p>
     */
    static String pad(String value, String spec) {
        if (spec == null || spec.isEmpty()) return value;
        boolean right = spec.charAt(0) == '>';
        String num = right ? spec.substring(1) : spec;
        int width;
        try {
            width = Integer.parseInt(num.trim());
        } catch (NumberFormatException e) {
            return value;                       // 読めない指定は無視
        }
        if (width <= 0) return value;
        int short_ = width - displayWidth(value);
        if (short_ <= 0) return value;          // 超過は切り詰めない
        String fill = " ".repeat(short_);
        return right ? fill + value : value + fill;
    }

    /**
     * 表示幅。CJK（漢字・かな・全角記号・全角英数）を 2、それ以外を 1 として数える。
     *
     * <p>絵文字はサロゲートペアで届くので<b>コードポイント単位</b>で走査する
     * （char 単位だと 🆕 が 2 文字と数えられて幅が狂う）。</p>
     */
    static int displayWidth(String s) {
        if (s == null) return 0;
        int w = 0;
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            w += isWide(cp) ? 2 : 1;
            i += Character.charCount(cp);
        }
        return w;
    }

    private static boolean isWide(int cp) {
        // 絵文字は 0x1F000 から数える。🆕(U+1F195) は「囲み英数字補助」にあり、
        // 0x1F300 起点にすると幅1と数えてしまって列がずれる（実際にそれで落ちた）
        if (cp >= 0x1F000 && cp <= 0x1FAFF) return true;     // 絵文字
        if (cp >= 0x2600 && cp <= 0x27BF) return true;       // 記号・装飾
        return (cp >= 0x1100 && cp <= 0x115F)                // ハングル字母
            || (cp >= 0x2E80 && cp <= 0xA4CF)                // CJK 部首〜漢字・かな
            || (cp >= 0xAC00 && cp <= 0xD7A3)                // ハングル
            || (cp >= 0xF900 && cp <= 0xFAFF)                // CJK 互換漢字
            || (cp >= 0xFE30 && cp <= 0xFE6F)                // CJK 互換形
            || (cp >= 0xFF00 && cp <= 0xFF60)                // 全角英数・記号
            || (cp >= 0xFFE0 && cp <= 0xFFE6);               // 全角通貨記号（￥ など）
    }
}
