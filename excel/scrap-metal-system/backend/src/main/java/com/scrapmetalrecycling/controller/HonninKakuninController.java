package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.HonninKakuninPrintService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 本人確認書（本人確認記録 兼 取引記録・A4 1 枚）—— 大王 2026-09-26 11:3x 草稿 B。
 *
 * <p>権限は <b>ADMIN と OPERATOR</b>（大王 12:1x）。刷るたびに監査が残る（{@link HonninKakuninPrintService}）。
 * 生年月日・証件番号・証件の写しが載るので、応答はキャッシュさせない。</p>
 */
@RestController
@RequestMapping("/honnin-kakunin")
@RequireRole({"ADMIN", "OPERATOR"})
public class HonninKakuninController {

    private final HonninKakuninPrintService print;
    private final CurrentActorService actors;

    public HonninKakuninController(HonninKakuninPrintService print, CurrentActorService actors) {
        this.print = print;
        this.actors = actors;
    }

    @GetMapping("/slips/{slipId}/pdf")
    public ResponseEntity<byte[]> pdf(HttpServletRequest http, @PathVariable long slipId) {
        CurrentActor actor = actors.requireActor(http);
        byte[] body = print.print(slipId, actor);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"honnin-kakunin-" + slipId + ".pdf\"")
                .cacheControl(CacheControl.noStore())
                .body(body);
    }
}
