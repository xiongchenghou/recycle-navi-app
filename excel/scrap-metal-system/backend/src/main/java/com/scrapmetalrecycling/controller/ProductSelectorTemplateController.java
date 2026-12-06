package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService.EventView;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService.Result;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService.SaveMeta;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService.TemplateView;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService.VersionView;
import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 商品選択の模板（全店共用・永久保存・裁定 201〔仮番〕）。
 *
 * <p>🔴 <b>消す経路は無い</b>: 「削除」は回収箱へ入れる POST だけで、HTTP DELETE も版を書き換える口も作らない。
 * 誰が（actor）はログイン中の人から取り、body の名前（signedName）は本人が選んだ名乗りとして別に控える。
 * 役割は ADMIN・OPERATOR（開単する人）。外場の端末は入れない。</p>
 */
@RestController
@RequestMapping("/product-selector-templates")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class ProductSelectorTemplateController {

    private final CurrentActorService actors;
    private final ProductSelectorTemplateService service;

    @GetMapping
    public List<Map<String, Object>> list(HttpServletRequest request) {
        actors.requireActor(request);
        return service.list().stream().map(ProductSelectorTemplateController::template).toList();
    }

    /** body: {name, snapshot, import?: boolean, signedName?, browser?, viewportW?, viewportH?, note?} */
    @PostMapping
    public Map<String, Object> create(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return result(service.create(actor, str(body, "name"), body.get("snapshot"), meta(body), Boolean.TRUE.equals(body.get("import"))));
    }

    @PostMapping("/{id}/versions")
    public Map<String, Object> save(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest request) {
        return result(service.save(actors.requireActor(request), id, body.get("snapshot"), meta(body)));
    }

    /** body: {versionNo} */
    @PostMapping("/{id}/revert")
    public Map<String, Object> revert(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest request) {
        Object v = body.get("versionNo");
        if (!(v instanceof Number n)) throw new IllegalArgumentException("戻す版（versionNo）を指定してください");
        return result(service.revert(actors.requireActor(request), id, n.intValue(), meta(body)));
    }

    @PutMapping("/{id}/name")
    public Map<String, Object> rename(@PathVariable long id, @RequestBody Map<String, Object> body, HttpServletRequest request) {
        return result(service.rename(actors.requireActor(request), id, str(body, "name"), meta(body)));
    }

    @PostMapping("/{id}/lock")
    public Map<String, Object> lock(@PathVariable long id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest request) {
        return result(service.setLocked(actors.requireActor(request), id, true, meta(body)));
    }

    @PostMapping("/{id}/unlock")
    public Map<String, Object> unlock(@PathVariable long id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest request) {
        return result(service.setLocked(actors.requireActor(request), id, false, meta(body)));
    }

    /** 回収箱へ（完全削除ではない） */
    @PostMapping("/{id}/trash")
    public Map<String, Object> trash(@PathVariable long id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest request) {
        return result(service.delete(actors.requireActor(request), id, meta(body)));
    }

    @PostMapping("/{id}/restore")
    public Map<String, Object> restore(@PathVariable long id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest request) {
        return result(service.restore(actors.requireActor(request), id, meta(body)));
    }

    @GetMapping("/{id}/versions")
    public List<Map<String, Object>> versions(@PathVariable long id, HttpServletRequest request) {
        actors.requireActor(request);
        return service.versions(id).stream().map(ProductSelectorTemplateController::version).toList();
    }

    @GetMapping("/events")
    public List<Map<String, Object>> events(@RequestParam(required = false) Long templateId,
                                            @RequestParam(required = false) Integer limit, HttpServletRequest request) {
        actors.requireActor(request);
        return service.events(templateId, limit).stream().map(ProductSelectorTemplateController::event).toList();
    }

    // ── 形 ──

    private static String str(Map<String, Object> body, String key) {
        Object v = body == null ? null : body.get(key);
        return v instanceof String s ? s : null;
    }

    private static Integer integer(Map<String, Object> body, String key) {
        Object v = body == null ? null : body.get(key);
        return v instanceof Number n ? n.intValue() : null;
    }

    private static SaveMeta meta(Map<String, Object> body) {
        return new SaveMeta(str(body, "signedName"), str(body, "browser"), integer(body, "viewportW"), integer(body, "viewportH"), str(body, "note"));
    }

    private static String wire(LocalDateTime t) {
        return t == null ? null : t.atZone(JstBusinessDate.ZONE).format(JstBusinessDate.WIRE_DATE_TIME);
    }

    private static Map<String, Object> result(Result r) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("changed", r.changed());
        out.put("template", template(r.template()));
        return out;
    }

    private static Map<String, Object> template(TemplateView t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", t.id());
        m.put("name", t.name());
        m.put("locked", t.locked());
        m.put("deletedAt", wire(t.deletedAt()));
        m.put("deletedBy", t.deletedBy());
        m.put("createdAt", wire(t.createdAt()));
        m.put("createdBy", t.createdBy());
        m.put("updatedAt", wire(t.updatedAt()));
        m.put("current", t.current() == null ? null : version(t.current()));
        return m;
    }

    private static Map<String, Object> version(VersionView v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("versionNo", v.versionNo());
        m.put("snapshot", v.snapshot());
        m.put("contentHash", v.contentHash());
        m.put("viewportW", v.viewportW());
        m.put("viewportH", v.viewportH());
        m.put("note", v.note());
        m.put("savedBy", v.savedBy());
        m.put("signedName", v.signedName());
        m.put("savedBrowser", v.savedBrowser());
        m.put("savedAt", wire(v.savedAt()));
        return m;
    }

    private static Map<String, Object> event(EventView e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", e.id());
        m.put("templateId", e.templateId());
        m.put("templateName", e.templateName());
        m.put("kind", e.kind());
        m.put("versionNo", e.versionNo());
        m.put("detail", e.detail());
        m.put("actor", e.actor());
        m.put("signedName", e.signedName());
        m.put("savedBrowser", e.savedBrowser());
        m.put("at", wire(e.at()));
        return m;
    }
}
