package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CounterNoIdRecommendation;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * PC 右上の「証明書がないお客様です」の札（大王 2026-10-17「照草稿做」・草稿 v2）。
 *
 * <p>客が平板で「証明書がない」を押し（{@code requestIdExit}）、操作員がまだ道を選んでいない受付を、
 * {@code GET /counter/device-state} に載せる。署名の札と同じく<b>どの画面に居ても</b>出る。</p>
 *
 * <p>⚠️ 別の service に分けたのは、旧写しの判定（{@link CounterStoredFrontDocumentService}）が
 * {@link CounterSessionService} に依存していて、逆向きに注入できないため。</p>
 */
@Service
@RequiredArgsConstructor
public class CounterNoIdCueService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final CounterStoredFrontDocumentService storedFront;

    /** 札に載せる受付。古い順（先に呼んだ客が上） */
    @Transactional(readOnly = true)
    public List<CounterSessionService.IdExitRequest> requestsOn(UUID deviceId) {
        if (deviceId == null) return List.of();
        var rows = jdbc.queryForList(
                "SELECT s.id, s.pc_tab_key, s.plate_no, s.display_json, i.ocr_status, i.ocr_json, s.intake_id "
                        + "FROM counter_sessions s LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id "
                        + "WHERE s.device_id = ? AND s.status IN ('PENDING', 'IN_PROGRESS') AND s.signed_at IS NULL "
                        + "AND s.expires_at > ? AND s.display_json LIKE ?",
                deviceId, LocalDateTime.now(JST), "%\"" + CounterSessionService.ID_EXIT_REQUESTED_AT + "\"%");
        List<CounterSessionService.IdExitRequest> out = new ArrayList<>();
        for (var row : rows) {
            JsonNode display = display((String) row.get("display_json"));
            LocalDateTime requestedAt = requestedAt(display);
            if (requestedAt == null) continue;
            // 操作員が道を選んだら札は役目を終える
            if (CounterSessionService.idExitRouteOf(display.toString()) != null) continue;
            // 待っている間に証件が読めたら、もう「証明書がない」ではない
            if (row.get("intake_id") != null
                    && CounterSessionService.intakeRead((String) row.get("ocr_status"), (String) row.get("ocr_json"))) continue;
            UUID sessionId = (UUID) row.get("id");
            boolean storedCopy = storedFront.storedCopyUsable(sessionId);
            out.add(new CounterSessionService.IdExitRequest(sessionId, (String) row.get("pc_tab_key"),
                    (String) row.get("plate_no"), requestedAt,
                    CounterNoIdRecommendation.of(storedCopy, corporateDriver(display)), storedCopy));
        }
        out.sort((a, b) -> a.requestedAt().compareTo(b.requestedAt()));
        return out;
    }

    /** 法人の受付（会社・担当者が指定されている）。その客は運転手として来ている */
    static boolean corporateDriver(JsonNode display) {
        return "CORPORATE".equals(display.path("partyKind").asText())
                || display.hasNonNull("company") || display.hasNonNull("contact")
                || display.path("partySelection").hasNonNull("companyId");
    }

    private static LocalDateTime requestedAt(JsonNode display) {
        String at = display.path(CounterSessionService.ID_EXIT_REQUESTED_AT).asText(null);
        if (at == null || at.isBlank()) return null;
        try { return LocalDateTime.parse(at); } catch (Exception notTime) { return null; }
    }

    private static JsonNode display(String json) {
        if (json == null || json.isBlank()) return JSON.createObjectNode();
        try { return JSON.readTree(json); } catch (Exception broken) { return JSON.createObjectNode(); }
    }
}
