package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/** OCR の声の人（V188 仮番 {@code counter_voice_set}・1 行だけ）。行が無ければ既定 */
@Repository
public class CounterVoiceSetRepository {
    private final JdbcTemplate jdbc;

    public CounterVoiceSetRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Row(String guideVoice, String slotVoice, String slotVoiceEn, LocalDateTime updatedAt, String updatedBy) { }

    public Optional<Row> find() {
        List<Row> rows = jdbc.query(
                "SELECT guide_voice, slot_voice, slot_voice_en, updated_at, updated_by FROM counter_voice_set WHERE id = 1",
                (rs, n) -> new Row(rs.getString("guide_voice"), rs.getString("slot_voice"), rs.getString("slot_voice_en"),
                        rs.getTimestamp("updated_at") == null ? null : rs.getTimestamp("updated_at").toLocalDateTime(),
                        rs.getString("updated_by")));
        return rows.stream().findFirst();
    }

    public void upsert(String guideVoice, String slotVoice, String slotVoiceEn, String by, LocalDateTime at) {
        jdbc.update("""
                INSERT INTO counter_voice_set (id, guide_voice, slot_voice, slot_voice_en, updated_by, updated_at)
                VALUES (1, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET guide_voice = EXCLUDED.guide_voice, slot_voice = EXCLUDED.slot_voice,
                    slot_voice_en = EXCLUDED.slot_voice_en, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
                """, guideVoice, slotVoice, slotVoiceEn, by, at);
    }
}
