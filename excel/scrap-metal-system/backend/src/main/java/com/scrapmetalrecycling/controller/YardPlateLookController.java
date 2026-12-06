package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.YardPlateLookService;
import com.scrapmetalrecycling.service.YardPlateLookService.Look;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

import static org.springframework.http.HttpStatus.NOT_FOUND;

/** 開単の画面の「看车牌」。書くかどうかは人が決める（ここは何も書かない）。 */
@RestController
@RequestMapping("/yard/plate-look")
public class YardPlateLookController {

    private final YardPlateLookService looks;
    private final CurrentActorService actors;

    public YardPlateLookController(YardPlateLookService looks, CurrentActorService actors) {
        this.looks = looks;
        this.actors = actors;
    }

    public record Availability(boolean enabled) {}

    /** @param fresh 「再看一次」＝上秤の先読みを使わず撮り直す */
    public record StartRequest(Long excludeSlipId, Boolean fresh) {}

    /** 釦を出すか */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public Availability availability() {
        return new Availability(looks.enabled());
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping
    public Look start(HttpServletRequest http, @RequestBody(required = false) StartRequest body) {
        return looks.start(body == null ? null : body.excludeSlipId(), actors.requireActor(http).name(),
                        body != null && Boolean.TRUE.equals(body.fresh()))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "ナンバーの読み取りは使えません"));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{id}")
    public Look look(@PathVariable UUID id) {
        return looks.look(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "その読み取りはもうありません"));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{id}/image/{channel}")
    public ResponseEntity<byte[]> image(@PathVariable UUID id, @PathVariable int channel) {
        byte[] image = looks.image(id, channel)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "画像はありません"));
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(image);
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/{id}/stop")
    public Look stop(@PathVariable UUID id) {
        looks.stop(id);
        return look(id);
    }
}
