package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CounterDocumentMatch.Probe;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class CounterIdentityServiceMissingMaterialTest {

    private final CounterIdentityService service = new CounterIdentityService(null);

    @Test
    void explainsMissingDocument() {
        var result = service.resolveDocument(null, null, false);
        assertThat(result.outcome()).isEqualTo(Outcome.AMBIGUOUS);
        assertThat(result.candidateIds()).isEmpty();
        assertThat(result.reason()).isEqualTo("証明書情報を取得できていません");
    }

    @Test
    void explainsMissingBirthDate() {
        var result = service.resolveDocument(new Probe(List.of("山田 太郎"), null,
                "神奈川県厚木市", null, null), null, false);
        assertThat(result.reason()).isEqualTo("証明書の生年月日を読み取れていません");
    }

    @Test
    void explainsMissingNameAndDocumentNumber() {
        var result = service.resolveDocument(new Probe(List.of(), LocalDate.of(1980, 1, 2),
                "神奈川県厚木市", null, null), null, false);
        assertThat(result.reason()).isEqualTo("照合に使える氏名または番号を確認できていません");
    }

    @Test
    void explainsMissingCorporateContact() {
        var result = service.resolveDocument(new Probe(List.of("山田 太郎"), LocalDate.of(1980, 1, 2),
                "神奈川県厚木市", null, null), null, true);
        assertThat(result.outcome()).isEqualTo(Outcome.AMBIGUOUS);
        assertThat(result.candidateIds()).isEmpty();
        assertThat(result.reason()).isEqualTo("会社の担当者が選ばれていません");
    }
}
