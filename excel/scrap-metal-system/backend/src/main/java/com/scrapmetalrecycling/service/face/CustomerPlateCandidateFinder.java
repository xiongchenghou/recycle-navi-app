package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Objects;

/** 顔照合の推薦候補 ＝ 開単で同じ車号を打ったときに出る候補（旧車号・最近の伝票の車号も含む）と同じ顔ぶれ */
@Component
@RequiredArgsConstructor
public class CustomerPlateCandidateFinder implements CounterFaceCheckService.CandidateFinder {
    private final CustomerService customers;

    @Override
    public List<Long> byPlate(String plateNo) {
        return customers.searchByPlateNo(plateNo).stream().map(CustomerDTO::getId).filter(Objects::nonNull).toList();
    }
}
