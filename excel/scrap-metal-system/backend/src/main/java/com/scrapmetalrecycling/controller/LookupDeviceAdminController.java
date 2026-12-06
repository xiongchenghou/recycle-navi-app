package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.LookupDeviceService.DeviceView;
import com.scrapmetalrecycling.service.LookupDeviceService.IssuedCode;
import com.scrapmetalrecycling.service.LookupDeviceService.PendingCodeView;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 注文システム 設定 → 会社しらべ端末（V98）。登録コードの発行・端末の一覧・停止。
 *
 * <p>クラスレベル ADMIN（操作員管理と同じ層）。加えて端点の中で
 * {@link CurrentActorService#requireAdmin} を通すのは、<b>誰が発行・停止したか</b>を
 * DB に残すため（トークンのクレームではなく DB から引き直した loginCode）。</p>
 *
 * <p>発行したコードの原文はこの応答で<b>1 回だけ</b>返る。DB にはハッシュしか無いので
 * 二度と取り出せない —— 失くしたら新しく発行する。</p>
 */
@RestController
@RequestMapping("/lookup-devices")
@RequireRole("ADMIN")
public class LookupDeviceAdminController {

    private final LookupDeviceService devices;
    private final CurrentActorService actors;

    public LookupDeviceAdminController(LookupDeviceService devices, CurrentActorService actors) {
        this.devices = devices;
        this.actors = actors;
    }

    public record Overview(boolean enabled, List<DeviceView> devices, List<PendingCodeView> pendingCodes) {
    }

    public record IssueRequest(String label) {
    }

    @GetMapping
    public Overview overview() {
        return new Overview(devices.isEnabled(), devices.devices(), devices.pendingCodes());
    }

    @PostMapping("/codes")
    public IssuedCode issue(@RequestBody(required = false) IssueRequest body, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        return devices.issueCode(body == null ? null : body.label(), actor.loginCode());
    }

    @PostMapping("/{id}/revoke")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable("id") long id, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        devices.revoke(id, actor.loginCode());
    }

    /** 履歴（新しい順）。端末を指定しなければ全部 */
    @GetMapping("/events")
    public List<LookupDeviceService.EventView> events(
            @RequestParam(value = "deviceId", required = false) Long deviceId,
            @RequestParam(value = "limit", defaultValue = "50") int limit) {
        return devices.events(deviceId, limit);
    }

    /** 停止を解く（同じ令牌のまま。新しいコードは要らない） */
    @PostMapping("/{id}/resume")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void resume(@PathVariable("id") long id, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        devices.resume(id, actor.loginCode());
    }

    /** 行ごと消す。令牌も消えるので元に戻せない */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable("id") long id, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        devices.delete(id, actor.loginCode());
    }
}
