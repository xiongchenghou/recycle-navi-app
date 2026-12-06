package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.PcTraceRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 事務所 PC の開単の操作の軌跡（大王 2026-10-22「开单过程完整轨迹＋每日自我诊断」）。
 *
 * <p>前端が「どの欄をどの順に触り、どこで止まり、何を直し、何に止められたか」を束で送る。
 * 🔴 <b>客の資料は原样で受ける</b>（Q1）ので、読めるのは ADMIN だけ・90 日で消す。
 * 一方で<b>受けないもの</b>: パスワード・PIN・ワンタイムコードの欄（{@link PcTraceSecretFields}）、
 * 証件の影像、OCR が自動で埋めた値（{@code value_source='OCR'} と受付の id だけ残す）。</p>
 *
 * <p>受け口は営業を止めない側: 長い値・大きい meta・範囲外の停留は<b>切って受ける</b>（束ごと 400 にしない）。
 * 1 件の形が悪ければその件だけ捨てる。400 にするのは束の件数が上限を超えたときと、束の持ち主が無いときだけ。</p>
 */
@Slf4j
@Service
public class PcTraceService {

    static final Set<String> TYPES = Set.of(
            "TRACE_START", "TRACE_END", "TAB_SWITCH", "DIALOG_OPEN", "DIALOG_CLOSE", "PAGE_HIDE", "PAGE_SHOW",
            "FIELD", "CLICK", "KEY", "LAYOUT", "SCROLL", "VALIDATION_BLOCK", "API", "ERROR", "MILESTONE", "IDLE");
    static final Set<String> VALUE_SOURCES = Set.of("TYPED", "OCR", "PICKED", "PASTED", "AUTO");
    static final int MAX_BATCH = 200;
    /** value_before / value_after の上限（字）。超えたら切って受ける */
    static final int MAX_VALUE_CHARS = 2048;
    /** meta の上限（UTF-8 のバイト）。超えたら {@code {"truncated":true}} に置き換える */
    static final int MAX_META_BYTES = 4096;
    static final String META_TRUNCATED = "{\"truncated\":true}";
    static final int MAX_DWELL_MS = 3_600_000;
    /** 端末の時計がこれ以上ずれていたら受け取った時刻で書く（{@link CounterUxEventService#MAX_SKEW_MS} と同じ） */
    static final long MAX_SKEW_MS = 10 * 60 * 1000L;
    static final int MAX_TARGET = 120;
    static final int MAX_FIELD = 80;
    static final int MAX_TAB_KEY = 64;
    static final int MAX_VERSION = 48;
    static final String UNKNOWN_VERSION = "unknown";
    static final int MIN_RETENTION_DAYS = 1;
    static final int MAX_RETENTION_DAYS = 365;

    private final PcTraceRepository repo;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public PcTraceService(PcTraceRepository repo, ObjectMapper mapper) {
        this(repo, mapper, Clock.system(JstBusinessDate.ZONE));
    }

    PcTraceService(PcTraceRepository repo, ObjectMapper mapper, Clock clock) {
        this.repo = repo;
        this.mapper = mapper;
        this.clock = clock;
    }

    public record EventIn(UUID eventUid, UUID traceId, String pcTabKey, Long slipId, UUID counterSessionId,
                          Boolean isTest, String type, String target, String field, String valueSource,
                          String valueBefore, String valueAfter, Map<String, Object> meta, Integer dwellMs,
                          Long clientTs) { }

    public record BatchIn(String appVersion, UUID browserId, List<EventIn> events) { }

    public record Accepted(int accepted, int dropped) { }

    public record SettingsIn(Boolean enabled, Integer retentionDays) { }

    public record SettingsOut(boolean enabled, int retentionDays, LocalDateTime updatedAt, String updatedBy) { }

    /** ADMIN が読む 1 件。camelCase は前端との約束 */
    public record EventOut(long id, UUID eventUid, UUID traceId, String pcTabKey, Long slipId,
                           UUID counterSessionId, boolean isTest, String operatorLoginCode, UUID browserId,
                           String appVersion, String type, String target, String field, String valueSource,
                           String valueBefore, String valueAfter, JsonNode meta, Integer dwellMs, long clientTs,
                           LocalDateTime occurredAt, LocalDateTime receivedAt) { }

    public Accepted append(CurrentActor actor, String appVersion, UUID browserId, List<EventIn> events) {
        if (events == null || events.isEmpty()) return new Accepted(0, 0);
        if (events.size() > MAX_BATCH) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "一度に送れるのは " + MAX_BATCH + " 件までです");
        }
        if (browserId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "browserId がありません");
        }
        // 閉じている間は何も書かない（前端も送らないが、設定を読み損ねた古い画面が送ってくる日がある）
        if (!repo.loadSettings().enabled()) return new Accepted(0, events.size());

        String version = cut(appVersion, MAX_VERSION);
        if (version == null || version.isBlank()) version = UNKNOWN_VERSION;
        long nowMs = clock.millis();
        LocalDateTime received = toJst(nowMs);
        String loginCode = actor == null ? null : actor.loginCode();
        List<PcTraceRepository.Row> rows = new ArrayList<>();
        int dropped = 0;
        for (EventIn e : events) {
            PcTraceRepository.Row row = toRow(loginCode, version, browserId, e, nowMs, received);
            if (row == null) dropped++;
            else rows.add(row);
        }
        int inserted = rows.isEmpty() ? 0 : repo.insertAll(rows);
        return new Accepted(inserted, dropped);
    }

    private PcTraceRepository.Row toRow(String loginCode, String version, UUID browserId, EventIn e, long nowMs,
                                        LocalDateTime received) {
        if (e == null || e.eventUid() == null || e.traceId() == null || e.clientTs() == null) return null;
        if (e.type() == null || !TYPES.contains(e.type())) return null;
        if (e.valueSource() != null && !VALUE_SOURCES.contains(e.valueSource())) return null;
        // 🔴 秘密の欄は切り詰める前の生の名前で見る（長い名前の後ろに隠れた pin を取りこぼさない）
        if (PcTraceSecretFields.isSecret(e.field(), e.target())) return null;
        boolean ocr = "OCR".equals(e.valueSource());
        Integer dwell = e.dwellMs() != null && e.dwellMs() >= 0 && e.dwellMs() <= MAX_DWELL_MS ? e.dwellMs() : null;
        long ts = Math.abs(e.clientTs() - nowMs) > MAX_SKEW_MS ? nowMs : e.clientTs();
        return new PcTraceRepository.Row(e.eventUid(), e.traceId(), cut(e.pcTabKey(), MAX_TAB_KEY), e.slipId(),
                e.counterSessionId(), Boolean.TRUE.equals(e.isTest()), loginCode, browserId, version, e.type(),
                cut(e.target(), MAX_TARGET), cut(e.field(), MAX_FIELD), e.valueSource(),
                // 🔴 OCR が自動で埋めた値は持たない（来源の印と受付の id だけ）
                ocr ? null : cut(e.valueBefore(), MAX_VALUE_CHARS),
                ocr ? null : cut(e.valueAfter(), MAX_VALUE_CHARS),
                metaJson(e.meta()), dwell, e.clientTs(), toJst(ts), received);
    }

    /** meta を JSON 文字列に。4KB 超・直列化できない・NUL を含む（jsonb が拒む）ときは目印だけにする */
    private String metaJson(Map<String, Object> meta) {
        if (meta == null) return null;
        try {
            String json = mapper.writeValueAsString(meta);
            if (json.getBytes(StandardCharsets.UTF_8).length > MAX_META_BYTES || json.contains("\\u0000")) {
                return META_TRUNCATED;
            }
            return json;
        } catch (JsonProcessingException ex) {
            return META_TRUNCATED;
        }
    }

    /** NUL を除き（PostgreSQL の text が拒む）、{@code max} 字で切る。サロゲートペアは割らない */
    static String cut(String s, int max) {
        if (s == null) return null;
        String t = s.indexOf('\u0000') >= 0 ? s.replace("\u0000", "") : s;
        if (t.length() <= max) return t;
        int end = max;
        if (Character.isHighSurrogate(t.charAt(end - 1))) end--;
        return t.substring(0, end);
    }

    private static LocalDateTime toJst(long epochMs) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(epochMs), JstBusinessDate.ZONE);
    }

    // ---- 設定 ----

    public SettingsOut settings() {
        PcTraceRepository.Settings s = repo.loadSettings();
        return new SettingsOut(s.enabled(), s.retentionDays(), s.updatedAt(), s.updatedBy());
    }

    public SettingsOut updateSettings(CurrentActor admin, SettingsIn in) {
        if (in == null || in.enabled() == null || in.retentionDays() == null
                || in.retentionDays() < MIN_RETENTION_DAYS || in.retentionDays() > MAX_RETENTION_DAYS) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "保存日数は " + MIN_RETENTION_DAYS + "〜" + MAX_RETENTION_DAYS + " 日で指定してください");
        }
        repo.updateSettings(in.enabled(), in.retentionDays(), admin.loginCode(), LocalDateTime.now(clock));
        return settings();
    }

    // ---- 読み出し（ADMIN） ----

    public List<EventOut> trace(UUID traceId) {
        return repo.byTrace(traceId).stream().map(this::out).toList();
    }

    private EventOut out(PcTraceRepository.Stored s) {
        PcTraceRepository.Row r = s.row();
        return new EventOut(s.id(), r.eventUid(), r.traceId(), r.pcTabKey(), r.slipId(), r.counterSessionId(),
                r.isTest(), r.operatorLoginCode(), r.browserId(), r.appVersion(), r.eventType(), r.target(),
                r.field(), r.valueSource(), r.valueBefore(), r.valueAfter(), parse(r.metaJson()), r.dwellMs(),
                r.clientTs(), r.occurredAt(), r.receivedAt());
    }

    private JsonNode parse(String json) {
        if (json == null) return null;
        try {
            return mapper.readTree(json);
        } catch (JsonProcessingException ex) {
            return null;
        }
    }

    // ---- 削除 ----

    /** 毎時 35 分（JST）に、設定の保存日数を過ぎた件を消す。記録を閉じていても期限は効かせる */
    @Scheduled(cron = "0 35 * * * *", zone = "Asia/Tokyo")
    public void purgeExpired() {
        try {
            int days = repo.loadSettings().retentionDays();
            int n = repo.deleteOccurredBefore(LocalDateTime.now(clock).minusDays(days));
            if (n > 0) log.info("pc trace purge: deleted {} events older than {} days", n, days);
        } catch (RuntimeException ex) {
            log.warn("pc trace purge failed: {}", ex.toString());
        }
    }

    /**
     * 顧客を物理削除するとき、その顧客の伝票に紐付いた軌跡も消す（客の資料を原样で持つ表なので、
     * 客が消えたら残さない）。<b>別の取引</b>で動かす —— ここの失敗が顧客の削除の取引を壊さないように。
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public int purgeForCustomer(long customerId) {
        return repo.deleteBySlipsOfCustomer(customerId);
    }
}
