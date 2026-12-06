package com.scrapmetalrecycling.util;

/**
 * 宙に浮いた預かり（写し）を、あとから顧客へ渡してよいかの判断。
 *
 * <h2>なぜ在るか</h2>
 *
 * <p>カウンターの写しは `attach-slip`（受付に伝票を結ぶ操作）の瞬間に顧客へ移る。
 * ところが 2026-09-17〜18、移し先の表の CHECK に <code>'COUNTER'</code> が無く、
 * <b>移送が毎回例外で落ちていた</b>（V106 で修正）。例外は握って受付を止めない設計
 * だったので画面は何も言わず、<b>19 件が宙に浮いたまま残った</b>。
 * 直ったあとも<b>積み残しを拾い直す道は無い</b> —— それがこのクラス。</p>
 *
 * <h2>🔴 拾ってよい物と、拾ってはいけない物</h2>
 *
 * <p>「客が決まっている」だけでは足りない。<b>接客が完了している</b>ことを要る。
 * 取消・期限切れの受付は<b>取引が成立していない</b>ので、そこへ写しを結ぶと
 * <b>起きなかった取引の法定記録</b>が出来る。本番実測（2026-09-18）でも
 * 客が決まっている 9 件のうち 3 件は取消・期限切れだった。</p>
 *
 * <p>⚠️ 判断をここへ集めるのは、SQL の <code>WHERE</code> や画面の条件式に散らすと
 * <b>片方だけ直る</b>から（記憶: `fix-the-shape-not-the-callsite`）。</p>
 */
public final class StrandedIntake {

    private StrandedIntake() {}

    /** 受付の状態。DB の <code>counter_sessions.status</code> と同じ語彙 */
    public static final String SESSION_COMPLETED = "COMPLETED";

    /**
     * この預かりを、いま顧客へ渡してよいか。
     *
     * @param alreadyAttached 既にどこかの顧客へ渡っているか
     * @param sessionStatus   その写しを預かった受付の状態（受付が見つからなければ null）
     * @param customerId      その受付で決まっている顧客（決まっていなければ null）
     * @param ocrDone         読み取りが終わっているか
     */
    public static boolean canHandOver(
            boolean alreadyAttached, String sessionStatus, Long customerId, boolean ocrDone) {
        if (alreadyAttached) return false;
        // 🔴 客が決まっていない預かりは、誰の物か判らない。車号だけでは決められない
        if (customerId == null) return false;
        // 🔴 完了した接客だけ。取消・期限切れは「起きなかった取引」
        if (!SESSION_COMPLETED.equals(sessionStatus)) return false;
        // 読み取りが終わっていない写しを渡すと、氏名も期限も空のまま台帳に載る
        return ocrDone;
    }

    /**
     * 🔴 ADMIN が理由書を添えて<b>押し切ってよい</b>状態か（理由の中身は見ない）。
     *
     * <p>大王 2026-09-18 の裁定「拦住一个人，就得告诉他接下来怎么办」を受けた出口。
     * ただし<b>出口が在ってよい妨げと、在ってはいけない妨げが在る</b>。</p>
     *
     * <ul>
     *   <li>✅ 受付が取消・期限切れ・見当たらない —— <b>人の操作の結果</b>。
     *       接客条を誤って取り消した／閉め忘れて期限が切れた、という取り違えは現に起こる。
     *       実際に取引が成立したかを知っているのは画面ではなく<b>その場に居た人</b>なので、
     *       理由を書かせたうえで人に決めさせる。</li>
     *   <li>❌ 既に別の顧客へ渡っている —— 押し切ると<b>一枚の写しが二人の控え</b>になる。</li>
     *   <li>❌ 客が決まっていない —— <b>渡す宛先が無い</b>。理由を書いても宛先は生えない。</li>
     *   <li>❌ 読み取りが終わっていない —— 渡した先の台帳が<b>氏名も期限も空</b>になる。
     *       先に読み取りをやり直すのが筋で、押し切る話ではない。</li>
     * </ul>
     *
     * <p>🔴 <b>{@link #whyNot} の戻り値で判断してはいけない。</b>あれは最初に当たった 1 つしか
     * 返さないので、受付が取消なら <code>SESSION_CANCELLED</code> で止まり、
     * <b>その裏で読み取りが終わっていないことが見えなくなる</b>。
     * ここが材料を全部受け取るのはそのため。</p>
     */
    public static boolean canOverride(
            boolean alreadyAttached, String sessionStatus, Long customerId, boolean ocrDone) {
        if (canHandOver(alreadyAttached, sessionStatus, customerId, ocrDone)) {
            return false; // 押し切るまでもない
        }
        if (alreadyAttached) return false;
        if (customerId == null) return false;
        if (!ocrDone) return false;
        // ここまで来たら、妨げは「受付が完了していない」ことだけ
        return !SESSION_COMPLETED.equals(sessionStatus);
    }

    /** 理由書として通す最短の長さ。空欄と打ち間違いを弾くためだけの門 */
    public static final int REASON_MIN_LENGTH = 10;

    /**
     * ADMIN の押し切りを、この理由書で受け付けてよいか。
     *
     * <p>⚠️ 長さの門は<b>手が滑ったのを弾くだけ</b>で、いい加減な理由は通る。
     * 本当の歯止めは「誰がいつ何と書いたか」が監査に残ること（V110 の FORCE_ATTACH）。</p>
     */
    public static boolean canForceHandOver(
            boolean alreadyAttached, String sessionStatus, Long customerId, boolean ocrDone,
            String reasonText) {
        if (!canOverride(alreadyAttached, sessionStatus, customerId, ocrDone)) return false;
        if (reasonText == null) return false;
        return reasonText.trim().length() >= REASON_MIN_LENGTH;
    }

    /** 拾えない理由。画面がそれを言えるように（黙って除外しない） */
    public static String whyNot(
            boolean alreadyAttached, String sessionStatus, Long customerId, boolean ocrDone) {
        if (alreadyAttached) return "ALREADY_ATTACHED";
        if (customerId == null) return "NO_CUSTOMER";
        if (!SESSION_COMPLETED.equals(sessionStatus)) {
            return sessionStatus == null ? "NO_SESSION" : "SESSION_" + sessionStatus;
        }
        if (!ocrDone) return "OCR_NOT_DONE";
        return null;
    }

    /* ══════════ 同じ証件が複数の客に跨っていないか（2026-09-19） ══════════ */

    /**
     * 🔴 <b>一枚の証件は一人の物</b>。同じ証件が複数の客にぶら下がっていたら、
     * それは <b>テスト痕跡・OCR の読み違い・なりすまし</b> のいずれかで、
     * <b>どれであっても黙って渡してよい物ではない</b>。
     *
     * <h2>なぜ要るか（2026-09-19 に実際に起きた）</h2>
     *
     * <p>本番の預かり 28 件のうち 26 件が<b>同一人物の証件</b>（同じ番号が 22 件）で、
     * それが 9 人の別々の客にぶら下がっていた。拾い直しの釦はそのうち 7 件を
     * <b>6 人の実在の客</b>へ渡そうとしていた —— 渡れば、その人達の
     * <b>法定本人確認記録が別人の証件になる</b>。紙の台帳には「これはテスト」とは書かれない。</p>
     *
     * <h2>なぜ証件番号だけで見ないか</h2>
     *
     * <ul>
     *   <li>マイナンバーカードの便は <b>番号を意図的に捨てている</b>（番号法）。
     *       番号だけを鍵にすると、その一族が全部「番号なし」で同一視される</li>
     *   <li>証件を正立させずに読ませると<b>モデルが実在感のある偽人を作る</b>。
     *       本番に実証 2 件（同じ証件から「鏡 邦章／本町通」「本宮町」＝実在しない地名）。
     *       <b>その便でも番号と生年月日は正しかった</b>ので、番号が化けた便も在り得る</li>
     * </ul>
     *
     * <p>だから <b>番号</b> と <b>氏名＋生年月日</b> の 2 軸を見る。片方が化けても、もう片方で当たる。</p>
     */
    public static String identityKey(String docNo, String name, String birthDate) {
        String no = squeeze(docNo);
        if (no != null) return "NO:" + no;
        String n = squeeze(name);
        String b = squeeze(birthDate);
        // 氏名だけ・生年月日だけでは人を特定できない（同姓は幾らでも居る）
        if (n != null && b != null) return "NB:" + n + "|" + b;
        return null;
    }

    /**
     * 空白と全角空白を落として畳む。
     *
     * <p>⚠️ これが要るのは、<b>同じ証件を読み直すたびに空白の入り方が変わる</b>から。
     * 本番の実データに、同じ人の氏名が空白の入り方だけ違う 5 通り（「試 験 太 郎」「試験太郎」「試験 太郎」「試験　太郎」「試験太 郎」の形）で
     * <b>全部同一人物として</b>並んでいた。素朴な文字列一致では別人に見える。</p>
     */
    static String squeeze(String v) {
        if (v == null) return null;
        String t = v.replace('\u3000', ' ').replaceAll("[\\s\u3000]+", "");
        return t.isEmpty() ? null : t;
    }

    /**
     * その身元鍵が、<b>2 人以上の別々の客</b>にぶら下がっているか。
     *
     * @param customersForKey その鍵にぶら下がっている客の id（null の客＝未定は数えない）
     */
    public static boolean sharedAcrossCustomers(java.util.Collection<Long> customersForKey) {
        if (customersForKey == null) return false;
        return customersForKey.stream().filter(java.util.Objects::nonNull).distinct().count() >= 2;
    }

    /**
     * 跨いでいる写しを、それでも渡してよいか。
     *
     * <p>🔴 <b>これが本当の防線</b>（画面の赤字は説明であって守りではない）。
     * だから判断をここへ出す —— service の中の <code>if</code> のままだと、
     * <b>外しても何も赤くならない</b>ことを 2026-09-19 の変異で確認した。</p>
     *
     * @param shared     同じ証件が他の客にもぶら下がっているか
     * @param reasonText ADMIN の理由書（無ければ null）
     * @return 渡してよいなら true
     */
    public static boolean mayHandOverShared(boolean shared, String reasonText) {
        if (!shared) return true;                       // 跨いでいないなら関係ない
        if (reasonText == null) return false;
        return reasonText.trim().length() >= REASON_MIN_LENGTH;
    }

}
