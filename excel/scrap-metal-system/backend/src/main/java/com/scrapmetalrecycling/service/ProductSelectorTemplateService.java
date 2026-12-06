package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository.EventRow;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository.NewVersion;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository.TemplateRow;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository.VersionRow;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 商品選択の模板を全店で共用し、<b>永久に</b>残す（裁定 201〔仮番〕・大王 2026-11-06「全按推荐」）。
 *
 * <ul>
 *   <li>保存は新しい版。中身が今の版と同じなら版を作らない（{@code unchanged=true}）</li>
 *   <li>旧い版へ戻すのも新しい版（戻す前の版は残る）</li>
 *   <li>削除は回収箱（deleted_at）だけ。完全削除の経路は作らない</li>
 *   <li>🔒 錠: 錠の模板は保存・戻す・改名・削除を断る（別名保存＝新しい模板は出来る）。解錠に密码は無い（確認と記録で守る）</li>
 *   <li>誰が: actor は JWT から引き直した login_code。signedName は本人が選んだ名前（名乗り）で、そうと分かるように別の列</li>
 * </ul>
 * 役割では止めない（店の 2 アカウントはどちらも ADMIN）。止める代わりに版と記録で戻せるようにする。
 */
@Service
public class ProductSelectorTemplateService {

    public static final int MAX_SNAPSHOT_BYTES = 16 * 1024;
    public static final int NAME_MAX = 12;
    public static final int SIGNED_NAME_MAX = 20;
    public static final int BROWSER_MAX = 64;
    public static final int NOTE_MAX = 80;
    public static final int EVENTS_MAX = 200;

    /** 状態のせいで断る（前端は code を見て言い分けを出す）。409 */
    public static class TemplateStateException extends RuntimeException {
        public static final String LOCKED = "TEMPLATE_LOCKED";
        public static final String DELETED = "TEMPLATE_DELETED";
        private final String code;

        public TemplateStateException(String code, String message) {
            super(message);
            this.code = code;
        }

        public String getCode() {
            return code;
        }
    }

    /** 保存の付帯情報（どれも任意）。viewport は保存した画面の大きさ（放不下の判定の手掛かり） */
    public record SaveMeta(String signedName, String browser, Integer viewportW, Integer viewportH, String note) {
        public static SaveMeta empty() {
            return new SaveMeta(null, null, null, null, null);
        }
    }

    public record VersionView(int versionNo, Map<String, Object> snapshot, String contentHash, Integer viewportW, Integer viewportH,
                              String note, String savedBy, String signedName, String savedBrowser, LocalDateTime savedAt) { }

    public record TemplateView(long id, String name, boolean locked, LocalDateTime deletedAt, String deletedBy,
                               LocalDateTime createdAt, String createdBy, LocalDateTime updatedAt, VersionView current) { }

    /** @param changed false＝中身が同じで版を作らなかった（取り込みで同じ中身の模板があったときも false） */
    public record Result(TemplateView template, boolean changed) { }

    public record EventView(long id, long templateId, String templateName, String kind, Integer versionNo, String detail,
                            String actor, String signedName, String savedBrowser, LocalDateTime at) { }

    private final ProductSelectorTemplateRepository repo;
    private final ObjectMapper mapper;

    public ProductSelectorTemplateService(ProductSelectorTemplateRepository repo, ObjectMapper mapper) {
        this.repo = repo;
        this.mapper = mapper;
    }

    // ── 読む ──

    public List<TemplateView> list() {
        return repo.findAllWithCurrent().stream().map(r -> view(r.template(), r.current())).toList();
    }

    public List<VersionView> versions(long id) {
        requireTemplate(id);
        return repo.findVersions(id).stream().map(this::view).toList();
    }

    public List<EventView> events(Long templateId, Integer limit) {
        int n = limit == null ? 50 : Math.max(1, Math.min(EVENTS_MAX, limit));
        return repo.findEvents(templateId, n).stream().map(ProductSelectorTemplateService::view).toList();
    }

    // ── 書く ──

    /** 新しい模板（v1）。{@code importing=true} は各電脳の旧い localStorage の取り込み: 同じ中身が既にあればそれを返し作らない */
    @Transactional
    public Result create(CurrentActor actor, String name, Object snapshot, SaveMeta meta, boolean importing) {
        String json = canonicalSnapshot(snapshot);
        String hash = hashOf(json);
        if (importing) {
            // 錠を取ってから探す（READ COMMITTED は文ごとに新しい快照なので、先に入った方の commit が見える）。
            // 普通の作成・別名で保存は同じ中身でも作ってよいので錠を取らない
            repo.lockImportOf(hash);
            for (var r : repo.findAllWithCurrent()) {
                if (r.template().deletedAt() == null && r.current() != null && r.current().contentHash().equals(hash)) {
                    return new Result(view(r.template(), r.current()), false);
                }
            }
        }
        LocalDateTime now = now();
        String who = who(actor);
        SaveMeta m = clean(meta);
        long id = repo.insertTemplate(cleanName(name), now, who);
        repo.insertVersion(id, new NewVersion(1, json, hash, m.viewportW(), m.viewportH(), m.note(), who, m.signedName(), m.browser(), now));
        repo.insertEvent(id, importing ? "IMPORT" : "CREATE", 1, "", who, m.signedName(), m.browser(), now);
        return new Result(get(id), true);
    }

    /** 保存＝新しい版。中身が今の版と同じなら何もしない */
    @Transactional
    public Result save(CurrentActor actor, long id, Object snapshot, SaveMeta meta) {
        TemplateRow t = requireWritable(id);
        String json = canonicalSnapshot(snapshot);
        return appendVersion(actor, t, json, clean(meta), "SAVE", "");
    }

    /** 旧い版へ戻す＝その版の中身で新しい版を作る（間の版も残る） */
    @Transactional
    public Result revert(CurrentActor actor, long id, int versionNo, SaveMeta meta) {
        TemplateRow t = requireWritable(id);
        VersionRow from = repo.findVersion(id, versionNo)
                .orElseThrow(() -> new ResourceNotFoundException("その版はありません: v" + versionNo));
        SaveMeta m = clean(meta);
        SaveMeta withNote = new SaveMeta(m.signedName(), m.browser(), from.viewportW(), from.viewportH(), clip("v" + versionNo + " へ戻す", NOTE_MAX));
        return appendVersion(actor, t, from.snapshotJson(), withNote, "REVERT", "v" + versionNo);
    }

    @Transactional
    public Result rename(CurrentActor actor, long id, String name, SaveMeta meta) {
        TemplateRow t = requireWritable(id);
        String next = cleanName(name);
        if (next.equals(t.name())) return new Result(get(id), false);
        LocalDateTime now = now();
        SaveMeta m = clean(meta);
        repo.setName(id, next, now);
        repo.insertEvent(id, "RENAME", t.currentVersionNo(), clip("「" + t.name() + "」→「" + next + "」", 200), who(actor), m.signedName(), m.browser(), now);
        return new Result(get(id), true);
    }

    /** 錠をかける／外す。外すのに密码は無い（前端が一度確かめ、ここで記録を残す） */
    @Transactional
    public Result setLocked(CurrentActor actor, long id, boolean locked, SaveMeta meta) {
        TemplateRow t = repo.findForUpdate(id).orElseThrow(() -> notFound(id));
        if (t.deletedAt() != null) throw deleted();
        if (t.locked() == locked) return new Result(get(id), false);
        LocalDateTime now = now();
        SaveMeta m = clean(meta);
        repo.setLocked(id, locked, now);
        repo.insertEvent(id, locked ? "LOCK" : "UNLOCK", t.currentVersionNo(), "", who(actor), m.signedName(), m.browser(), now);
        return new Result(get(id), true);
    }

    /** 回収箱へ。錠の模板は断る。もう回収箱にあれば何もしない */
    @Transactional
    public Result delete(CurrentActor actor, long id, SaveMeta meta) {
        TemplateRow t = repo.findForUpdate(id).orElseThrow(() -> notFound(id));
        if (t.deletedAt() != null) return new Result(get(id), false);
        if (t.locked()) throw locked();
        LocalDateTime now = now();
        SaveMeta m = clean(meta);
        String who = who(actor);
        repo.setDeleted(id, now, who, now);
        repo.insertEvent(id, "DELETE", t.currentVersionNo(), "", who, m.signedName(), m.browser(), now);
        return new Result(get(id), true);
    }

    @Transactional
    public Result restore(CurrentActor actor, long id, SaveMeta meta) {
        TemplateRow t = repo.findForUpdate(id).orElseThrow(() -> notFound(id));
        if (t.deletedAt() == null) return new Result(get(id), false);
        LocalDateTime now = now();
        SaveMeta m = clean(meta);
        repo.setDeleted(id, null, null, now);
        repo.insertEvent(id, "RESTORE", t.currentVersionNo(), "", who(actor), m.signedName(), m.browser(), now);
        return new Result(get(id), true);
    }

    // ── 内側 ──

    private Result appendVersion(CurrentActor actor, TemplateRow t, String json, SaveMeta m, String kind, String detail) {
        String hash = hashOf(json);
        VersionRow cur = repo.findVersion(t.id(), t.currentVersionNo()).orElse(null);
        if (cur != null && cur.contentHash().equals(hash)) return new Result(get(t.id()), false);
        LocalDateTime now = now();
        String who = who(actor);
        int next = t.currentVersionNo() + 1;
        repo.insertVersion(t.id(), new NewVersion(next, json, hash, m.viewportW(), m.viewportH(), m.note(), who, m.signedName(), m.browser(), now));
        repo.setCurrentVersion(t.id(), next, now);
        repo.insertEvent(t.id(), kind, next, detail, who, m.signedName(), m.browser(), now);
        return new Result(get(t.id()), true);
    }

    private TemplateRow requireWritable(long id) {
        TemplateRow t = repo.findForUpdate(id).orElseThrow(() -> notFound(id));
        if (t.deletedAt() != null) throw deleted();
        if (t.locked()) throw locked();
        return t;
    }

    private void requireTemplate(long id) {
        if (repo.find(id).isEmpty()) throw notFound(id);
    }

    private TemplateView get(long id) {
        TemplateRow t = repo.find(id).orElseThrow(() -> notFound(id));
        return view(t, repo.findVersion(id, t.currentVersionNo()).orElse(null));
    }

    private static ResourceNotFoundException notFound(long id) {
        return new ResourceNotFoundException("模板がありません: " + id);
    }

    private static TemplateStateException locked() {
        return new TemplateStateException(TemplateStateException.LOCKED, "錠のかかった模板は変えられません。別名で保存してください");
    }

    private static TemplateStateException deleted() {
        return new TemplateStateException(TemplateStateException.DELETED, "この模板は回収箱にあります。先に元へ戻してください");
    }

    private static LocalDateTime now() {
        return LocalDateTime.now(JstBusinessDate.ZONE);
    }

    private static String who(CurrentActor actor) {
        String code = actor == null || actor.loginCode() == null ? "" : actor.loginCode().trim();
        if (!code.isEmpty()) return clip(code, 64);
        return actor != null && actor.operatorId() != null ? "id" + actor.operatorId() : "unknown";
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        String t = s.replace("\u0000", "").strip(); // text 列は U+0000 を受けない（入れると 500）。画面に見えない文字なので落とす
        return t.codePointCount(0, t.length()) <= max ? t : t.substring(0, t.offsetByCodePoints(0, max));
    }

    static String cleanName(String name) {
        return clip(name, NAME_MAX);
    }

    private static SaveMeta clean(SaveMeta m) {
        SaveMeta x = m == null ? SaveMeta.empty() : m;
        return new SaveMeta(clip(x.signedName(), SIGNED_NAME_MAX), clip(x.browser(), BROWSER_MAX),
                viewport(x.viewportW()), viewport(x.viewportH()), clip(x.note(), NOTE_MAX));
    }

    private static Integer viewport(Integer v) {
        return v == null || v <= 0 || v > 20000 ? null : v;
    }

    /**
     * 中身を検めて、鍵の順を揃えた JSON にする（同じ中身なら同じ文字列＝同じ hash）。
     * 受けるのは object で 16KB まで。layout は null か {cols: 整数の列の列, cats?: object}。
     */
    String canonicalSnapshot(Object snapshot) {
        if (!(snapshot instanceof Map<?, ?>)) throw new IllegalArgumentException("模板の中身は JSON object で渡してください");
        JsonNode node = mapper.valueToTree(snapshot);
        JsonNode layout = node.get("layout");
        if (layout != null && !layout.isNull()) {
            JsonNode cols = layout.get("cols");
            if (cols == null || !cols.isArray() || cols.size() > 24) throw new IllegalArgumentException("模板の配置（layout.cols）が読めません");
            for (JsonNode c : cols) {
                if (!c.isArray()) throw new IllegalArgumentException("模板の配置（layout.cols）が読めません");
                for (JsonNode idNode : c) if (!idNode.isIntegralNumber()) throw new IllegalArgumentException("模板の配置に品目 id 以外が入っています");
            }
        }
        String json;
        try {
            json = mapper.writeValueAsString(sorted(node));
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("模板の中身を JSON にできません");
        }
        // PostgreSQL の jsonb は U+0000 を受けない。素通しすると DB で落ちて 500。
        // 🔴 JSON の文字列で "\\u0000" を探さない: 文字どおりの逆斜線＋「u0000」（NUL ではない）まで止めてしまう（Codex P2）
        if (hasNul(node)) throw new IllegalArgumentException("模板の中身に使えない文字（U+0000）が入っています");
        if (json.getBytes(StandardCharsets.UTF_8).length > MAX_SNAPSHOT_BYTES) {
            throw new IllegalArgumentException("模板の中身が大きすぎます（上限 " + (MAX_SNAPSHOT_BYTES / 1024) + "KB）");
        }
        return json;
    }

    /** 鍵の名前と文字列の値に本物の U+0000 が在るか（object・配列は中まで見る） */
    private static boolean hasNul(JsonNode n) {
        if (n == null) return false;
        if (n.isTextual()) return n.textValue().indexOf('\u0000') >= 0;
        if (n.isObject()) {
            var it = n.fields();
            while (it.hasNext()) {
                var e = it.next();
                if (e.getKey().indexOf('\u0000') >= 0 || hasNul(e.getValue())) return true;
            }
            return false;
        }
        if (n.isArray()) {
            for (JsonNode c : n) if (hasNul(c)) return true;
        }
        return false;
    }

    /**
     * 同じ中身かどうかの鍵。🔴 layout.cats（品目→分類の写し）は比べない: 主档で分類を変えただけで「変わった」にしない（草稿の技術要点）。
     */
    String hashOf(String canonicalJson) {
        try {
            JsonNode node = mapper.readTree(canonicalJson);
            JsonNode layout = node.get("layout");
            if (layout instanceof ObjectNode o) o.remove("cats");
            byte[] d = MessageDigest.getInstance("SHA-256").digest(mapper.writeValueAsString(sorted(node)).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(d);
        } catch (JsonProcessingException | NoSuchAlgorithmException e) {
            throw new IllegalStateException("模板の中身を比べられません", e);
        }
    }

    /** object の鍵を辞書順に（入れ子も）。配列の順は意味があるので変えない */
    private Object sorted(JsonNode n) {
        if (n.isObject()) {
            TreeMap<String, Object> m = new TreeMap<>();
            Iterator<Map.Entry<String, JsonNode>> it = n.fields();
            while (it.hasNext()) {
                Map.Entry<String, JsonNode> e = it.next();
                m.put(e.getKey(), sorted(e.getValue()));
            }
            return m;
        }
        if (n.isArray()) {
            List<Object> l = new ArrayList<>();
            for (JsonNode x : n) l.add(sorted(x));
            return l;
        }
        return n;
    }

    private Map<String, Object> parse(String json) {
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> m = mapper.readValue(json, java.util.LinkedHashMap.class);
            return m;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("保存済みの模板を読めません", e);
        }
    }

    private TemplateView view(TemplateRow t, VersionRow v) {
        return new TemplateView(t.id(), t.name(), t.locked(), t.deletedAt(), t.deletedBy(), t.createdAt(), t.createdBy(),
                t.updatedAt(), v == null ? null : view(v));
    }

    private VersionView view(VersionRow v) {
        return new VersionView(v.versionNo(), parse(v.snapshotJson()), v.contentHash(), v.viewportW(), v.viewportH(), v.note(),
                v.savedBy(), v.signedName(), v.savedBrowser(), v.createdAt());
    }

    private static EventView view(EventRow e) {
        return new EventView(e.id(), e.templateId(), e.templateName(), e.kind(), e.versionNo(), e.detail(), e.actor(),
                e.signedName(), e.savedBrowser(), e.createdAt());
    }
}
