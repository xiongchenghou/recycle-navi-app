package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("法定台帳の住所の口径（大王 2026-09-27 10:4x）")
class LedgerAddressRuleTest {

    private static final String DECLARED = "申告の住所";
    private static final String INTAKE = "預かり証明書の読み";
    private static final String MASTER = "主档の住所";
    private static final String STORED = "手元の証明書の住所";

    @Test
    @DisplayName("証明書を読めた便: 客が確かめた住所 → 預かりの読み（主档より勝つ）")
    void idReadVisit() {
        assertThat(LedgerAddressRule.resolve(false, true, true, DECLARED, INTAKE, MASTER, STORED)).isEqualTo(DECLARED);
        assertThat(LedgerAddressRule.resolve(false, true, true, " ", INTAKE, MASTER, STORED)).isEqualTo(INTAKE);
        assertThat(LedgerAddressRule.resolve(false, true, true, null, null, MASTER, STORED)).isEqualTo(MASTER);
    }

    @Test
    @DisplayName("第④種: 申告の住所。預かりの読みは使わない（証明書が無い便なので）")
    void fourthMethod() {
        assertThat(LedgerAddressRule.resolve(false, true, false, DECLARED, INTAKE, MASTER, STORED)).isEqualTo(DECLARED);
        assertThat(LedgerAddressRule.resolve(false, true, false, null, INTAKE, MASTER, STORED)).isEqualTo(MASTER);
    }

    @Test
    @DisplayName("受付の無い便: 主档 → 手元の証明書")
    void noVisit() {
        assertThat(LedgerAddressRule.resolve(false, false, false, DECLARED, INTAKE, MASTER, STORED)).isEqualTo(MASTER);
        assertThat(LedgerAddressRule.resolve(false, false, false, null, null, "", STORED)).isEqualTo(STORED);
        assertThat(LedgerAddressRule.resolve(false, false, false, null, null, null, null)).isNull();
    }

    @Test
    @DisplayName("🔴 在留カードの「未定（届出後裏面に記載）」は住所ではない: 分かっている住所があればそちらを載せる")
    void undeterminedIsNotAnAddress() {
        for (String none : new String[]{"未定（届出後裏面に記載）", "未定(届出後裏面に記載)", "　未定", "届出後、裏面に記載"}) {
            assertThat(LedgerAddressRule.resolve(false, true, true, none, none, MASTER, STORED)).as(none).isEqualTo(MASTER);
            assertThat(LedgerAddressRule.resolve(false, true, true, none, INTAKE, MASTER, STORED)).isEqualTo(INTAKE);
            assertThat(LedgerAddressRule.resolve(false, false, false, null, null, none, STORED)).isEqualTo(STORED);
            assertThat(LedgerAddressRule.resolve(false, true, true, none, none, null, none)).isNull();
        }
    }

    @Test
    @DisplayName("法人: 本店所在地（主档）→ 無ければ受付の申告。証明書は使わない")
    void corporate() {
        assertThat(LedgerAddressRule.resolve(true, true, true, DECLARED, INTAKE, MASTER, STORED)).isEqualTo(MASTER);
        assertThat(LedgerAddressRule.resolve(true, true, true, DECLARED, INTAKE, null, STORED)).isEqualTo(DECLARED);
        assertThat(LedgerAddressRule.resolve(true, false, false, DECLARED, INTAKE, null, STORED)).isNull();
    }
}
