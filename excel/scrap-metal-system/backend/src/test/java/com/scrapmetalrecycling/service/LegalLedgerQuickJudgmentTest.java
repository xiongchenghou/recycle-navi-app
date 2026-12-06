package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.LedgerLawJudgment;
import org.junit.jupiter.api.Test;
import java.util.HashMap;
import java.util.Map;
import static org.assertj.core.api.Assertions.assertThat;

/** PDF・CSV・Excelが共用する出口で、取引署名をquickの本人確認へ昇格しない。 */
class LegalLedgerQuickJudgmentTest {
    Map<String,Object> row() {
        var row=new HashMap<String,Object>();row.put("total_amount",10000L);row.put("item_summary","鉄");
        row.put("counterparty_kind","CORPORATE");row.put("counter_signed",true);row.put("counter_quick",true);
        row.put("id_doc_expiry_state","VALID");row.put("antique_check_method","DECLARATION_AND_SIGNATURE");return row;
    }
    @Test void quickSignatureAndLegacyIdCannotBeVerification() {
        var row=row();assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.ACTION_NEEDED);
        row.put("antique_check_method","ID_PRESENTED");assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.ACTION_NEEDED);
        row.put("antique_check_method","PC_VISIT_VERIFIED");assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.ACTION_NEEDED);
    }
    @Test void onlyDurableVerifiedFactsAllowQuickAndNonApplicableRemainsNonApplicable() {
        var row=row();row.put("quick_verified",true);
        assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.CONFIRMED);
        row.put("quick_verified",false);row.put("total_amount",9999L);
        assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.NOT_APPLICABLE);
    }
    @Test void ordinaryCorporateFourthMethodRemainsCompatible() {
        var row=row();row.put("counter_quick",false);
        assertThat(LegalLedgerPdfService.antiqueLaw(row).label()).isEqualTo(LedgerLawJudgment.CONFIRMED);
    }
}
