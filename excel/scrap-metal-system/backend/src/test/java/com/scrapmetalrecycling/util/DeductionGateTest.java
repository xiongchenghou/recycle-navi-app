package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.DeductionGate.Party;
import com.scrapmetalrecycling.util.DeductionGate.Reason;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("差し引きの釦を出すか（裁定 63-3 / 61-1 / 62-3）")
class DeductionGateTest {

    private static Party person(String name, String address) {
        return new Party(false, null, name, address);
    }

    @Test
    @DisplayName("姓だけ・住所なし ＝ 差し引きの対象")
    void theSurnameOnlyCustomerIsTheTarget() {
        assertThat(DeductionGate.reason(person("田中", null)))
                .isEqualTo(Reason.INFORMATION_MISSING);
        assertThat(DeductionGate.applies(person("田中", null))).isTrue();
    }

    @Test
    @DisplayName("氏名も住所も揃っていれば、釦はそもそも出ない")
    void aFullyDeclaredCustomerNeverSeesTheSwitch() {
        assertThat(DeductionGate.reason(person("田中 太郎", "東京都〇〇区1-2-3")))
                .isEqualTo(Reason.INFORMATION_PROVIDED);
        assertThat(DeductionGate.applies(person("田中 太郎", "東京都〇〇区1-2-3"))).isFalse();
    }

    @Test
    @DisplayName("氏名はあるが住所が空 → 対象")
    void aMissingAddressIsEnough() {
        assertThat(DeductionGate.applies(person("田中 太郎", "   "))).isTrue();
    }

    @Test
    @DisplayName("住所はあるが姓だけ → 対象")
    void aSurnameOnlyNameIsEnough() {
        assertThat(DeductionGate.applies(person("田中", "東京都〇〇区1-2-3"))).isTrue();
    }

    @Test
    @DisplayName("🔴 電話が無いことは理由にならない（裁定 61-1: 税務で説明が立たない）")
    void aMissingPhoneIsNotAReason() {
        // Party に電話が無いこと自体が釘 —— 判定に電話を持ち込めない形にしてある
        assertThat(Party.class.getRecordComponents())
                .extracting(java.lang.reflect.RecordComponent::getName)
                .doesNotContain("phone", "tel", "phoneNumber");
    }

    @Test
    @DisplayName("🔴 こちらが売る相手（買家）は仕入ですらないので外れる")
    void salesPartnersAreOutOfScope() {
        Party buyer = new Party(true, null, "大西", null);
        assertThat(DeductionGate.reason(buyer)).isEqualTo(Reason.SALES_PARTNER);
        assertThat(DeductionGate.applies(buyer)).isFalse();
    }

    @Test
    @DisplayName("🔴 登録番号を持つ相手は、氏名も住所も無くても外れる（適格請求書が出る）")
    void anInvoiceRegistrationExemptsEvenWithNothingElse() {
        Party corp = new Party(false, "T1234567890123", "〇〇", null);
        assertThat(DeductionGate.reason(corp)).isEqualTo(Reason.HAS_INVOICE_REGISTRATION);
        assertThat(DeductionGate.applies(corp)).isFalse();
    }

    @Test
    @DisplayName("買家の判定が登録番号より先（売る相手はそもそも仕入の話ではない）")
    void beingASalesPartnerIsCheckedFirst() {
        assertThat(DeductionGate.reason(new Party(true, "T1234567890123", "大西", null)))
                .isEqualTo(Reason.SALES_PARTNER);
    }

    @Test
    @DisplayName("相手が判らない伝票では釦を出さない（勝手に引かない）")
    void anUnknownPartyIsLeftAlone() {
        assertThat(DeductionGate.applies(null)).isFalse();
    }

    @ParameterizedTest(name = "\"{0}\" はフルネームではない")
    @ValueSource(strings = {"田中", "小林", "李", "山口"})
    @DisplayName("姓だけの形（本番 9,017 人中 7,125 人がこれ）")
    void surnameOnlyShapes(String name) {
        assertThat(DeductionGate.hasFullName(name)).isFalse();
    }

    @ParameterizedTest(name = "\"{0}\" はフルネーム")
    @CsvSource({
            "'田中 太郎'",       // 半角空白
            "'田中　太郎'",      // 全角空白
            "'佐々木健太郎'",    // 空白は無いが 4 文字以上
            "'JOHN SMITH'",
    })
    void fullNameShapes(String name) {
        assertThat(DeductionGate.hasFullName(name)).isTrue();
    }

    @Test
    @DisplayName("空・空白だけの氏名はフルネームではない")
    void blankIsNotAName() {
        assertThat(DeductionGate.hasFullName(null)).isFalse();
        assertThat(DeductionGate.hasFullName("   ")).isFalse();
        assertThat(DeductionGate.hasFullName("")).isFalse();
    }
}
