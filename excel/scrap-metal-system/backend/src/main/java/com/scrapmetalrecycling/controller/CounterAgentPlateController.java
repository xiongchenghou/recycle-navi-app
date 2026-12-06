package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.service.PlateSuggestionService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 客の iPad の車牌入力に出す「よく使う」分類番号・地域（BOARD #45 後半）。設備資格 {@code X-Counter-Key} の通路。
 *
 * <p>🔴 <b>店全体の多い順だけ</b>を返す（客の id を受け取らない）。その客自身の値を出すと、
 * 証件で本人と確かめる前の客の iPad に<b>他人の車の記録</b>が出得る（裁定 B-5・B-12）。
 * 本人が確かめられた老客の車牌は、別の口（証件の一意一致・09-25 例外）が既に iPad へ出している。</p>
 *
 * <p>別のクラスにした理由は {@link CounterAgentPostalController} と同じ（CounterAgentController は他窓が毎日触る・
 * 認証の集合は完全一致）。統計の口径は {@link PlateSuggestionService} の 1 か所。</p>
 */
@RestController
@AgentChannelOnly("counterAgentChannel")
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentPlateController {

    private final PlateSuggestionService plateSuggestionService;

    @GetMapping("/plate-suggestions")
    public PlateSuggestionService.PlateSuggestions suggestions() {
        return plateSuggestionService.suggest(null);
    }
}
