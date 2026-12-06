package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("台帳の電話欄の文字（大王 2026-11-27「两个都印」）")
class LedgerPhoneTextTest {

    @Test
    @DisplayName("法人で両方在れば「担当 … ／ 会社 …」")
    void both() {
        assertThat(LedgerPhoneText.of("090-1111-2222", "046-000-1111"))
                .isEqualTo("担当 090-1111-2222 ／ 会社 046-000-1111");
    }

    @Test
    @DisplayName("会社だけなら「会社 …」と名乗る（担当者の電話に見せない）")
    void companyOnly() {
        assertThat(LedgerPhoneText.of(null, "046-000-1111")).isEqualTo("会社 046-000-1111");
        assertThat(LedgerPhoneText.of("  ", "046-000-1111")).isEqualTo("会社 046-000-1111");
    }

    @Test
    @DisplayName("本人だけ（個人の行・会社電話の無い法人）は今までどおり番号だけ")
    void ownOnly() {
        assertThat(LedgerPhoneText.of("090-1111-2222", null)).isEqualTo("090-1111-2222");
    }

    @Test
    @DisplayName("どちらも無ければ null（呼ぶ側が「未取得」・空欄にする）")
    void none() {
        assertThat(LedgerPhoneText.of(null, "")).isNull();
    }
}
