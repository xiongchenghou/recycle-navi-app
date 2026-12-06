package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

/**
 * 拆単を元へ戻す本体（裁定 194・大王 11-06「开不了就什么都不动」）。元の受付の開き直しと枚の作廃を 1 つの取引にする。
 * 🔴 分けて呼ぶと、作廃を断られたとき（支払済み・入金済み・その間に印刷など）元の署名と走っている 2 人目だけが消えて止まる（A 審 #1344 意見 3）。
 */
@Service
@RequiredArgsConstructor
public class CounterSplitReturnService {
    private final CounterSplitRelayService relay;
    private final SlipService slipService;
    private final SlipMapper slipMapper;

    /**
     * 伝票 → 受付の順で握る（attachSlip・保存・{@link CounterSplitRelayService#reopenForResign} と同じ）。
     * 既に作廃された枚は作廃を飛ばす（他の端末で作廃済みでも、望んだ状態なので止めない）。
     * ただし紙の確認は全部の枚を握った後に全部へ掛ける: 印刷されてから作廃された枚を飛ばすと、紙が出ている明細が元へ合回る。
     */
    @Transactional
    public void reopenAndVoid(UUID firstId, UUID cancelSessionId, List<Long> voidSlipIds, String reason, String operator, CurrentActor actor) {
        List<Long> ids = voidSlipIds.stream().distinct().sorted().toList();
        List<Long> live = ids.stream().filter(id -> {
            Slip slip = slipMapper.selectByIdForUpdate(id);
            return slip == null || !"VOID".equals(slip.getStatus());
        }).toList();
        slipService.assertUnprinted(ids);
        relay.reopenForResign(firstId, cancelSessionId, "return", actor);
        live.forEach(id -> slipService.deleteUnprinted(id, reason, operator));
    }
}
