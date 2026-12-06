package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CustomerProfileGapService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 「顧客資料 未完成」の待办一覧（計画 §2.5 / §2.11 / §5.3）。
 *
 * <h2>権限: ログインしていれば読める</h2>
 *
 * <p>置き場所（ダッシュボード）は ADMIN 限定の画面だが、<b>端点にはロールを付けない</b>。
 * 理由は 2 つ:</p>
 * <ul>
 *   <li>返すのは<b>顧客名・車号・時刻だけ</b>。画像も証件番号も 1 バイトも含まない
 *       （それらは今までどおり ADMIN 二重門 + 閲覧監査の口からしか出ない）</li>
 *   <li>預かり一覧が「従業員も見えるし紐付けもできる」（§2.5 の裁定）のと同じ性質の作業なので、
 *       後から従業員の画面へ出す判断が出たときに<b>後端を触らずに済む</b></li>
 * </ul>
 *
 * <p>⚠️ 逆に言うと<b>画面の側がロールを決めている</b>。ダッシュボードは
 * {@code navConfig} / {@code RequireRole} の両方で ADMIN なので、
 * いまこの一覧を見られるのは ADMIN だけ。</p>
 */
@RestController
@RequestMapping("/customer-profile-gaps")
public class CustomerProfileGapController {

    private final CustomerProfileGapService service;

    public CustomerProfileGapController(CustomerProfileGapService service) {
        this.service = service;
    }

    /**
     * @param kind 区分で絞る（省略なら全部）。§2.5「1 つの一覧に統合（絞り込みで分けられる）」
     */
    @GetMapping
    public ResponseEntity<CustomerProfileGapService.GapView> list(
            @RequestParam(required = false) String kind) {
        return ResponseEntity.ok(service.list(parseKind(kind)));
    }

    /**
     * ⚠️ <b>知らない区分は 400 にせず「全部」に倒す。</b>この一覧は待办であって
     * 金の経路ではないので、画面が新しい区分を送ってきた日に
     * <b>ダッシュボードごと赤くする</b>ほうが実害が大きい。
     */
    private static CustomerProfileGapService.Kind parseKind(String raw) {
        if (raw == null || raw.isBlank()) return null;
        for (CustomerProfileGapService.Kind k : CustomerProfileGapService.Kind.values()) {
            if (k.name().equalsIgnoreCase(raw.trim())) return k;
        }
        return null;
    }
}
