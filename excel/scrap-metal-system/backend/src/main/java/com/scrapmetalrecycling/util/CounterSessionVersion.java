package com.scrapmetalrecycling.util;

import java.nio.charset.StandardCharsets;

/**
 * 便3 後半: iPad に見えている内容の<b>版</b>。
 *
 * <h2>なぜ「更新時刻」ではないのか</h2>
 *
 * <p>長ポーリングには「私が持っているのはこの版です」と言う手段が要る。
 * 素直に {@code counter_sessions.updated_at} を使いたくなるが、それでは<b>取りこぼす</b>:</p>
 *
 * <ul>
 *   <li>iPad の画面は受付の行だけでなく<b>証件の読み取り結果</b>（{@code IntakeReading}）にも依る。
 *       読み取りは別の表で進むので、{@code DONE} に変わっても受付の行の更新時刻は動かない</li>
 *   <li>受付が終わった理由（{@code ended}）も別経路で決まる</li>
 * </ul>
 *
 * <p>だから版は<b>応答の中身そのものから作る</b>。こうすると
 * 「列を 1 本足したのに版を上げ忘れた」という形が<b>原理的に作れない</b>
 * —— 中身が変われば版は必ず変わる。</p>
 *
 * <h2>区切り</h2>
 *
 * <p>連結の区切りは U+001F（Unit Separator）。業務の文字列（氏名・住所・JSON）に
 * 現れ得ない制御文字なので、<b>隣り合う項目の境界がずれて同じ版になる</b>ことがない。
 * 例: 氏名「AB」＋住所「C」と 氏名「A」＋住所「BC」は素朴に連結すると
 * どちらも「ABC」になるが、区切りを挟めば別物になる。</p>
 *
 * <p>null と空文字も区別する（null は U+0000 1 文字で表す）——
 * 「まだ読めていない」と「読んだが空だった」は画面で違う物を出す。</p>
 */
public final class CounterSessionVersion {

    /** 業務文字列に現れ得ない区切り（U+001F） */
    private static final char SEP = '\u001f';
    /** null を表す（空文字と区別するため・U+0000） */
    private static final String NIL = "\u0000";

    private CounterSessionVersion() {
    }

    /**
     * 応答の中身から版を作る。
     *
     * <p>⚠️ <b>ここへ渡す項目は、iPad の応答に載る項目と一致していなければならない。</b>
     * 載っているのに渡していない項目は、変わっても iPad が起きない
     * （＝古い画面のまま黙って待ち続ける）。{@code CounterSessionVersionTest} が
     * 応答の record の要素数と突き合わせて釘を刺している。</p>
     */
    public static String of(String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            sb.append(p == null ? NIL : p).append(SEP);
        }
        return Sha256.hex(sb.toString().getBytes(StandardCharsets.UTF_8)).substring(0, 32);
    }
}
