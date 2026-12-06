package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * OCR 平板 v3.2 T2b: 客が住所を「とばした」（申告の住所が空）だけで、PC が選んだ客を「別の来店者」にしない。
 * 住所が<b>書かれていて違う</b>ときは従来どおり別人扱いの材料になる。
 */
class CounterSeparateVisitorProfileTest {
    static final ObjectMapper JSON = new ObjectMapper();

    JdbcTemplate master(String name, String address) {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        java.util.Map<String, Object> row = new java.util.HashMap<>();
        row.put("name", name); row.put("address", address);
        when(jdbc.queryForMap(anyString(), eq(7L))).thenReturn(row);
        return jdbc;
    }
    com.fasterxml.jackson.databind.node.ObjectNode person(String name, String address) {
        return JSON.createObjectNode().put("name", name).put("address", address).put("phone", "");
    }

    @Test void aSkippedBlankAddressDoesNotMakeThePickedCustomerSomeoneElse() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", "架空県一丁目"),
                JSON.createObjectNode(), 7L, person("合成 太郎", ""))).isFalse();
    }

    @Test void aWrittenDifferentAddressStillCounts() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", "架空県一丁目"),
                JSON.createObjectNode(), 7L, person("合成 太郎", "別県二丁目"))).isTrue();
    }

    @Test void aDifferentNameStillCountsEvenWithASkippedAddress() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", "架空県一丁目"),
                JSON.createObjectNode(), 7L, person("別人 花子", ""))).isTrue();
    }

    /**
     * 🔴 大王 2026-10-12「走着来的老客…证件还是老证件…电话号码应该也能记住」: 主档に住所が無い老客（本番は約 6 割）が
     * 平板で住所を書くと「住所が違う＝別の来店者」になり、証件が客に挂からず次回も電話を打たされていた
     * （本番 10-04〜10-12 の SEPARATE_VISITOR 82 件中 46 件が氏名完全一致＋主档住所が空）。空は「違う」ではない。
     */
    @Test void aMasterWithoutAddressDoesNotMakeTheSameNamedVisitorSomeoneElse() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", null),
                JSON.createObjectNode(), 7L, person("合成 太郎", "架空県一丁目"))).isFalse();
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", "　"),
                JSON.createObjectNode(), 7L, person("合成 太郎", "架空県一丁目"))).isFalse();
    }

    @Test void aDifferentNameStillCountsWhenTheMasterHasNoAddress() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", null),
                JSON.createObjectNode(), 7L, person("別人 花子", "架空県一丁目"))).isTrue();
    }

    /** 🔴 大王 2026-10-12 問答卡「当同一人，名字补成全名」: 主档が姓だけ・証件が全名 → 別の来店者にしない（本番 9 人が毎回スキャン） */
    @Test void aSurnameOnlyMasterIsNotSomeoneElseWhenTheIdShowsTheFullName() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成", null),
                JSON.createObjectNode(), 7L, person("合成 太郎", "架空県一丁目"))).isFalse();
        // 伝票の表示名も姓だけのまま
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成", null),
                JSON.createObjectNode().put("name", "合成"), 7L, person("合成 太郎", "架空県一丁目"))).isFalse();
    }

    @Test void aDifferentSurnameOrAShorterIdNameStillCounts() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成", null),
                JSON.createObjectNode(), 7L, person("別人 太郎", ""))).isTrue();
        // 主档が全名で証件が姓だけ（短くなる）方向は広げない
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", null),
                JSON.createObjectNode(), 7L, person("合成", ""))).isTrue();
    }

    @Test void positiveControlSameNameAndAddressIsTheSamePerson() {
        assertThat(CounterSeparateVisitorService.differentProfile(master("合成 太郎", "架空県一丁目"),
                JSON.createObjectNode(), 7L, person("合成 太郎", "架空県一丁目"))).isFalse();
    }

    JdbcTemplate customer(String kind, boolean test) {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        java.util.Map<String, Object> row = new java.util.HashMap<>();
        row.put("name", "合成 太郎"); row.put("customer_kind", kind); row.put("is_test", test);
        when(jdbc.queryForList(anyString(), eq(7L))).thenReturn(java.util.List.of(row));
        return jdbc;
    }
    String refusal(JdbcTemplate jdbc, boolean testReceipt) {
        try { CounterSeparateVisitorService.personal(jdbc, 7L, testReceipt); return null; }
        catch (CustomerIdDocumentService.IdDocumentException ex) { return ex.getMessage(); }
    }

    /**
     * 🔴 2026-11-01 本番: テスト受付で本番の客（is_test=false）を選ぶと「PCで選んだ個人のお客様が変わりました」と出て、
     * 客は何も変わっていないのに「再試行」しか出口が無かった。断る理由をそのまま言う。
     */
    @Test void aTestReceiptWithALiveCustomerSaysSo() {
        assertThat(refusal(customer("INDIVIDUAL", false), true)).contains("テストの受付では本番のお客様").doesNotContain("変わりました");
    }

    @Test void aLiveReceiptWithATestCustomerSaysSo() {
        assertThat(refusal(customer("INDIVIDUAL", true), false)).contains("営業の受付ではテスト用のお客様").doesNotContain("変わりました");
    }

    @Test void aCorporateCustomerSaysItIsCorporate() {
        assertThat(refusal(customer("CORPORATE", false), false)).contains("法人").doesNotContain("変わりました");
    }

    @Test void aMatchingIndividualPasses() {
        assertThat(refusal(customer("INDIVIDUAL", true), true)).isNull();
        assertThat(refusal(customer("INDIVIDUAL", false), false)).isNull();
    }

    @Test void aMissingOrMergedCustomerStillSaysItChanged() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(anyString(), eq(7L))).thenReturn(java.util.List.of());
        assertThat(refusal(jdbc, false)).contains("変わりました");
    }
}
