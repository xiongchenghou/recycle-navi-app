package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 開単軌跡の「秘密の欄」判定。🔴 PIN / パスワード / ワンタイムコードは 1 字も記録しない。
 * pin は<b>語として</b>だけ当てる（shipping・mapping・typing の「pin」で普通の欄まで落とさない）。
 */
@DisplayName("開単軌跡: 秘密の欄の判定（部分一致の語と、語として当てる pin）")
class PcTraceSecretFieldsTest {

    @Test
    @DisplayName("語の一覧は 1 か所の定数（前端の写しとの突き合わせ用）")
    void wordListsArePinned() {
        assertThat(PcTraceSecretFields.SUBSTRING_WORDS).containsExactly("password", "passcode", "one-time-code");
        assertThat(PcTraceSecretFields.TOKEN_WORDS).containsExactly("pin");
    }

    @Test
    @DisplayName("秘密として弾く: password・passcode・one-time-code（部分一致・大小無視）と、語としての pin")
    void secretNames() {
        List<String> secrets = List.of(
                "pin", "PIN", "pinCode", "operator_pin", "operatorPIN", "PINCode", "pin-code", "input[name=pin]",
                "loginPassword", "PASSWORD", "newPasswordConfirm", "passcode", "myPassCode",
                "input[autocomplete=one-time-code]", "One-Time-Code");
        for (String s : secrets) {
            assertThat(PcTraceSecretFields.isSecret(s, null)).as("field=" + s).isTrue();
            assertThat(PcTraceSecretFields.isSecret(null, s)).as("target=" + s).isTrue();
        }
    }

    @Test
    @DisplayName("普通の欄は弾かない: pin を含むだけの語（shipping・mapping・typing・pinyin・spinner）")
    void ordinaryNames() {
        List<String> ordinary = List.of(
                "shipping", "mapping", "typing", "pinyin", "spinner", "shippingMethod", "mappingRule",
                "customerName", "plateNo", "remarks", "input[name=remarks]", "button.pinned", "pinned");
        for (String s : ordinary) {
            assertThat(PcTraceSecretFields.isSecret(s, null)).as("field=" + s).isFalse();
            assertThat(PcTraceSecretFields.isSecret(null, s)).as("target=" + s).isFalse();
        }
        assertThat(PcTraceSecretFields.isSecret(null, null)).isFalse();
        assertThat(PcTraceSecretFields.isSecret("", "")).isFalse();
    }

    @Test
    @DisplayName("field か target のどちらか一方が秘密なら秘密")
    void eitherSideIsEnough() {
        assertThat(PcTraceSecretFields.isSecret("remarks", "input[name=pin]")).isTrue();
        assertThat(PcTraceSecretFields.isSecret("pin", "input[name=remarks]")).isTrue();
        assertThat(PcTraceSecretFields.isSecret("remarks", "input[name=remarks]")).isFalse();
    }
}
