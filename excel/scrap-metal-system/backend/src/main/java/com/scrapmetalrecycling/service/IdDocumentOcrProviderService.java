package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderDTO;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderUpdateRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 身分証 OCR のエンジン選択（V92・単一行 {@code id_document_ocr_provider}）。
 *
 * <p>環境変数ではなく表に持つ理由: 切り替えに再起動が要らず、「今どちらが動いているか」を
 * 画面から確かめられる。V84 {@code scanner_agent_config} と同じ「単一行 + CHECK」の型。</p>
 *
 * <p>時刻は<b>アプリ側で JST を明示して</b>書く（本番 RDS は UTC）。
 * {@code updated_at} が NULL ＝「初期値のまま、まだ誰も切り替えていない」。</p>
 */
@Service
@Slf4j
public class IdDocumentOcrProviderService {

    public static final String DEFAULT_PROVIDER = AnthropicIdDocumentOcrClient.ID;
    static final Set<String> KNOWN = Set.of(AnthropicIdDocumentOcrClient.ID, GoogleVisionIdDocumentOcrClient.ID);
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final AnthropicIdDocumentOcrClient anthropic;
    private final GoogleVisionIdDocumentOcrClient google;

    public IdDocumentOcrProviderService(JdbcTemplate jdbc,
                                        AnthropicIdDocumentOcrClient anthropic,
                                        GoogleVisionIdDocumentOcrClient google) {
        this.jdbc = jdbc;
        this.anthropic = anthropic;
        this.google = google;
    }

    /**
     * いま選ばれているエンジンの識別子。<b>毎回読む</b>（再起動なしで切り替わる約束はここで守る）。
     * 行が無い・読めない場合は既定へ倒す —— OCR は保存を止めない側の機能なので、設定の欠落で
     * 読み取りごと止めない。
     */
    @Transactional(readOnly = true)
    public String current() {
        try {
            List<String> rows = jdbc.queryForList(
                    "SELECT provider FROM id_document_ocr_provider WHERE id = 1", String.class);
            if (rows.isEmpty() || rows.getFirst() == null || !KNOWN.contains(rows.getFirst())) {
                log.warn("id-document OCR provider row missing or unknown; falling back to {}", DEFAULT_PROVIDER);
                return DEFAULT_PROVIDER;
            }
            return rows.getFirst();
        } catch (RuntimeException e) {
            log.warn("id-document OCR provider could not be read type={}; falling back to {}",
                    e.getClass().getSimpleName(), DEFAULT_PROVIDER);
            return DEFAULT_PROVIDER;
        }
    }

    /**
     * 画面で選ばれているモデル（V107）。<b>毎回読む</b>。
     * 選ばれていなければ null —— 呼び出し側は設定ファイルの既定を使う。
     *
     * <p>読めない便でも例外を投げない。OCR は保存を止めない側の機能なので、
     * 設定の欠落で読み取りごと止めない（{@link #current()} と同じ判断）。</p>
     */
    @Transactional(readOnly = true)
    public String currentModel() {
        try {
            List<String> rows = jdbc.queryForList(
                    "SELECT model FROM id_document_ocr_provider WHERE id = 1", String.class);
            if (rows.isEmpty() || rows.getFirst() == null || rows.getFirst().isBlank()) return null;
            return rows.getFirst();
        } catch (RuntimeException e) {
            log.warn("id-document OCR model could not be read type={}", e.getClass().getSimpleName());
            return null;
        }
    }

    @Transactional(readOnly = true)
    public IdDocumentOcrProviderDTO get() {
        return load();
    }

    /**
     * 切り替える。不明なエンジン名は 400 相当（{@link IllegalArgumentException}）。
     * 同じ値への保存は UPDATE を空振りさせて {@code updated_at/by} を動かさない。
     */
    @Transactional
    public IdDocumentOcrProviderDTO save(IdDocumentOcrProviderUpdateRequest request, CurrentActor actor) {
        if (request == null || request.provider() == null || request.provider().isBlank()) {
            throw new IllegalArgumentException("読み取りエンジンを選んでください");
        }
        String provider = request.provider().trim().toLowerCase(Locale.ROOT);
        if (!KNOWN.contains(provider)) {
            throw new IllegalArgumentException("読み取りエンジンは anthropic か google を指定してください");
        }
        String by = actor == null ? null : actor.loginCode();
        if (by == null || by.isBlank()) {
            throw new IllegalArgumentException("切り替えた操作員が特定できません");
        }
        /* モデル（V107）。null = 触らない / 空文字 = 既定へ戻す（DTO の注記）。
           知らない名前は弾く —— 打ち間違いが入ると読み取りが全便 FAILED になり、
           しかも画面には「読めない身分証」としか出ない。 */
        String model = null;
        boolean touchModel = request.model() != null;
        if (touchModel && !request.model().isBlank()) {
            model = request.model().trim();
            if (!AnthropicIdDocumentOcrClient.KNOWN_MODELS.contains(model)) {
                throw new IllegalArgumentException("選べないモデルです: " + model);
            }
        }

        int changed = jdbc.update(
                "UPDATE id_document_ocr_provider SET provider = ?, "
                        + "model = CASE WHEN ? THEN CAST(? AS VARCHAR) ELSE model END, "
                        + "updated_at = ?, updated_by = ? "
                        + "WHERE id = 1 AND (provider <> ? OR (? AND model IS DISTINCT FROM CAST(? AS VARCHAR)))",
                provider, touchModel, model, LocalDateTime.now(JST), by,
                provider, touchModel, model);
        // 誰がいつ切り替えたかはログに残してよい（個人情報ではない）
        log.info("id-document OCR provider set to {} model={} by {} changed={}",
                provider, touchModel ? String.valueOf(model) : "(unchanged)", by, changed);
        return load();
    }

    private IdDocumentOcrProviderDTO load() {
        List<IdDocumentOcrProviderDTO> rows = jdbc.query(
                "SELECT provider, model, updated_at, updated_by FROM id_document_ocr_provider WHERE id = 1",
                (rs, n) -> new IdDocumentOcrProviderDTO(
                        rs.getString("provider"),
                        rs.getObject("updated_at", LocalDateTime.class),
                        rs.getString("updated_by"),
                        anthropic.isConfigured(),
                        google.isConfigured(),
                        rs.getString("model"),
                        AnthropicIdDocumentOcrClient.KNOWN_MODELS));
        if (rows.isEmpty()) {
            throw new IllegalStateException("読み取りエンジン設定の初期行がありません");
        }
        return rows.getFirst();
    }
}
