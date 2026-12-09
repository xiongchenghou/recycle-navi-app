package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterPerkPhotoAiService;
import com.scrapmetalrecycling.service.CounterPerkService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 管理画面「特典」（大王 2026-10-25）。開閉は全員、増減・編集・分類・開場動画・特典の下限金額・写真の AI 補助は ADMIN だけ。
 * 平板は別の口（{@link CounterAgentPerkController}・{@code X-Counter-Key}）。
 */
@RestController
@RequestMapping("/counter-perks")
@RequiredArgsConstructor
public class CounterPerkController {

    private final CounterPerkService perks;
    private final CounterPerkPhotoAiService photoAi;
    private final CurrentActorService actors;

    public record EnabledIn(Boolean enabled) {}
    public record OrderIn(List<Long> ids) {}
    public record VideoIn(String video) {}

    public record DisplayModeIn(String mode) {}
    public record SpecialMinIn(Integer yen) {}
    public record PickTimeoutIn(Integer sec) {}
    public record PhotoAssistIn(String photoBase64, String photoContentType) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public CounterPerkService.AdminState state() {
        return perks.adminState();
    }

    @RequireRole("ADMIN")
    @PostMapping
    public CounterPerkService.Perk create(@RequestBody CounterPerkService.PerkIn in, HttpServletRequest http) {
        return perks.create(in, actors.requireAdmin(http).loginCode());
    }

    @RequireRole("ADMIN")
    @PutMapping("/{id}")
    public CounterPerkService.Perk update(@PathVariable long id, @RequestBody CounterPerkService.PerkIn in, HttpServletRequest http) {
        return perks.update(id, in, actors.requireAdmin(http).loginCode());
    }

    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable long id, HttpServletRequest http) {
        actors.requireAdmin(http);
        perks.delete(id);
        return ResponseEntity.noContent().build();
    }

    /** 開閉は操作員も（大王「开关全员」） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PutMapping("/{id}/enabled")
    public CounterPerkService.Perk enabled(@PathVariable long id, @RequestBody EnabledIn in, HttpServletRequest http) {
        if (in == null || in.enabled() == null) throw new IllegalArgumentException("enabled が要ります");
        return perks.setEnabled(id, in.enabled(), actors.requireActor(http).loginCode());
    }

    @RequireRole("ADMIN")
    @PutMapping("/order")
    public List<CounterPerkService.Perk> order(@RequestBody OrderIn in, HttpServletRequest http) {
        return perks.reorder(in == null ? null : in.ids(), actors.requireAdmin(http).loginCode());
    }

    @RequireRole("ADMIN")
    @PostMapping("/categories")
    public CounterPerkService.Category createCategory(@RequestBody CounterPerkService.CategoryIn in, HttpServletRequest http) {
        return perks.createCategory(in, actors.requireAdmin(http).loginCode());
    }

    @RequireRole("ADMIN")
    @PutMapping("/categories/{id}")
    public CounterPerkService.Category updateCategory(@PathVariable long id, @RequestBody CounterPerkService.CategoryIn in,
                                                      HttpServletRequest http) {
        return perks.updateCategory(id, in, actors.requireAdmin(http).loginCode());
    }

    @RequireRole("ADMIN")
    @DeleteMapping("/categories/{id}")
    public ResponseEntity<Void> deleteCategory(@PathVariable long id, HttpServletRequest http) {
        actors.requireAdmin(http);
        perks.deleteCategory(id);
        return ResponseEntity.noContent().build();
    }

    @RequireRole("ADMIN")
    @PutMapping("/video")
    public VideoIn video(@RequestBody VideoIn in, HttpServletRequest http) {
        return new VideoIn(perks.setOpenVideo(in == null ? null : in.video(), actors.requireAdmin(http).loginCode()));
    }

    /** 特典の表示 新版／旧版／関（V238・大王 2026-12-09 ⑬）。読みは一覧（GET）と平板の盆 */
    @RequireRole("ADMIN")
    @PutMapping("/display-mode")
    public DisplayModeIn displayMode(@RequestBody DisplayModeIn in, HttpServletRequest http) {
        return new DisplayModeIn(perks.setDisplayMode(in == null ? null : in.mode(), actors.requireAdmin(http).loginCode()));
    }

    /** 特典を出す金額の下限（大王 2026-10-28「做成后台可调」）。読みは一覧（GET）と平板の盆 */
    @RequireRole("ADMIN")
    @PutMapping("/special-min")
    public SpecialMinIn specialMin(@RequestBody SpecialMinIn in, HttpServletRequest http) {
        return new SpecialMinIn(perks.setSpecialMinYen(in == null ? null : in.yen(), actors.requireAdmin(http).loginCode()));
    }

    /** 盆で待つ秒数（V226・大王 2026-11-23「下拉选秒数」）。読みは一覧（GET）と平板の盆 */
    @RequireRole("ADMIN")
    @PutMapping("/pick-timeout")
    public PickTimeoutIn pickTimeout(@RequestBody PickTimeoutIn in, HttpServletRequest http) {
        return new PickTimeoutIn(perks.setPickTimeoutSec(in == null ? null : in.sec(), actors.requireAdmin(http).loginCode()));
    }

    /**
     * 🔴 写真は毎回取り直させる（noCache）。URL に版が無いので max-age を付けると、写真を差し替えても
     * 管理頁・PC の札が最大 1 日 古い写真のまま（2026-11-23 本番で差し替えて実測）。盆の写真は data URL 同梱なので無関係。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{id}/photo")
    public ResponseEntity<byte[]> photo(@PathVariable long id) {
        return perks.photo(id)
                .map(p -> ResponseEntity.ok()
                        .contentType(MediaType.parseMediaType(p.contentType()))
                        .cacheControl(CacheControl.noCache().cachePrivate())
                        .body(p.bytes()))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /** 修図＋品名の読み取り。保存しない（「用这张」を押したら前端が PUT で送る）。鍵が無い・失敗でも 200 */
    @RequireRole("ADMIN")
    @PostMapping("/photo-assist")
    public CounterPerkPhotoAiService.Assist photoAssist(@RequestBody PhotoAssistIn in, HttpServletRequest http) {
        actors.requireAdmin(http);
        if (in == null) throw new IllegalArgumentException("写真が空です");
        return photoAi.assist(in.photoBase64(), in.photoContentType());
    }

    /** PC が客の選んだ品の名前を言う声（OCR配音が作る・出来ていなければ 404 → PC は pc_perk_generic） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{id}/name-voice")
    public ResponseEntity<byte[]> nameVoice(@PathVariable long id) {
        return perks.readyVoice(id)
                .map(mp3 -> ResponseEntity.ok()
                        .contentType(MediaType.parseMediaType("audio/mpeg"))
                        .cacheControl(CacheControl.noCache())
                        .body(mp3))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
