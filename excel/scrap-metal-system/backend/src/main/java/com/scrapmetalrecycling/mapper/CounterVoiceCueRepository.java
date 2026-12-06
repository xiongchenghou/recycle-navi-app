package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.List;

/** OCR の音声案内の開関（V165 {@code counter_voice_cue_settings}）。行が無い句はオン */
@Repository
public class CounterVoiceCueRepository {
    private final JdbcTemplate jdbc;

    public CounterVoiceCueRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Row(String cue, boolean enabled, LocalDateTime updatedAt, String updatedBy) { }

    public List<Row> all() {
        return jdbc.query("SELECT cue, enabled, updated_at, updated_by FROM counter_voice_cue_settings ORDER BY cue",
                (rs, n) -> new Row(rs.getString("cue"), rs.getBoolean("enabled"),
                        rs.getTimestamp("updated_at") == null ? null : rs.getTimestamp("updated_at").toLocalDateTime(),
                        rs.getString("updated_by")));
    }

    /** 切った句だけ（端末へ渡す軽い形） */
    public List<String> disabledCues() {
        return jdbc.queryForList("SELECT cue FROM counter_voice_cue_settings WHERE enabled = FALSE ORDER BY cue", String.class);
    }

    public void upsert(String cue, boolean enabled, String by, LocalDateTime at) {
        jdbc.update("""
                INSERT INTO counter_voice_cue_settings (cue, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (cue) DO UPDATE SET enabled = EXCLUDED.enabled,
                    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
                """, cue, enabled, by, at);
    }
}
