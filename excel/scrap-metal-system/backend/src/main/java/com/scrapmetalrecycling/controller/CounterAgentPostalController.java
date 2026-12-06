package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.entity.PostalAddress;
import com.scrapmetalrecycling.mapper.PostalAddressMapper;
import com.scrapmetalrecycling.service.PostalAddressService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 住所の選択肢（便4）— 客の iPad 側。設備資格 {@code X-Counter-Key} の通路。
 *
 * <h2>なぜ別のクラスにしたか</h2>
 *
 * 1. {@code CounterAgentController} は他窓が毎日触っている。同じファイルに足すと衝突する
 * 2. 認証の集合 {@code COUNTER_AGENT_PATHS} は<b>完全一致</b>なので、
 *    パス変数を持てない。ここの 4 本はすべて固定パス＋クエリで組んである
 *
 * <h2>この通路が持ってよい能力</h2>
 *
 * 返すのは日本郵便の公開データだけ。<b>顧客を引く・一覧する能力は無い</b>（裁定 B-12）。
 * 設備が持ち去られても、ここから漏れる顧客情報は 1 件も無い。
 */
@RestController
@AgentChannelOnly("counterAgentChannel")
@RequestMapping("/counter-agent/postal")
@RequiredArgsConstructor
public class CounterAgentPostalController {

    private final PostalAddressService service;

    @GetMapping("/regions")
    public Map<String, Object> regions() {
        return Map.of(
                "regions", service.regions(),
                "kanaRows", service.kanaRows());
    }

    /** パス変数を使わない —— 認証の集合が完全一致だから */
    @GetMapping("/code")
    public List<PostalAddress> byCode(@RequestParam("code") String code) {
        return service.byPostalCode(code);
    }

    @GetMapping("/cities")
    public List<PostalAddressMapper.CityRow> cities(@RequestParam("prefecture") String prefecture,
                                                    @RequestParam(value = "row", required = false) String row) {
        return service.cities(prefecture, row);
    }

    @GetMapping("/towns")
    public List<PostalAddressMapper.TownRow> towns(@RequestParam("prefecture") String prefecture,
                                                   @RequestParam("city") String city,
                                                   @RequestParam(value = "row", required = false) String row) {
        return service.towns(prefecture, city, row);
    }
}
