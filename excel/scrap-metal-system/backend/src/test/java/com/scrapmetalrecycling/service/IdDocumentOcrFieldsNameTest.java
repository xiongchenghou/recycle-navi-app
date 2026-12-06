package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("OcrFields は氏名に枠線・生年月日を持てない（どのエンジンの返りも同じ・2026-10-27）")
class IdDocumentOcrFieldsNameTest {

    @Test
    void cleanedOnConstruction() {
        var fields = new IdDocumentOcrClient.OcrFields("|SAMPLE TARO 平成07年02月01日生", null, "1995-02-01",
                null, null, "DRIVERS_LICENSE", true, null, null, null, null);
        assertThat(fields.name()).isEqualTo("SAMPLE TARO");
        assertThat(fields.birthDate()).isEqualTo("1995-02-01");
    }
}
