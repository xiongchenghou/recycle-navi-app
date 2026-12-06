package com.scrapmetalrecycling.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** 台帳の行の印（大王 11-05 問答卡）。紙・CSV・Excel・本人確認書が同じ関数を読む */
class LedgerRowStateTest {

    @Test void 普通の買取は印なし() {
        assertThat(LedgerRowState.label("LEDGER_CONFIRMED", "PURCHASE", "WEB")).isNull();
        assertThat(LedgerRowState.label("PRINTED", "PURCHASE", "WEB")).isNull();
        assertThat(LedgerRowState.label("LEDGER_CONFIRMED", "PURCHASE", "EXCEL")).isNull();
    }

    @Test void 伝票が残っていなければ削除済_種別は問わない() {
        assertThat(LedgerRowState.label(null, null, "WEB")).isEqualTo("伝票削除済");
        assertThat(LedgerRowState.label(null, null, "EXCEL")).isEqualTo("伝票削除済");
    }

    @Test void 作廃は経路で言い分ける() {
        assertThat(LedgerRowState.label("VOID", "PURCHASE", "WEB")).isEqualTo("作廃");
        assertThat(LedgerRowState.label("VOID", "PURCHASE", "EXCEL")).isEqualTo("Excel 時代・Web 上作廃");
    }

    @Test void 保存だけは未印刷() {
        assertThat(LedgerRowState.label("SAVED", "PURCHASE", "WEB")).isEqualTo("未印刷");
    }

    @Test void 売却は状態と重ねて言う() {
        assertThat(LedgerRowState.label("PRINTED", "SALE", "WEB")).isEqualTo("売却");
        assertThat(LedgerRowState.label("VOID", "SALE", "WEB")).isEqualTo("売却・作廃");
        assertThat(LedgerRowState.label("SAVED", "SALE", "WEB")).isEqualTo("売却・未印刷");
        assertThat(LedgerRowState.label("PRINTED", "SALE", "EXCEL")).isEqualTo("売却");
    }
}
