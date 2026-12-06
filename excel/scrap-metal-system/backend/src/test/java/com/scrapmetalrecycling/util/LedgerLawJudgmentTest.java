package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.LedgerLawJudgment.Verdict;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static com.scrapmetalrecycling.util.LedgerLawJudgment.ACTION_NEEDED;
import static com.scrapmetalrecycling.util.LedgerLawJudgment.CONFIRMED;
import static com.scrapmetalrecycling.util.LedgerLawJudgment.NOT_APPLICABLE;
import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("台帳の法令判定（大王 2026-09-27 11:2x）")
class LedgerLawJudgmentTest {

    private static Verdict antique(long amount, String items, String method, String expiry, boolean signed,
                                   boolean corporate, String occupation, Integer age) {
        return LedgerLawJudgment.antiqueLaw(amount, items, method, expiry, signed, corporate, occupation, age, false);
    }

    @Test
    @DisplayName("大王 11-06: 販売の行は「売却」とだけ書く。対象とも対象外とも言わず、赤にしない")
    void saleRowSaysOnlySale() {
        assertThat(LedgerLawJudgment.saleRow()).isEqualTo(new Verdict("売却", ""));
        assertThat(LedgerLawJudgment.saleRow().alarming()).isFalse();
    }

    @Test
    @DisplayName("販売かどうかは紙・CSV・Excel が通る antiqueLaw が決める。種別が空の行（伝票削除済）は買取として判定する")
    void antiqueLawReadsTheSlipType() {
        java.util.Map<String, Object> row = new java.util.HashMap<>();
        row.put("total_amount", 50_000L);
        row.put("item_summary", "鉄");
        row.put("id_doc_expiry_state", "NONE");
        assertThat(com.scrapmetalrecycling.service.LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(ACTION_NEEDED);
        row.put("slip_type", "PURCHASE");
        assertThat(com.scrapmetalrecycling.service.LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(ACTION_NEEDED);
        row.put("slip_type", "SALE");
        assertThat(com.scrapmetalrecycling.service.LegalLedgerPdfService.antiqueLaw(row)).isEqualTo(LedgerLawJudgment.saleRow());
    }

    /** Q-21（大王 2026-10-07「その場合は確認済みとして扱う」）: 司機直接署名と skip-id の署名のみは別の判定 */
    @Test
    @DisplayName("司機直接署名（旧写し再利用・署名のみ）は確認済み。申告・年齢が無くても要対応にしない")
    void reusedFrontSignatureOnlyIsConfirmedWithoutDeclaration() {
        assertThat(antique(50_000, "鉄", "REUSED_FRONT_SIGNATURE_ONLY", "NONE", true, true, null, null))
                .isEqualTo(new Verdict(CONFIRMED, "旧写し再利用・署名のみ"));
        assertThat(antique(50_000, "鉄", "REUSED_FRONT_SIGNATURE_ONLY", "EXPIRED", true, false, null, null).label())
                .isEqualTo(CONFIRMED);
    }

    @Test
    @DisplayName("直接署名でも署名が無ければ確認済みにしない")
    void reusedFrontWithoutSignatureNeedsAction() {
        assertThat(antique(50_000, "鉄", "REUSED_FRONT_SIGNATURE_ONLY", "NONE", false, true, null, null).label())
                .isEqualTo(ACTION_NEEDED);
    }

    @Test
    @DisplayName("🔴 skip-id の署名のみ（SIGNATURE_ONLY）は従来の裁定どおり要対応。直接署名と判定を共用しない")
    void signatureOnlyOfSkipIdStaysActionNeeded() {
        assertThat(antique(50_000, "鉄", "SIGNATURE_ONLY", "NONE", true, true, null, null).label()).isEqualTo(ACTION_NEEDED);
        assertThat(antique(50_000, "鉄", "SIGNATURE_ONLY", "NONE", true, false, null, 40).label()).isEqualTo(ACTION_NEEDED);
    }

    @Test
    @DisplayName("既存の申告＋署名の判定は変わらない（年齢なしの個人は要対応のまま）")
    void declarationAndSignatureUnchanged() {
        assertThat(antique(50_000, "鉄", "DECLARATION_AND_SIGNATURE", "NONE", true, false, null, null).label()).isEqualTo(ACTION_NEEDED);
        assertThat(antique(50_000, "鉄", "DECLARATION_AND_SIGNATURE", "NONE", true, false, null, 40).label()).isEqualTo(CONFIRMED);
    }

    @Test
    @DisplayName("金属盗対策法: 銅が無ければ対象外・提示＋有効で確認済・期限切れ／読めない／既往写し／記録なしは要対応")
    void theftLaw() {
        assertThat(LedgerLawJudgment.theftLaw(false, null, "NONE", false).label()).isEqualTo(NOT_APPLICABLE);
        assertThat(LedgerLawJudgment.theftLaw(true, "PRESENTED", "VALID", false).label()).isEqualTo(CONFIRMED);
        assertThat(LedgerLawJudgment.theftLaw(true, "PRESENTED", "EXPIRED", false))
                .isEqualTo(new Verdict(ACTION_NEEDED, "証明書の期限切れ（無効）"));
        assertThat(LedgerLawJudgment.theftLaw(true, "PRESENTED", "UNKNOWN", false).label()).isEqualTo(ACTION_NEEDED);
        assertThat(LedgerLawJudgment.theftLaw(true, "PRIOR_COPY_NO_PRESENTATION_TODAY", "VALID", false).label())
                .isEqualTo(ACTION_NEEDED);
        assertThat(LedgerLawJudgment.theftLaw(true, null, "NONE", true))
                .isEqualTo(new Verdict(ACTION_NEEDED, "Excel経由・記録なし"));
    }

    @Test
    @DisplayName("🔴 裁定 1: 鉄・アルミのくずでも 1 万円以上は古物営業法の対象。1 万円未満は対象外")
    void ironOverTenThousandIsInScope() {
        assertThat(antique(10_000, "鉄くず 400kg", null, "NONE", false, false, null, null).label()).isEqualTo(ACTION_NEEDED);
        assertThat(antique(9_999, "鉄くず 390kg", null, "NONE", false, false, null, null))
                .isEqualTo(new Verdict(NOT_APPLICABLE, "1万円未満"));
    }

    @Test
    @DisplayName("施行規則 16 条: 電線等は 1 万円未満でも対象")
    void wiresAreAlwaysInScope() {
        assertThat(antique(3_000, "雑線 8kg", "ID_PRESENTED", "VALID", false, false, null, null))
                .isEqualTo(new Verdict(CONFIRMED, "電線等・証明書提示"));
        assertThat(antique(3_000, "エアコン室外機 1台", null, "NONE", false, false, null, null).label()).isEqualTo(ACTION_NEEDED);
    }

    @Test
    @DisplayName("🔴 裁定 3: 期限切れの証明書＋同じ便の署名（④が揃う）→ 古物は確認済・金属盗は要対応（2 列は各自）")
    void expiredIdWithSignature() {
        assertThat(antique(20_000, "銅 10kg", "ID_PRESENTED", "EXPIRED", true, false, "会社員", 45))
                .isEqualTo(new Verdict(CONFIRMED, "証明書期限外・申告＋署名（④）"));
        assertThat(LedgerLawJudgment.theftLaw(true, "PRESENTED", "EXPIRED", false).label()).isEqualTo(ACTION_NEEDED);
        // 🔴 裁定 09-27「期限切れ＋署名は古物営業法で要対応にしない」: 職業が空でも確認済（09-29）
        assertThat(antique(20_000, "銅 10kg", "ID_PRESENTED", "EXPIRED", true, false, null, 45))
                .isEqualTo(new Verdict(CONFIRMED, "証明書期限外・申告＋署名（④）"));
        // 署名が無ければ古物も要対応
        assertThat(antique(20_000, "銅 10kg", "ID_PRESENTED", "EXPIRED", false, false, "会社員", 45))
                .isEqualTo(new Verdict(ACTION_NEEDED, "証明書の期限切れ・署名なし"));
    }

    @Test
    @DisplayName("④ は年齢が揃えば確認済。職業は聞かないので空でも欠項にしない（大王 2026-09-29）。法人は署名で足りる")
    void fourthMethodNeedsAgeNotOccupation() {
        assertThat(antique(20_000, "鉄くず", "DECLARATION_AND_SIGNATURE", "NONE", true, false, "会社員", 45).label())
                .isEqualTo(CONFIRMED);
        assertThat(antique(20_000, "鉄くず", "DECLARATION_AND_SIGNATURE", "NONE", true, false, null, 45).label())
                .as("職業が空でも確認済").isEqualTo(CONFIRMED);
        assertThat(antique(20_000, "鉄くず", "DECLARATION_AND_SIGNATURE", "NONE", true, false, null, null))
                .isEqualTo(new Verdict(ACTION_NEEDED, "申告＋署名・年齢なし"));
        assertThat(antique(20_000, "鉄くず", "DECLARATION_AND_SIGNATURE", "NONE", true, true, null, null).label())
                .isEqualTo(CONFIRMED);
    }

    @Test
    @DisplayName("記録が無い便は要対応（Excel 経由はそう書く）")
    void noRecord() {
        assertThat(LedgerLawJudgment.antiqueLaw(20_000, "鉄くず", null, "NONE", false, false, null, null, true))
                .isEqualTo(new Verdict(ACTION_NEEDED, "Excel経由・記録なし"));
    }
}
