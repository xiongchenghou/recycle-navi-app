package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.face.CounterFaceCheckService;
import com.scrapmetalrecycling.service.face.CounterFaceIndexService;
import com.scrapmetalrecycling.service.face.CounterFaceLookupService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchService;
import com.scrapmetalrecycling.service.face.CounterFaceStatusService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchSettings;
import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** PC 側の「顔で探す」と、収めた顔照合（V216）の読み取り口。写真は操作員だけ・開関は ADMIN だけ */
@RestController
@RequiredArgsConstructor
public class CounterFaceController {
    private final CounterFaceCheckService faces;
    private final CounterSessionService sessions;
    private final CurrentActorService actors;
    private final CounterFaceSearchService search;
    private final CounterFaceSearchSettings searchSettings;
    private final CounterFaceIndexService index;
    private final CounterFaceStatusService faceStatus;
    private final CounterFaceLookupService lookups;
    private final CounterDeviceService devices;

    public record SettingsUpdate(boolean enabled, boolean noticePosted) {}

    /** lookupAlignSeconds・lookupCameraSide が null＝今のまま（古い画面は送ってこない） */
    public record SearchSettingsUpdate(boolean enabled, boolean noticePosted, Integer lookupAlignSeconds, String lookupCameraSide) {}

    public record LookupStart(UUID deviceId) {}

    /** PC が 1 秒ごとに読む。null の欄も消さない */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record LookupView(UUID id, String stage, String hint, boolean ipadSeen, long ageSeconds, boolean probe,
                             List<CounterFaceSearchService.Card> candidates, LocalDateTime searchedAt,
                             String result, String answer, Long confirmedCustomerId, Long confirmedContactId) {
        static LookupView of(CounterFaceLookupService.View v) {
            return new LookupView(v.id(), v.stage(), v.hint(), v.ipadSeen(), v.ageSeconds(), v.probe(), v.candidates(), v.searchedAt(),
                    v.result(), v.answer(), v.confirmedCustomerId(), v.confirmedContactId());
        }
    }

    // ── 顔で探す頁（大王 2026-11-23: 操作員が PC で始める） ──────────

    /** 釦を出すかどうか（C の開関・顔庫・関所のエンジン） */
    @GetMapping("/counter-face/lookup-enabled")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, Boolean> lookupEnabled() {
        return Map.of("enabled", lookups.active());
    }

    /** この iPad で探し始める。iPad はすぐ「ご案内」頁を出す */
    @PostMapping("/counter-face/lookups")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, UUID> startLookup(@RequestBody LookupStart body) {
        if (body == null || body.deviceId() == null) throw new IllegalArgumentException("受付端末を選んでください");
        LocalDateTime now = LocalDateTime.now(Clock.system(JstBusinessDate.ZONE));
        boolean usable = devices.list().stream().anyMatch(d -> d.id().equals(body.deviceId())
                && CounterDeviceService.isUsable(d.status(), d.expiresAt(), now));
        if (!usable) throw new ResponseStatusException(HttpStatus.CONFLICT, "この受付端末は使えません");
        try {
            return Map.of("id", lookups.start(body.deviceId()));
        } catch (CounterFaceLookupService.LookupUnavailableException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    @GetMapping("/counter-face/lookups/{id}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public LookupView lookup(@PathVariable UUID id) {
        return lookups.view(id).map(LookupView::of)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "この探索はもうありません"));
    }

    /** 止める・閉じる・候補を選んだ。撮った 1 枚をすぐ捨てる（何度呼んでもよい） */
    @DeleteMapping("/counter-face/lookups/{id}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Void> closeLookup(@PathVariable UUID id) {
        lookups.close(id);
        return ResponseEntity.noContent().build();
    }

    /** customerId 無し＝いま撮った 1 枚／有り＝その候補の顔（証明書から来た顔は顔の部分だけ・監査つき）。保存しない（no-store） */
    @GetMapping("/counter-face/lookups/{id}/photo")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<byte[]> lookupPhoto(HttpServletRequest http, @PathVariable UUID id,
                                              @RequestParam(required = false) Long customerId,
                                              @RequestParam(required = false) Long contactId) {
        var photo = customerId == null ? lookups.probePhoto(id)
                : lookups.candidatePhoto(id, customerId, contactId, actors.requireActor(http));
        return photo.map(b -> ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(b))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    // ── C: 顔で客を探す（V217〔仮番〕） ──────────────────────

    /** 似ている方の候補（客がまだ選ばれていない受付だけ。FOUND 以外は画面に何も出さない） */
    @GetMapping("/counter/sessions/{sessionId}/face-search")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceSearchService.View faceSearch(@PathVariable UUID sessionId) {
        var row = sessions.find(sessionId).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "受付がありません"));
        return search.view(sessionId, row.customerId());
    }

    /** 候補の顔。証明書から来た顔は顔の部分だけ・監査つき（大王 11-18「能看，只裁脸＋记审计」）。保存しない（no-store） */
    @GetMapping("/counter/sessions/{sessionId}/face-search/photo")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<byte[]> faceSearchPhoto(HttpServletRequest http, @PathVariable UUID sessionId,
                                                  @RequestParam long customerId, @RequestParam(required = false) Long contactId) {
        return search.candidatePhoto(sessionId, customerId, contactId, actors.requireActor(http))
                .map(b -> ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(b))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping("/counter-face/search-settings")
    @RequireRole({"ADMIN"})
    public CounterFaceSearchSettings.Value searchSettings() {
        return searchSettings.read();
    }

    @PutMapping("/counter-face/search-settings")
    @RequireRole({"ADMIN"})
    public CounterFaceSearchSettings.Value updateSearch(HttpServletRequest http, @RequestBody SearchSettingsUpdate body) {
        return searchSettings.update(body.enabled(), body.noticePosted(), body.lookupAlignSeconds(), body.lookupCameraSide(),
                actors.requireAdmin(http).loginCode());
    }

    /** PC 右上の 1 行（いまどこまで）。読むだけ・照合し直さない（大王 11-23「认不出来也要给 PC 反馈」） */
    @GetMapping("/counter/sessions/{sessionId}/face-status")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceStatusService.View faceStatus(@PathVariable UUID sessionId) {
        var row = sessions.find(sessionId).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "受付がありません"));
        return faceStatus.view(sessionId, row.customerId());
    }

    @GetMapping("/counter/sessions/{sessionId}/face-check")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceCheckService.View check(@PathVariable UUID sessionId) {
        var row = sessions.find(sessionId).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "受付がありません"));
        return faces.view(sessionId, row.customerId(), row.plateNo(), isTest(sessionId));
    }

    /** which = probe / selected / suggested。保存しない（no-store） */
    @GetMapping("/counter/sessions/{sessionId}/face-check/photo")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<byte[]> photo(@PathVariable UUID sessionId, @RequestParam String which) {
        return faces.photo(sessionId, which)
                .map(b -> ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(b))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping("/counter-face/settings")
    @RequireRole({"ADMIN"})
    public CounterFaceCheckService.Settings settings() {
        return faces.settings();
    }

    @PutMapping("/counter-face/settings")
    @RequireRole({"ADMIN"})
    public CounterFaceCheckService.Settings update(HttpServletRequest http, @RequestBody SettingsUpdate body) {
        return faces.updateSettings(body.enabled(), body.noticePosted(), actors.requireAdmin(http).loginCode());
    }

    @GetMapping("/counter-face/customers/{customerId}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceCheckService.FaceStatus status(@PathVariable long customerId) {
        return faces.status(customerId);
    }

    /** お客様の申し出: 照合を止めて顔を消す（すぐ） */
    @PostMapping("/counter-face/customers/{customerId}/opt-out")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceCheckService.FaceStatus optOut(HttpServletRequest http, @PathVariable long customerId) {
        CounterFaceCheckService.FaceStatus st = faces.optOut(customerId, actors.requireActor(http).loginCode());
        index.forget(customerId); // C の顔庫からも今すぐ消す（AWS が落ちていれば次の同期が消す）
        return st;
    }

    @DeleteMapping("/counter-face/customers/{customerId}/opt-out")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterFaceCheckService.FaceStatus optIn(@PathVariable long customerId) {
        return faces.optIn(customerId);
    }

    private boolean isTest(UUID sessionId) {
        return faces.isTestSession(sessionId);
    }
}
