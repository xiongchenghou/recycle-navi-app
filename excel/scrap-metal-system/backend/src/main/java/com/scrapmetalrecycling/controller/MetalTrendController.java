package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.MetalTrendService;
import com.scrapmetalrecycling.util.MetalTrend;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.concurrent.TimeUnit;

/**
 * お客様に見せる「相場のうごき」頁の口（大王 2026-11-19 問答卡「不用登录的链接页」）。
 *
 * <p>🔴 <b>ログインなしで誰でも読める</b>（{@code JwtAuthFilter.PUBLIC_PATHS} の完全一致 1 行）。
 * だから役割注解を持たず、出す物は {@link MetalTrend.Payload} の形に閉じてある:
 * 相場の日付と円/kg、官网で公開済みの品目の名前・いまの買取価格・前回よりの差額。
 * 内部の列（操作者・メモ・掛率・売価・ドル建て・為替）は mapper が読まない。引数は受け取らない。</p>
 */
@RestController
@RequestMapping("/public")
@RequiredArgsConstructor
public class MetalTrendController {

    private final MetalTrendService service;

    @GetMapping("/metal-trend")
    public ResponseEntity<MetalTrend.Payload> get() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(5, TimeUnit.MINUTES).cachePublic())
                .body(service.current());
    }
}
