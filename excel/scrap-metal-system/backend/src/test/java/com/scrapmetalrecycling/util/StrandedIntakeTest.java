package com.scrapmetalrecycling.util;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 宙に浮いた写しを拾い直してよいかの判断。
 *
 * <p>本番実測（2026-09-18）が土台: 宙に浮いた 19 件のうち客が決まっているのは 9 件、
 * そのうち<b>接客が完了しているのは 6 件</b>で、残り 3 件は取消・期限切れだった。
 * <b>この 3 件を拾うと、起きなかった取引の法定記録が出来る。</b></p>
 */
@DisplayName("宙に浮いた預かりを顧客へ渡してよいか")
class StrandedIntakeTest {

    @Test
    @DisplayName("完了した接客・客が決まっている・読み取り済 → 渡してよい")
    void canHandOverWhenEverythingIsSettled() {
        assertThat(StrandedIntake.canHandOver(false, "COMPLETED", 42L, true)).isTrue();
        assertThat(StrandedIntake.whyNot(false, "COMPLETED", 42L, true)).isNull();
    }

    @Test
    @DisplayName("🔴 取消・期限切れの接客には渡さない（起きなかった取引の記録を作らない）")
    void neverHandOverForCancelledOrExpiredSessions() {
        // 本番に実在した形: 客は決まっていて読み取りも終わっているが、接客は流れた
        assertThat(StrandedIntake.canHandOver(false, "CANCELLED", 42L, true)).isFalse();
        assertThat(StrandedIntake.canHandOver(false, "EXPIRED", 42L, true)).isFalse();
        assertThat(StrandedIntake.whyNot(false, "CANCELLED", 42L, true)).isEqualTo("SESSION_CANCELLED");
        assertThat(StrandedIntake.whyNot(false, "EXPIRED", 42L, true)).isEqualTo("SESSION_EXPIRED");
    }

    @Test
    @DisplayName("🔴 客が決まっていない預かりは渡さない（車号だけでは誰の物か決まらない）")
    void neverHandOverWithoutCustomer() {
        assertThat(StrandedIntake.canHandOver(false, "COMPLETED", null, true)).isFalse();
        assertThat(StrandedIntake.whyNot(false, "COMPLETED", null, true)).isEqualTo("NO_CUSTOMER");
    }

    @Test
    @DisplayName("受付そのものが見つからない写しも渡さない")
    void neverHandOverWithoutSession() {
        assertThat(StrandedIntake.canHandOver(false, null, 42L, true)).isFalse();
        assertThat(StrandedIntake.whyNot(false, null, 42L, true)).isEqualTo("NO_SESSION");
    }

    @Test
    @DisplayName("読み取りが終わっていない写しは渡さない（氏名も期限も空のまま台帳に載る）")
    void neverHandOverBeforeOcrFinished() {
        assertThat(StrandedIntake.canHandOver(false, "COMPLETED", 42L, false)).isFalse();
        assertThat(StrandedIntake.whyNot(false, "COMPLETED", 42L, false)).isEqualTo("OCR_NOT_DONE");
    }

    @Test
    @DisplayName("既に渡っている写しは二度渡さない")
    void neverHandOverTwice() {
        assertThat(StrandedIntake.canHandOver(true, "COMPLETED", 42L, true)).isFalse();
        assertThat(StrandedIntake.whyNot(true, "COMPLETED", 42L, true)).isEqualTo("ALREADY_ATTACHED");
    }

    @Test
    @DisplayName("🔴 理由は必ず言える —— 黙って除外しない")
    void alwaysExplainsWhyNot() {
        // canHandOver が false のとき whyNot は必ず非 null（画面がそれを出せる）
        Object[][] cases = {
                {true,  "COMPLETED", 42L,  true},
                {false, "CANCELLED", 42L,  true},
                {false, "COMPLETED", null, true},
                {false, null,        42L,  true},
                {false, "COMPLETED", 42L,  false},
        };
        for (Object[] c : cases) {
            boolean attached = (boolean) c[0];
            String status = (String) c[1];
            Long customer = (Long) c[2];
            boolean ocr = (boolean) c[3];
            assertThat(StrandedIntake.canHandOver(attached, status, customer, ocr)).isFalse();
            assertThat(StrandedIntake.whyNot(attached, status, customer, ocr))
                    .as("理由が言えない組み合わせ: %s", java.util.Arrays.toString(c))
                    .isNotNull();
        }
    }

    /* ═══ ADMIN の押し切り（大王裁定 2026-09-18・V110） ═══ */

    /** 門を通る長さの理由書。中身の良し悪しは機械には判らない */
    private static final String REASON = "接客条を誤って取り消したが、現金は実際に支払い済み";

    @Test
    @DisplayName("取消・期限切れ・受付なし は、ADMIN が理由書を書けば押し切れる")
    void adminCanOverrideCancelledSessions() {
        assertThat(StrandedIntake.canOverride(false, "CANCELLED", 42L, true)).isTrue();
        assertThat(StrandedIntake.canOverride(false, "EXPIRED", 42L, true)).isTrue();
        assertThat(StrandedIntake.canOverride(false, null, 42L, true)).isTrue();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, REASON)).isTrue();
    }

    @Test
    @DisplayName("🔴 取消かつ読み取り未了は、理由書があっても通さない（whyNot の短絡に隠れる形）")
    void overrideDoesNotSmuggleUnreadIntakes() {
        // whyNot はこの組み合わせに SESSION_CANCELLED しか返さない ——
        // 理由コードで判断していたら、読み取り未了のまま渡ってしまう
        assertThat(StrandedIntake.whyNot(false, "CANCELLED", 42L, false))
                .isEqualTo("SESSION_CANCELLED");
        assertThat(StrandedIntake.canOverride(false, "CANCELLED", 42L, false)).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, false, REASON))
                .isFalse();
    }

    @Test
    @DisplayName("🔴 宛先が無い・既に渡っている は、理由書でも通さない")
    void overrideCannotInventADestination() {
        assertThat(StrandedIntake.canOverride(false, "CANCELLED", null, true)).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", null, true, REASON))
                .isFalse();
        assertThat(StrandedIntake.canOverride(true, "CANCELLED", 42L, true)).isFalse();
        assertThat(StrandedIntake.canForceHandOver(true, "CANCELLED", 42L, true, REASON)).isFalse();
    }

    @Test
    @DisplayName("空欄・短すぎる理由書は受け付けない")
    void rejectsEmptyOrTooShortReason() {
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, null)).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, "")).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, "   ")).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, "取消ミス"))
                .isFalse();
        // 空白で水増ししても通らない
        String padded = "短い" + " ".repeat(40);
        assertThat(padded.length()).isGreaterThan(StrandedIntake.REASON_MIN_LENGTH);
        assertThat(StrandedIntake.canForceHandOver(false, "CANCELLED", 42L, true, padded)).isFalse();
    }

    @Test
    @DisplayName("普通に拾える行に押し切りボタンは出さない")
    void noOverrideWhenItAlreadyPasses() {
        assertThat(StrandedIntake.canHandOver(false, "COMPLETED", 42L, true)).isTrue();
        assertThat(StrandedIntake.canOverride(false, "COMPLETED", 42L, true)).isFalse();
        assertThat(StrandedIntake.canForceHandOver(false, "COMPLETED", 42L, true, REASON))
                .isFalse();
    }

    /* ═══ 同じ証件が複数の客に跨っていないか（2026-09-19 の本番事故から） ═══ */

    @Test
    @DisplayName("🔴 本番に実在した氏名の揺れを、全部同じ人として畳む")
    void foldsTheRealWorldSpacingVariants() {
        // 2026-09-19 の本番データに、この 5 通りの空白の入り方が**同一人物として**並んでいた（氏名は架空に置換）
        String[] asSeenInProduction = {
                "試 験 太 郎", "試験太郎", "試験 太郎", "試験\u3000太郎", "試験太 郎",
        };
        String first = StrandedIntake.identityKey(null, asSeenInProduction[0], "1975-01-01");
        assertThat(first).isNotNull();
        for (String variant : asSeenInProduction) {
            assertThat(StrandedIntake.identityKey(null, variant, "1975-01-01"))
                    .as("空白の入り方が違うだけで別人になっている: %s", variant)
                    .isEqualTo(first);
        }
    }

    @Test
    @DisplayName("証明書番号が在れば、それを鍵にする（氏名が化けても当たる）")
    void prefersTheDocumentNumber() {
        // 本番の偽人 2 件は、氏名も住所も化けたのに**番号は正しかった**
        String real = StrandedIntake.identityKey("123456789012", "試験 太郎", "1975-01-01");
        String fake = StrandedIntake.identityKey("123456789012", "鏡 邦章", "1975-01-01");
        assertThat(fake).isEqualTo(real);
    }

    @Test
    @DisplayName("🔴 番号が無くても、氏名＋生年月日で当たる（マイナンバーは番号を捨てている）")
    void fallsBackToNameAndBirthDate() {
        // マイナンバーカードの便は番号法により docNo が意図的に null
        assertThat(StrandedIntake.identityKey(null, "試験 太郎", "1975-01-01"))
                .isEqualTo(StrandedIntake.identityKey(null, "試験太郎", "1975-01-01"));
    }

    @Test
    @DisplayName("🔴 氏名だけ・生年月日だけでは人を決めない（同姓は幾らでも居る）")
    void neverIdentifiesFromNameAlone() {
        assertThat(StrandedIntake.identityKey(null, "小林", null)).isNull();
        assertThat(StrandedIntake.identityKey(null, null, "1975-01-01")).isNull();
        assertThat(StrandedIntake.identityKey(null, null, null)).isNull();
        assertThat(StrandedIntake.identityKey("  ", "  ", "  ")).isNull();
    }

    @Test
    @DisplayName("🔴 2 人以上の客にぶら下がっていたら跨いでいる")
    void detectsSharingAcrossCustomers() {
        assertThat(StrandedIntake.sharedAcrossCustomers(List.of(1L, 2L))).isTrue();
        assertThat(StrandedIntake.sharedAcrossCustomers(List.of(1L, 1L, 1L))).isFalse();
        assertThat(StrandedIntake.sharedAcrossCustomers(List.of(1L))).isFalse();
        assertThat(StrandedIntake.sharedAcrossCustomers(List.of())).isFalse();
        assertThat(StrandedIntake.sharedAcrossCustomers(null)).isFalse();
    }

    @Test
    @DisplayName("客が未定（null）は数に入れない —— 宛先が無い物は「跨いでいる」ではない")
    void unassignedCustomersDoNotCount() {
        assertThat(StrandedIntake.sharedAcrossCustomers(java.util.Arrays.asList(1L, null, null)))
                .isFalse();
        assertThat(StrandedIntake.sharedAcrossCustomers(java.util.Arrays.asList(null, null)))
                .isFalse();
        assertThat(StrandedIntake.sharedAcrossCustomers(java.util.Arrays.asList(1L, null, 2L)))
                .isTrue();
    }

    @Test
    @DisplayName("🔴 跨いでいる写しは、理由書が無ければ渡せない（本当の防線はここ）")
    void blocksSharedDocumentsWithoutAReason() {
        assertThat(StrandedIntake.mayHandOverShared(true, null)).isFalse();
        assertThat(StrandedIntake.mayHandOverShared(true, "")).isFalse();
        assertThat(StrandedIntake.mayHandOverShared(true, "テスト")).isFalse();
        assertThat(StrandedIntake.mayHandOverShared(true, "   ".repeat(20))).isFalse();
    }

    @Test
    @DisplayName("理由書を書けば越えられる（拦ったら出口を出す）")
    void allowsSharedDocumentsWithAWrittenReason() {
        assertThat(StrandedIntake.mayHandOverShared(
                true, "本人に確認済み。前回の読み取りが別人の物と混ざっていた")).isTrue();
    }

    @Test
    @DisplayName("跨いでいない写しには、そもそも関係しない")
    void doesNotTouchCleanRows() {
        assertThat(StrandedIntake.mayHandOverShared(false, null)).isTrue();
        assertThat(StrandedIntake.mayHandOverShared(false, "")).isTrue();
    }
}
