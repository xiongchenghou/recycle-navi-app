package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 振込先の語（BOARD #42・V127）。紙・台帳・CSV・本人確認書が同じ関数を通る */
class TransferAccountTest {

    @Test
    @DisplayName("支払方法＋振込先: 払った・未払・月結を振込で払った・現金")
    void paymentLabelWithTransferAccount() {
        String acct = "架空銀行 厚木支店 普通 1234567 ゾクキ タロウ";
        assertThat(LegalLedgerPdfService.paymentLabel("TRANSFER", acct)).isEqualTo("振込（" + acct + "）");
        assertThat(LegalLedgerPdfService.paymentLabel("TRANSFER", null)).isEqualTo("振込（未払・支払時に追記）");
        assertThat(LegalLedgerPdfService.paymentLabel("MONTHLY", acct)).isEqualTo("月結・振込（" + acct + "）");
        assertThat(LegalLedgerPdfService.paymentLabel("MONTHLY", null)).isEqualTo("月結");
        assertThat(LegalLedgerPdfService.paymentLabel("CASH", null)).isEqualTo("現金");
    }

    @Test
    @DisplayName("振込先の 1 文は空の欄を飛ばす（V127 以前の銀行名だけの支払も刷れる）")
    void formatSkipsBlanks() {
        assertThat(TransferAccount.format("架空銀行", " 厚木支店 ", "普通", "0012345", "ゾクキ タロウ"))
                .as("口座番号は全桁・先頭の 0 も残す").isEqualTo("架空銀行 厚木支店 普通 0012345 ゾクキ タロウ");
        assertThat(TransferAccount.format("架空銀行", null, null, null, null)).isEqualTo("架空銀行");
        assertThat(TransferAccount.format(null, "", " ", null, null)).isNull();
    }

    @Test
    @DisplayName("必須の 5 欄と形（種別は 普通・当座・貯蓄、口座番号は数字 8 桁まで）")
    void problems() {
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "普通", "1234567", "ゾクキ")).isEmpty();
        assertThat(TransferAccount.problems("架空銀行", null, "普通", "1234567", "ゾクキ")).containsExactly("支店名");
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "定期", "1234567", "ゾクキ")).hasSize(1);
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "普通", "123456789", "ゾクキ")).hasSize(1);
        assertThat(TransferAccount.problems(null, null, null, null, null)).hasSize(5);
        // 境目: 8 桁まで通す・9 桁は止める（ゆうちょ等の 8 桁を「長すぎ」で弾かない・変異検証 2026-11-18）
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "普通", "12345678", "ゾクキ")).isEmpty();
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "普通", "1", "ゾクキ")).isEmpty();
        assertThat(TransferAccount.problems("架空銀行", "厚木支店", "普通", "12a4567", "ゾクキ")).hasSize(1);
    }

    @Test
    @DisplayName("台帳の振込先は口座番号を全桁で書く（伏せ字・切り詰めをしない・大王 2026-09-27）")
    void formatKeepsEveryDigit() {
        assertThat(TransferAccount.format("架空銀行", "厚木支店", "普通", "12345678", "ゾクキ タロウ"))
                .isEqualTo("架空銀行 厚木支店 普通 12345678 ゾクキ タロウ");
    }
}
