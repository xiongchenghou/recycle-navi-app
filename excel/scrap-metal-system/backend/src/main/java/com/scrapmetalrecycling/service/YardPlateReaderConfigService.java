package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigDTO;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigUpdateRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

/**
 * 「看车牌」・F8 のナンバー読み取りモデルの選択（V234・単一行 {@code yard_plate_reader_config}）。
 *
 * <p>大王 2026-12-05 問答卡「先做开关，Vision 过关再放（推荐）」: 会社設定の画面で Haiku／Sonnet を選ぶ。
 * Google Cloud Vision は読める数が Sonnet の半分ほど（12-05 の全景 80 枚で実測）なので、
 * 追いつくまで {@link #CHOICES} に入れない。</p>
 *
 * <p>{@link IdDocumentOcrProviderService} と同じ型: <b>毎回読む</b>（再起動なしで切り替わる）・
 * 読めなければ設定ファイルの既定へ倒す（読み取りを止めない）・時刻はアプリが JST で書く。</p>
 */
@Service
@Slf4j
public class YardPlateReaderConfigService {

    /** 画面が選ばせてよいモデル。順番そのままで画面に出る */
    public static final List<String> CHOICES = List.of("claude-haiku-5-5", "claude-sonnet-5-5");
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final String defaultModel;
    private final AnthropicYardPlateReader anthropic;

    public YardPlateReaderConfigService(JdbcTemplate jdbc,
                                        @Value("${app.yard.read.model:claude-haiku-5-5}") String defaultModel,
                                        AnthropicYardPlateReader anthropic) {
        this.jdbc = jdbc;
        this.defaultModel = defaultModel;
        this.anthropic = anthropic;
    }

    /**
     * いま使うモデル。<b>毎回読む</b>。画面で選ばれていない・読めない・知らない名前なら設定ファイルの既定。
     * 例外は投げない —— 設定の欠落で読み取りごと止めない。
     */
    public String effectiveModel() {
        try {
            List<String> rows = jdbc.queryForList(
                    "SELECT model FROM yard_plate_reader_config WHERE id = 1", String.class);
            String picked = rows.isEmpty() ? null : rows.getFirst();
            if (picked == null || picked.isBlank()) return defaultModel;
            if (!CHOICES.contains(picked)) {
                log.warn("yard plate reader model unknown; falling back to the default");
                return defaultModel;
            }
            return picked;
        } catch (RuntimeException e) {
            log.warn("yard plate reader model could not be read type={}; falling back to the default",
                    e.getClass().getSimpleName());
            return defaultModel;
        }
    }

    @Transactional(readOnly = true)
    public YardPlateReaderConfigDTO get() {
        return load();
    }

    /**
     * 切り替える。選べない名前は 400 相当（{@link IllegalArgumentException}）——
     * 打ち間違いが入ると読み取りが全便失敗し、画面には「読めない」としか出ない。
     * 同じ値への保存は UPDATE を空振りさせて {@code updated_at/by} を動かさない。
     */
    @Transactional
    public YardPlateReaderConfigDTO save(YardPlateReaderConfigUpdateRequest request, CurrentActor actor) {
        String model = request == null || request.model() == null ? "" : request.model().trim();
        if (!CHOICES.contains(model)) {
            throw new IllegalArgumentException("選べないモデルです: " + model);
        }
        String by = actor == null ? null : actor.loginCode();
        if (by == null || by.isBlank()) {
            throw new IllegalArgumentException("切り替えた操作員が特定できません");
        }
        int changed = jdbc.update(
                "UPDATE yard_plate_reader_config SET model = ?, updated_at = ?, updated_by = ? "
                        + "WHERE id = 1 AND model IS DISTINCT FROM ?",
                model, LocalDateTime.now(JST), by, model);
        log.info("yard plate reader model set to {} by {} changed={}", model, by, changed);
        return load();
    }

    private YardPlateReaderConfigDTO load() {
        List<YardPlateReaderConfigDTO> rows = jdbc.query(
                "SELECT model, updated_at, updated_by FROM yard_plate_reader_config WHERE id = 1",
                (rs, n) -> {
                    String model = rs.getString("model");
                    return new YardPlateReaderConfigDTO(
                            model,
                            model != null && CHOICES.contains(model) ? model : defaultModel,
                            CHOICES,
                            anthropic.isConfigured(),
                            rs.getObject("updated_at", LocalDateTime.class),
                            rs.getString("updated_by"));
                });
        if (rows.isEmpty()) {
            throw new IllegalStateException("ナンバー読み取り設定の初期行がありません");
        }
        return rows.getFirst();
    }
}
