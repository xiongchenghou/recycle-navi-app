package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 伝票と別収費用（裁定 138〔仮番〕）を<b>同じ取引で</b>保存する（Codex 審査 #1149）。
 *
 * <p>別々の取引だと、費用の保存が失敗したとき伝票だけが残る（新しい伝票に費用が無い・直した明細に古い費用が残る）。
 * 確かめ（{@link OffSlipChargeService#validate}）は伝票より前に済ませ、書き込みは両方まとめて巻き戻る。</p>
 */
@Service
@RequiredArgsConstructor
public class SlipWithOffChargesService {

    private final SlipService slipService;
    private final OffSlipChargeService offSlipChargeService;

    @Transactional
    public SlipDTO create(CreateSlipRequest request, String operator) {
        offSlipChargeService.validate(slipTypeOf(request), request.getOffSlipCharges());
        SlipDTO slip = slipService.create(request);
        attach(slip, request, operator);
        return slip;
    }

    @Transactional
    public SlipDTO update(Long id, CreateSlipRequest request, String operator) {
        String type = slipTypeOf(request);
        offSlipChargeService.validate(type, request.getOffSlipCharges());
        // 費用を知らない経路（null）が販売へ変えるなら、残った費用で断る（開単は空の一覧を送って外す）
        if (OffSlipChargeService.SALE.equals(type) && request.getOffSlipCharges() == null) {
            offSlipChargeService.assertNoChargesForSale(id);
        }
        SlipDTO slip = slipService.update(id, request);
        attach(slip, request, operator);
        return slip;
    }

    static String slipTypeOf(CreateSlipRequest request) {
        return request.getSlipType() == null || request.getSlipType().isBlank() ? "PURCHASE" : request.getSlipType().trim().toUpperCase();
    }

    /** 別収費用を置き換えて返事に載せる（null＝触れない・空＝全部外す） */
    private void attach(SlipDTO slip, CreateSlipRequest request, String operator) {
        if (slip == null || slip.getId() == null) return;
        slip.setOffSlipCharges(offSlipChargeService.replaceForSlip(
                slip.getId(), slip.getSlipType(), request.getOffSlipCharges(), operator));
    }
}
