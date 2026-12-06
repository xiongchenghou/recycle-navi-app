package com.scrapmetalrecycling.service;

import java.util.Locale;

/**
 * 受付の段。<b>順番と「その段が済んだ時刻を刻む列」を 1 か所で持つ</b>（便6・2026-09-20）。
 *
 * <h2>🔴 なぜ enum に寄せたか</h2>
 *
 * <p>同じ表の同じ 4 列を、意味の<b>反対な 2 つの口径</b>が書いていた:</p>
 *
 * <ul>
 *   <li>{@code confirm(step)} —— 引数は「<b>いま終わった段</b>」。その段自身の列へ刻む</li>
 *   <li>{@code markStep(step)} —— 引数は「<b>これから入る段</b>」。<b>一つ前</b>の段の列へ刻む</li>
 * </ul>
 *
 * <p><b>型も値域も引数名も同じで、意味だけが反対。</b>片方だけ見るとどちらも正しく、
 * 取り違えても例外も赤も出ず、法定の時刻が静かに別の列へ入る（別窓の指摘・2026-09-19）。
 * しかも対応表が<b>手書きで 2 か所</b>に在るので、段の順序を変える便では
 * 片方だけ直る形が必ず生まれる（`fix-the-shape-not-the-callsite`）。</p>
 *
 * <p>そこで<b>順序はこの enum の宣言順だけ</b>にし、偏移は {@link #previous()} から導く。
 * 段を並べ替えるときに人が触るのはこの宣言順 1 か所で、
 * 2 つの口径は自動的に付いてくる。</p>
 *
 * <p>⚠️ 値の集合は表の CHECK と同じでなければならない
 * （{@code counter_sessions.step}）。増やすときは移行も同じ便で。</p>
 */
public enum CounterStep {
    /** 「〇〇様ですか」。法人の便でも個人の便でも、本人を特定した時刻 */
    IDENTITY("identity_confirmed_at"),
    /** 客が自分の情報（氏名・住所・電話・ナンバー）を確かめた */
    PROFILE("profile_confirmed_at"),
    /**
     * 署名した。⚠️ 列名だけ形が違う（`signed_at`）—— 争いになった日にいちばん要る 1 つ。
     *
     * <p>🔴 <b>明細より前に来る</b>（裁定 §7.2d-2・2026-09-20 に並べ替えた）。客が書く署名は
     * <b>本人確認の申告</b>に対するもの（同意文も「本人確認へのご協力」としか言っていない）で、
     * 金額に対するものではない。だから係員が計量・入力している間に署名まで済ませられる。</p>
     */
    SIGNATURE("signed_at"),
    /** 品目と金額を確かめた。<b>ここが最後の段</b>で、これを確かめると受付が終わる */
    DETAILS("details_confirmed_at"),
    /** 受付が終わった。刻む列は無い（済んだのは DETAILS） */
    DONE(null);

    private final String confirmedColumn;

    CounterStep(String confirmedColumn) {
        this.confirmedColumn = confirmedColumn;
    }

    /**
     * <b>この段が済んだ</b>ときに刻む列。{@code DONE} は null（終わりそのものは列を持たない）。
     *
     * <p>⚠️ 返すのはこの enum が持つ定数で、外から来た文字列ではない ——
     * SQL へ連結してよいのはそのため。</p>
     */
    public String confirmedColumn() {
        return confirmedColumn;
    }

    /** 一つ前の段。{@code IDENTITY} には無い（null） */
    public CounterStep previous() {
        return ordinal() == 0 ? null : values()[ordinal() - 1];
    }

    /**
     * <b>この段へ入る</b>ときに刻む列 ＝ 一つ前の段が済んだ、という意味。
     *
     * <p>🔴 これが {@code markStep} の偏移口径そのもの。手書きの対応表を置かないこと ——
     * 置いた瞬間、順序を変える便で片方だけ直る。</p>
     */
    public String enteredColumn() {
        CounterStep prev = previous();
        return prev == null ? null : prev.confirmedColumn();
    }

    /** 知らない段は受け取らない（表の CHECK と同じ集合）。 */
    public static CounterStep of(String step) {
        String s = step == null ? "" : step.trim().toUpperCase(Locale.ROOT);
        for (CounterStep value : values()) {
            if (value.name().equals(s)) return value;
        }
        throw new IllegalArgumentException("知らない段です: " + step);
    }
}
