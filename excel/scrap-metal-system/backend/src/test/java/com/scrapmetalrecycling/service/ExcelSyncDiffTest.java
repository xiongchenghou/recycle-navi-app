package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 409 の差分（Excel v4）。操作員が弾窓で「どれを採るか」を選ぶ材料なので、
 * 編集できる欄・計算の結果（正味・ダスト引・金額・合計）・行数の違いを全部出す（②の要望 2026-11-17）。
 */
class ExcelSyncDiffTest {

    static CreateSlipRequest.CreateSlipItemRequest exItem(String gross, String net, String dust, String amount) {
        var i = new CreateSlipRequest.CreateSlipItemRequest();
        i.setProductName("鉄くず"); i.setGrossWeight(new BigDecimal(gross)); i.setEmptyWeight(BigDecimal.ZERO);
        i.setDustRate(BigDecimal.ZERO); i.setWeightDeduction(BigDecimal.ZERO); i.setUnitPrice(new BigDecimal("30"));
        i.setNetWeight(new BigDecimal(net)); i.setDustDeduction(new BigDecimal(dust)); i.setAmount(new BigDecimal(amount));
        return i;
    }

    static SlipItemDTO svItem(String gross, String net, String dust, String amount) {
        return SlipItemDTO.builder().productName("鉄くず").grossWeight(new BigDecimal(gross)).emptyWeight(BigDecimal.ZERO)
                .dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("30"))
                .netWeight(new BigDecimal(net)).dustDeduction(new BigDecimal(dust)).amount(new BigDecimal(amount)).build();
    }

    static List<String> fields(List<Map<String, Object>> diff) {
        List<String> out = new ArrayList<>();
        for (var r : diff) out.add(String.valueOf(r.get("field")));
        return out;
    }

    @Test void 同じなら差分は空() {
        var ex = new CreateSlipRequest(); ex.setCustomerName("A"); ex.setItems(List.of(exItem("10", "10", "0", "300")));
        var sv = SlipDTO.builder().customerName("A").totalAmount(new BigDecimal("300"))
                .items(List.of(svItem("10.0", "10.00", "0", "300"))).build();
        assertThat(ExcelSyncService.diff(ex, sv)).isEmpty();
    }

    @Test void 計算の結果と合計も差分に出る() {
        var ex = new CreateSlipRequest(); ex.setCustomerName("A"); ex.setItems(List.of(exItem("20", "19", "1", "570")));
        var sv = SlipDTO.builder().customerName("A").totalAmount(new BigDecimal("300"))
                .items(List.of(svItem("10", "10", "0", "300"))).build();
        assertThat(fields(ExcelSyncService.diff(ex, sv))).contains(
                "items[1].grossWeight", "items[1].netWeight", "items[1].dustDeduction", "items[1].amount", "itemsTotal");
    }

    @Test void 行数が違えば_items_length_と増減した行() {
        var ex = new CreateSlipRequest(); ex.setCustomerName("A");
        ex.setItems(List.of(exItem("10", "10", "0", "300"), exItem("5", "5", "0", "150")));
        var sv = SlipDTO.builder().customerName("A").totalAmount(new BigDecimal("300"))
                .items(List.of(svItem("10", "10", "0", "300"))).build();
        var diff = ExcelSyncService.diff(ex, sv);
        assertThat(fields(diff)).contains("items.length", "items[2].line", "itemsTotal");
        var len = diff.stream().filter(r -> "items.length".equals(r.get("field"))).findFirst().orElseThrow();
        assertThat(len.get("excel")).isEqualTo(2);
        assertThat(len.get("server")).isEqualTo(1);
    }

    @Test void Excelが金額を送らない行があれば合計もその行の金額も比べない() {
        var it = exItem("20", "20", "0", "600"); it.setAmount(null);
        var ex = new CreateSlipRequest(); ex.setCustomerName("A"); ex.setItems(List.of(it));
        var sv = SlipDTO.builder().customerName("A").totalAmount(new BigDecimal("300"))
                .items(List.of(svItem("10", "10", "0", "300"))).build();
        assertThat(fields(ExcelSyncService.diff(ex, sv))).doesNotContain("itemsTotal", "items[1].amount");
    }
}
