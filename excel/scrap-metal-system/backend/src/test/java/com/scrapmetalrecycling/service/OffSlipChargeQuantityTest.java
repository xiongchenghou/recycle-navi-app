package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.OffSlipChargeLine;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import static org.junit.jupiter.api.Assertions.*;

/** 量ったゴミ行の数量（V187・A 審査 #1214 の所見）: 総重量・皮重を各 0.1kg へ切り捨ててから引く（前端 weighedOffSlipQuantity と同じ） */
class OffSlipChargeQuantityTest {
    private static OffSlipChargeLine weighed(String gross,String tare){
        return OffSlipChargeLine.builder().quantity(new BigDecimal("999")).grossWeight(new BigDecimal(gross)).tareWeight(tare==null?null:new BigDecimal(tare)).build();
    }

    @Test void 各々を切り捨ててから引く_引いてから丸めない() {
        // 100.05→100.0・10.09→10.0 で 90.0（引いてから切ると 89.9、引いてから四捨五入でも 90.0 だが 89.96 のままなら落ちる）
        assertEquals(0,new BigDecimal("90.0").compareTo(OffSlipChargeService.quantityOf(weighed("100.05","10.09"))));
    }

    @Test void 皮重が無ければ送られた数量のまま() {
        assertEquals(0,new BigDecimal("999").compareTo(OffSlipChargeService.quantityOf(weighed("100.05",null))));
    }
}
