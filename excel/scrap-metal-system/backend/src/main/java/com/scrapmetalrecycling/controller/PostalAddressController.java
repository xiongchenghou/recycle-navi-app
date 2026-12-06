package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.PostalAddress;
import com.scrapmetalrecycling.mapper.PostalAddressMapper;
import com.scrapmetalrecycling.service.PostalAddressService;
import com.scrapmetalrecycling.util.JapanRegions;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 住所の選択肢（便4）。操作員の PC 側。
 *
 * <p>客の iPad 側は {@code CounterAgentPostalController}（設備資格の通路）。
 * <b>判断と SQL は {@link PostalAddressService} に 1 本だけ置き、両方がそれを呼ぶ</b> ——
 * この仓库は「同じ判断が 2 か所にあって片方だけ直っている」形で何度も事故を起こしている。</p>
 *
 * <p>ここが返すのは日本郵便の公開データだけで、顧客の情報は 1 バイトも含まない。</p>
 */
@RestController
@RequestMapping("/postal")
@RequiredArgsConstructor
public class PostalAddressController {

    private final PostalAddressService service;

    /** 地方でまとめた 47 都道府県 ＋ 画面に並べる五十音の行 */
    @GetMapping("/regions")
    public Map<String, Object> regions() {
        return Map.of(
                "regions", service.regions(),
                "kanaRows", service.kanaRows());
    }

    /** 郵便番号 → 住所。複数の町域を持つ番号があるので配列で返す */
    @GetMapping("/code/{code}")
    public List<PostalAddress> byCode(@PathVariable("code") String code) {
        return service.byPostalCode(code);
    }

    /** 市区町村。row を付けるとその五十音の行だけ */
    @GetMapping("/cities")
    public List<PostalAddressMapper.CityRow> cities(@RequestParam("prefecture") String prefecture,
                                                    @RequestParam(value = "row", required = false) String row) {
        return service.cities(prefecture, row);
    }

    /** 町名。row を付けるとその五十音の行だけ */
    @GetMapping("/towns")
    public List<PostalAddressMapper.TownRow> towns(@RequestParam("prefecture") String prefecture,
                                                   @RequestParam("city") String city,
                                                   @RequestParam(value = "row", required = false) String row) {
        return service.towns(prefecture, city, row);
    }

    /** 町名まで選び終わったときの郵便番号 */
    @GetMapping("/postal-code")
    public List<PostalAddress> byTown(@RequestParam("prefecture") String prefecture,
                                      @RequestParam("city") String city,
                                      @RequestParam("town") String town) {
        return service.byTown(prefecture, city, town);
    }

    /** 取り込み済みか（0 なら住所の選択は使えない）。画面の不具合切り分け用 */
    @GetMapping("/status")
    public Map<String, Object> status() {
        long n = service.count();
        return Map.of("rows", n, "ready", n > 0);
    }

    /** 地方の一覧だけ欲しいとき（守衛のため公開しておく） */
    @GetMapping("/regions/flat")
    public List<String> flatPrefectures() {
        return JapanRegions.allPrefectures();
    }
}
