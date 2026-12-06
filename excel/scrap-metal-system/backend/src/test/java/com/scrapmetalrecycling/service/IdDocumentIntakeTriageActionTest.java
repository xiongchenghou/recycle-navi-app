package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.Action;
import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.Classified;
import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.TriageRow;
import com.scrapmetalrecycling.util.IntakeTriage;
import com.scrapmetalrecycling.util.IntakeTriage.Bucket;
import com.scrapmetalrecycling.util.IntakeTriage.Verdict;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** 夜の整理が「今夜やること」の時刻の門（{@link IdDocumentIntakeTriageService#actionFor}） */
class IdDocumentIntakeTriageActionTest {

    private static final LocalDateTime NOW = LocalDateTime.of(2030, 1, 1, 3, 40);

    private static Classified dormant(String reason, LocalDateTime createdAt) {
        TriageRow row = new TriageRow(1L, "1234", "FRONT", null, null, null, createdAt, null, reason, null, null);
        return new Classified(row, new Verdict(Bucket.DORMANT, reason));
    }

    @Test
    @DisplayName("保存期間を過ぎた取消・テストの写しは消す")
    void oldDormantIsPurged() {
        LocalDateTime old = NOW.minusYears(CustomerService.ID_DOCUMENT_RETENTION_YEARS).minusDays(1);
        assertThat(IdDocumentIntakeTriageService.actionFor(dormant("TEST", old), NOW)).isEqualTo(Action.PURGE);
    }

    @Test
    @DisplayName("🔴 伝票が指している写しは、古くても夜の整理で消しに行かない（伝票の側の保存に従う）")
    void ledgerKeptIsNeverPurged() {
        LocalDateTime old = NOW.minusYears(CustomerService.ID_DOCUMENT_RETENTION_YEARS).minusDays(1);
        assertThat(IdDocumentIntakeTriageService.actionFor(dormant(IntakeTriage.KEPT_BY_LEDGER, old), NOW))
                .isEqualTo(Action.NONE);
    }
}
