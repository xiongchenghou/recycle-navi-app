package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.mapper.CashSettlementDraftMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 結算の下書き（1b）。business_date ごとに 1 行。正式な日結は「結算」だけで、下書きはいつでも捨てられる。
 * 上書きは {@code baseUpdatedAt} の楽観比較（別の方が先に更新していたら 409 DRAFT_CONFLICT ＋最新の本体。サーバは上書きしない）。
 */
@Service
@RequiredArgsConstructor
public class CashSettlementDraftService {

    /** 下書き本体の上限（JSON 文字列の UTF-8 バイト数） */
    static final int MAX_PAYLOAD_BYTES = 16 * 1024;

    private final CashSettlementDraftMapper mapper;
    private final DailyCashCountMapper cashCountMapper;
    private final ObjectMapper objectMapper;
    private final ObjectProvider<Clock> clocks;

    @Transactional(readOnly = true)
    public Map<String, Object> get(LocalDate date) {
        Map<String, Object> row = mapper.findByDate(date);
        return row == null ? null : render(date, row);
    }

    @Transactional
    public Map<String, Object> put(LocalDate date, Map<String, Object> payload, String baseUpdatedAt, String operatorName) {
        if (payload == null) {
            throw new IllegalArgumentException("payload は必須です");
        }
        String json;
        try {
            json = objectMapper.writeValueAsString(payload);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("payload を JSON にできません");
        }
        if (json.getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
            throw new CashCodedException(HttpStatus.BAD_REQUEST, "DRAFT_TOO_LARGE",
                    "下書きが大きすぎます（16KB まで）");
        }
        cashCountMapper.lockDay("cash-draft:" + date);
        Map<String, Object> existing = mapper.findByDate(date);
        if (existing != null) {
            LocalDateTime current = toLdt(existing.get("updatedAt"));
            LocalDateTime base = parse(baseUpdatedAt);
            if (base == null || !base.equals(current)) {
                throw new CashCodedException(HttpStatus.CONFLICT, "DRAFT_CONFLICT",
                        "別の方が下書きを更新しました。どちらを使うか選んでください", Map.of("current", render(date, existing)));
            }
        }
        // 🔴 PG の TIMESTAMP は<b>マイクロ秒</b>。Linux の now() はナノ秒なので、そのまま書いて回すと DB 側で丸められ、
        // 返した updatedAt と次回の読みが一致せず、前端の次の自動保存が必ず DRAFT_CONFLICT になる。書く値と返す値を同じマイクロ秒にする。
        LocalDateTime now = LocalDateTime.now(clocks.getIfAvailable(Clock::systemDefaultZone)).truncatedTo(ChronoUnit.MICROS);
        mapper.upsert(date, json, now, operatorName);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updatedAt", now.toString());
        out.put("updatedBy", operatorName);
        return out;
    }

    @Transactional
    public void delete(LocalDate date) {
        mapper.deleteByDate(date);
    }

    private Map<String, Object> render(LocalDate date, Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", date.toString());
        try {
            out.put("payload", objectMapper.readValue((String) row.get("payload"), Map.class));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("下書きを読めません", e);
        }
        out.put("updatedAt", toLdt(row.get("updatedAt")).toString());
        out.put("updatedBy", row.get("updatedBy"));
        return out;
    }

    private static LocalDateTime toLdt(Object v) {
        if (v instanceof java.sql.Timestamp t) return t.toLocalDateTime();
        return (LocalDateTime) v;
    }

    private static LocalDateTime parse(String s) {
        if (s == null || s.isBlank()) return null;
        try {
            return LocalDateTime.parse(s);
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }
}
