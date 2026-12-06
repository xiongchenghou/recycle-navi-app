package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.IntakeTriage.Bucket;
import com.scrapmetalrecycling.util.IntakeTriage.Facts;
import com.scrapmetalrecycling.util.IntakeTriage.Verdict;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 預かりの振り分け（大王 2026-10-30・D 草稿 v1）。
 * 🔴 守りたいのは「機械が挂ける・消す」側へ入る条件の狭さ —— 1 つ緩めると別人の写しが挂かるか、取引の証拠が消える。
 */
class IntakeTriageTest {

    /** 自動で挂けてよい形（完了・客あり・読了・同名・個人・跨ぎなし・客に写し無し） */
    private static Facts completedOk() {
        return new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
    }

    /** 受付なし・車号あり・主档に同じ車号なし */
    private static Facts noSession() {
        return new Facts(false, false, null, null, true, false, false, false,
                false, null, false, false, false, "4721", false, false, false);
    }

    private static Facts with(Facts f, java.util.function.UnaryOperator<Facts> op) {
        return op.apply(f);
    }

    private static Verdict v(Facts f) {
        return IntakeTriage.classify(f);
    }

    @Test
    @DisplayName("完了した受付・同名・客に写し無し → 自動で挂ける（NEW）")
    void completedNew() {
        assertThat(v(completedOk())).isEqualTo(new Verdict(Bucket.AUTO_ATTACH, "NEW"));
    }

    @Test
    @DisplayName("客に古い写しが在り、その画像が預かりに残っている → 差し替え（REPLACE）")
    void replaceWhenOldKept() {
        Facts f = with(completedOk(), x -> new Facts(x.test(), x.sessionTestMode(), x.sessionStatus(),
                x.sessionCustomerId(), x.ocrDone(), x.corporate(), x.shared(), x.usedByLedger(),
                x.reviewedOtherPerson(), x.nameVerdict(), true, false, true, x.plateNo(),
                x.rescanSibling(), x.sameIdentityAsSibling(), x.plateHasCustomer()));
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.AUTO_ATTACH, "REPLACE"));
    }

    @Test
    @DisplayName("🔴 古い写しの画像がどこにも残らないなら差し替えない（旧的留履历）")
    void oldCopyNotKeptGoesToHuman() {
        Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                false, "SAME_NAME", true, false, false, "1234", false, false, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "OLD_COPY_NOT_KEPT"));
    }

    @Test
    @DisplayName("客にこの後の新しい写しが在る → 役目を終えた写し（出さない）")
    void superseded() {
        Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                false, "SAME_NAME", true, true, false, "1234", false, false, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.DORMANT, "SUPERSEDED"));
    }

    @Test
    @DisplayName("🔴 名前が違う・姓だけ・同名の別档案は人へ（代理・家族かもしれない）")
    void nameNotSameGoesToHuman() {
        for (String verdict : new String[]{"NAME_DIFFERS", "SURNAME_ONLY", "DUPLICATE_NAME"}) {
            Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                    false, verdict, false, false, false, "1234", false, false, true);
            assertThat(v(f)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, verdict));
        }
        Facts unknown = new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                false, null, false, false, false, "1234", false, false, true);
        assertThat(v(unknown).bucket()).isEqualTo(Bucket.NEEDS_HUMAN);
    }

    @Test
    @DisplayName("🔴 法人・証件の跨ぎ・読み取り未了・客未定は自動で挂けない")
    void guardsForAutoAttach() {
        Facts corporate = new Facts(false, false, "COMPLETED", 7L, true, true, false, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        Facts shared = new Facts(false, false, "COMPLETED", 7L, true, false, true, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        Facts ocrPending = new Facts(false, false, "COMPLETED", 7L, false, false, false, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        Facts noCustomer = new Facts(false, false, "COMPLETED", null, true, false, false, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        assertThat(v(corporate)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "CORPORATE"));
        assertThat(v(shared)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "SHARED_DOCUMENT"));
        assertThat(v(ocrPending)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "OCR_NOT_DONE"));
        assertThat(v(noCustomer)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "NO_CUSTOMER"));
    }

    @Test
    @DisplayName("別の方と判断済み → 出さない")
    void reviewedOtherPerson() {
        Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, false,
                true, "NAME_DIFFERS", false, false, false, "1234", false, false, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.DORMANT, "REVIEWED_OTHER_PERSON"));
    }

    @Test
    @DisplayName("取消・期限切れ・テストの受付 → 出さない")
    void endedAndTest() {
        Facts cancelled = new Facts(false, false, "CANCELLED", 7L, true, false, false, false,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        Facts expired = new Facts(false, false, "EXPIRED", null, true, false, false, false,
                false, null, false, false, false, "1234", false, false, true);
        Facts testSession = with(completedOk(), x -> new Facts(false, true, "COMPLETED", 7L, true, false, false,
                false, false, "SAME_NAME", false, false, false, "1234", false, false, true));
        Facts testIntake = new Facts(true, false, null, null, true, false, false, false,
                false, null, false, false, false, "4721", false, false, false);
        assertThat(v(cancelled)).isEqualTo(new Verdict(Bucket.DORMANT, "SESSION_CANCELLED"));
        assertThat(v(expired)).isEqualTo(new Verdict(Bucket.DORMANT, "SESSION_EXPIRED"));
        assertThat(v(testSession)).isEqualTo(new Verdict(Bucket.DORMANT, "TEST"));
        assertThat(v(testIntake)).isEqualTo(new Verdict(Bucket.DORMANT, "TEST"));
    }

    @Test
    @DisplayName("受付が動いている間は触らない（テストの印より先に見る）")
    void liveSessionIsInFlight() {
        for (String s : new String[]{"PENDING", "IN_PROGRESS", "SUSPENDED"}) {
            Facts f = new Facts(true, true, s, 7L, true, false, false, true,
                    false, "SAME_NAME", false, false, false, "1234", false, false, true);
            assertThat(v(f)).isEqualTo(new Verdict(Bucket.IN_FLIGHT, "SESSION_LIVE"));
        }
    }

    @Test
    @DisplayName("撮り直し：同じ車号で既に挂かった同じ人の写しが在る → 捨て札")
    void rescanDiscard() {
        Facts f = new Facts(false, false, null, null, false, false, false, false,
                false, null, false, false, false, "4721", true, true, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.RESCAN_DISCARD, "RESCAN"));
    }

    @Test
    @DisplayName("🔴 撮り直しに見えても別の人の証件なら人へ")
    void rescanOfOtherPersonGoesToHuman() {
        Facts f = new Facts(false, false, null, null, true, false, false, false,
                false, null, false, false, false, "4721", true, false, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "PLATE_HAS_CUSTOMER"));
    }

    @Test
    @DisplayName("🔴 伝票の本人確認記録が指している写しは消す側へ入れず、人にも回さない（大王 11-01）")
    void ledgerReferencedNeverDiscarded() {
        Facts rescan = new Facts(false, false, null, null, true, false, false, true,
                false, null, false, false, false, "4721", true, true, true);
        Facts cancelled = new Facts(false, false, "CANCELLED", 7L, true, false, false, true,
                false, null, false, false, false, "4721", false, false, true);
        Facts test = new Facts(true, false, null, null, true, false, false, true,
                false, null, false, false, false, "4721", false, false, true);
        Verdict kept = new Verdict(Bucket.DORMANT, IntakeTriage.KEPT_BY_LEDGER);
        assertThat(v(rescan)).isEqualTo(kept);
        assertThat(v(cancelled)).isEqualTo(kept);
        assertThat(v(test)).isEqualTo(kept);
    }

    @Test
    @DisplayName("🔴 伝票が指している写しは、名前違い・姓だけ・同名・客なし・受付なしでも頁に出さない（11-01 の 9 件）")
    void ledgerReferencedNeverNeedsHuman() {
        Verdict kept = new Verdict(Bucket.DORMANT, IntakeTriage.KEPT_BY_LEDGER);
        for (String name : new String[] {"NAME_DIFFERS", "SURNAME_ONLY", "DUPLICATE_NAME"}) {
            Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, true,
                    false, name, false, false, false, "1234", false, false, true);
            assertThat(v(f)).as(name).isEqualTo(kept);
        }
        Facts noCustomer = new Facts(false, false, "COMPLETED", null, true, false, false, true,
                false, null, false, false, false, "1234", false, false, true);
        Facts noSessionPlate = new Facts(false, false, null, null, true, false, false, true,
                false, null, false, false, false, "0", false, false, true);
        assertThat(v(noCustomer)).isEqualTo(kept);
        assertThat(v(noSessionPlate)).isEqualTo(kept);
    }

    @Test
    @DisplayName("伝票が指していても、機械が安全に挂けると判断した写しはそのまま挂ける")
    void ledgerReferencedStillAutoAttaches() {
        Facts f = new Facts(false, false, "COMPLETED", 7L, true, false, false, true,
                false, "SAME_NAME", false, false, false, "1234", false, false, true);
        assertThat(v(f)).isEqualTo(new Verdict(Bucket.AUTO_ATTACH, "NEW"));
    }

    @Test
    @DisplayName("受付なし：車号なし／同じ車号の客あり／なし で理由を分ける")
    void noSessionReasons() {
        Facts noPlate = new Facts(false, false, null, null, true, false, false, false,
                false, null, false, false, false, " ", false, false, false);
        Facts plateHit = new Facts(false, false, null, null, true, false, false, false,
                false, null, false, false, false, "4721", false, false, true);
        assertThat(v(noPlate)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "NO_SESSION"));
        assertThat(v(plateHit)).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "PLATE_HAS_CUSTOMER"));
        assertThat(v(noSession())).isEqualTo(new Verdict(Bucket.NEEDS_HUMAN, "PLATE_NO_CUSTOMER"));
    }

    @Test
    @DisplayName("身元鍵：片方が読めなければ同じ人とみなす・両方あれば一致だけ")
    void sameIdentity() {
        assertThat(IntakeTriage.sameIdentity(null, "NO:1")).isTrue();
        assertThat(IntakeTriage.sameIdentity("NO:1", null)).isTrue();
        assertThat(IntakeTriage.sameIdentity("NO:1", "NO:1")).isTrue();
        assertThat(IntakeTriage.sameIdentity("NO:1", "NO:2")).isFalse();
    }
}
