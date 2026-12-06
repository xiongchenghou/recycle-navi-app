package com.scrapmetalrecycling.util;

/**
 * まだ誰にも紐付いていない写し（預かり）を、<b>人が手を動かす物</b>と<b>機械が片付ける物</b>に分ける
 * （大王 2026-10-30 問答卡・D 草稿 v1 FeAGVUxE8oJqwaAcMkRfrQ「登録が必要な身分証の写し」）。
 *
 * <h2>なぜ在るか</h2>
 *
 * <p>顧客管理の頁の上に「預かり中の写し 77 件」が並び、1 件ずつ<b>なぜそこに在るのか</b>が判らなかった
 * （大王「看不懂、是干什么用的」）。実測では 77 件のうち人が判断すべき物は 1 割ほどで、
 * 残りは撮り直しの捨て札・受付が完了したのに挂かり損ねた写し・取消／期限切れの受付の写しだった。</p>
 *
 * <h2>🔴 判断はここ 1 か所</h2>
 *
 * <p>頁に出すか（{@link Bucket#NEEDS_HUMAN}）、夜の整理で挂けるか・消すかを、<b>同じ判断</b>から取る。
 * SQL の WHERE と画面の条件に散らすと片方だけ直る（{@link StrandedIntake} と同じ理由）。
 * 渡してよいか自体は {@link StrandedIntake#canHandOver} に任せ、ここで書き直さない。</p>
 *
 * <h2>機械に任せる物の歯止め</h2>
 *
 * <ul>
 *   <li>自動で挂けるのは <b>完了した本番の受付・PC が選んだ客・読み取り済み・証件の氏名が主档と同じ・
 *       法人でない・同じ証件が他の客に跨っていない</b> 物だけ。名前が違う（代理・家族かもしれない）物は人へ。</li>
 *   <li>客に前の写しが在って差し替えるときは、<b>前の写しの画像が預かりの表に残っている</b>ときだけ
 *       （大王 10-30「旧的留履历」）。残っていなければ消えてしまうので人へ。</li>
 *   <li>撮り直しの捨て札は、<b>同じ車号で 30 分以内に撮った別の写しが既に客へ挂かっていて、
 *       同じ人の証件（または読めなかった）</b>ときだけ。別の人の証件なら人へ。</li>
 *   <li>伝票の本人確認記録が指している写しは<b>消さず、人にも回さない</b>（取引が在った証拠。伝票と一緒に残る・大王 11-01）。</li>
 * </ul>
 */
public final class IntakeTriage {

    private IntakeTriage() {}

    /** 撮り直しと見なす時間の幅（D 草稿 v1 の実測口径） */
    public static final int RESCAN_WINDOW_MINUTES = 30;

    /**
     * 伝票の本人確認記録に使われているので残す写しの理由。夜の整理はこれを<b>消しに行かない</b>
     * （DB の ON DELETE RESTRICT が断るだけで、毎晩失敗を数えることになる）。
     */
    public static final String KEPT_BY_LEDGER = "KEPT_BY_LEDGER";

    public enum Bucket {
        /** 頁に出す。人が登録するか、ADMIN が消す */
        NEEDS_HUMAN,
        /** 夜の整理で、受付で決まっていた客へ挂ける */
        AUTO_ATTACH,
        /** 撮り直しの捨て札。夜の整理で消す */
        RESCAN_DISCARD,
        /** 取消・期限切れ・テスト・別の方と判断済み・より新しい写しが客に在る。出さない。保存期間が過ぎたら消す */
        DORMANT,
        /** 受付がまだ動いている。触らない・出さない */
        IN_FLIGHT
    }

    /**
     * 判断の材料。<b>全部 SQL で事実として取ってから</b>渡す（ここは DB を見ない）。
     *
     * @param test               預かり自体がテストの印か
     * @param sessionTestMode    受付がテストの回か
     * @param sessionStatus      受付の状態（受付が無ければ null）
     * @param sessionCustomerId  受付で PC が決めていた客
     * @param ocrDone            読み取りが終わっているか
     * @param corporate          その客が法人か（{@link CustomerCategoryResolver#isCorporate} の結果）
     * @param shared             同じ証件が複数の客に跨っているか
     * @param usedByLedger       伝票の本人確認記録がこの写しを指しているか
     * @param reviewedOtherPerson 操作員が「別の方なので紐付けない」と判断済みか（V154）
     * @param nameVerdict        証件の氏名と主档の比べ（{@code UnattachedScanService.reason} の語彙）
     * @param customerHasCopy    客に同じ面の本番の写しが既に在るか
     * @param customerCopyNewer  その写しがこの預かり以降の物か（在れば次回は読ませない＝この預かりは古い）
     * @param oldCopyKept        差し替える前の写しの画像が預かりの表に残っているか
     * @param plateNo            預かりの車号（空可）
     * @param rescanSibling      同じ車号で 30 分以内に撮り、既に客へ挂かった別の写しが在るか
     * @param sameIdentityAsSibling その写しと同じ人の証件か（どちらかが読めていなければ true）
     * @param plateHasCustomer   同じ車号のお客様が主档に居るか
     */
    public record Facts(
            boolean test, boolean sessionTestMode, String sessionStatus, Long sessionCustomerId,
            boolean ocrDone, boolean corporate, boolean shared, boolean usedByLedger,
            boolean reviewedOtherPerson, String nameVerdict,
            boolean customerHasCopy, boolean customerCopyNewer, boolean oldCopyKept,
            String plateNo, boolean rescanSibling, boolean sameIdentityAsSibling, boolean plateHasCustomer) {}

    /** 振り分けと、その理由（画面が文言を持つ。ここは語彙だけ） */
    public record Verdict(Bucket bucket, String reason) {}

    /** 受付が動いている状態（V93 の語彙） */
    static boolean live(String status) {
        return "PENDING".equals(status) || "IN_PROGRESS".equals(status) || "SUSPENDED".equals(status);
    }

    public static Verdict classify(Facts f) {
        if (live(f.sessionStatus())) return new Verdict(Bucket.IN_FLIGHT, "SESSION_LIVE");

        Verdict v = classifyEnded(f);
        // 🔴 伝票の本人確認記録が指している写しは、消さず・人にも回さない（大王 2026-11-01 問答卡）。
        //    取引の証拠として伝票と一緒に残っていれば法定の保存は足りている。主档へ挂からないだけで、
        //    次に来たときは撮り直してもらえばよい。人へ回すと「消せない・登録先も判らない」行が頁に積もる
        //    （11-01 実測: 頁の 9 件が全部これで、まとめて消すと 0 件・9 件未削除）。
        //    機械が安全に挂けると判断した物（AUTO_ATTACH）だけはそのまま挂ける
        if (f.usedByLedger() && v.bucket() != Bucket.AUTO_ATTACH) {
            return new Verdict(Bucket.DORMANT, KEPT_BY_LEDGER);
        }
        return v;
    }

    private static Verdict classifyEnded(Facts f) {
        if (f.test() || f.sessionTestMode()) return new Verdict(Bucket.DORMANT, "TEST");

        String status = f.sessionStatus();
        if (status != null && !StrandedIntake.SESSION_COMPLETED.equals(status)) {
            // 取消・期限切れは「起きなかった取引」。出さない（大王 10-30 ③）
            return new Verdict(Bucket.DORMANT, "SESSION_" + status);
        }
        if (status != null) return classifyCompleted(f);
        return classifyNoSession(f);
    }

    private static Verdict classifyCompleted(Facts f) {
        if (f.sessionCustomerId() == null) return new Verdict(Bucket.NEEDS_HUMAN, "NO_CUSTOMER");
        if (f.reviewedOtherPerson()) return new Verdict(Bucket.DORMANT, "REVIEWED_OTHER_PERSON");
        // 客がこの後にもう一度読ませた＝新しい写しが既に在る。この写しは役目を終えている
        if (f.customerHasCopy() && f.customerCopyNewer()) return new Verdict(Bucket.DORMANT, "SUPERSEDED");
        if (!StrandedIntake.canHandOver(false, f.sessionStatus(), f.sessionCustomerId(), f.ocrDone())) {
            return new Verdict(Bucket.NEEDS_HUMAN,
                    StrandedIntake.whyNot(false, f.sessionStatus(), f.sessionCustomerId(), f.ocrDone()));
        }
        if (f.corporate()) return new Verdict(Bucket.NEEDS_HUMAN, "CORPORATE");
        if (f.shared()) return new Verdict(Bucket.NEEDS_HUMAN, "SHARED_DOCUMENT");
        if (!"SAME_NAME".equals(f.nameVerdict())) {
            return new Verdict(Bucket.NEEDS_HUMAN, f.nameVerdict() == null ? "NAME_DIFFERS" : f.nameVerdict());
        }
        if (f.customerHasCopy() && !f.oldCopyKept()) return new Verdict(Bucket.NEEDS_HUMAN, "OLD_COPY_NOT_KEPT");
        return new Verdict(Bucket.AUTO_ATTACH, f.customerHasCopy() ? "REPLACE" : "NEW");
    }

    private static Verdict classifyNoSession(Facts f) {
        if (f.rescanSibling() && f.sameIdentityAsSibling()) return new Verdict(Bucket.RESCAN_DISCARD, "RESCAN");
        if (f.plateNo() == null || f.plateNo().isBlank()) return new Verdict(Bucket.NEEDS_HUMAN, "NO_SESSION");
        return new Verdict(Bucket.NEEDS_HUMAN, f.plateHasCustomer() ? "PLATE_HAS_CUSTOMER" : "PLATE_NO_CUSTOMER");
    }

    /**
     * 写し同士が同じ人の証件か。<b>どちらかの身元鍵が取れない（読めなかった撮り直し）は同じ人とみなす</b> ——
     * 読めなかった札こそ撮り直しの典型で、そこを人へ回すと捨て札が一覧に残り続ける。
     */
    public static boolean sameIdentity(String keyA, String keyB) {
        if (keyA == null || keyB == null) return true;
        return keyA.equals(keyB);
    }
}
