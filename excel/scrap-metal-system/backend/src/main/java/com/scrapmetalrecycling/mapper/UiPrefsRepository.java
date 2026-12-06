package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.Optional;

/** 操作員ごとの画面の好み（V153 {@code operator_ui_prefs}）。value は JSON の文字列のまま出し入れする */
@Repository
public class UiPrefsRepository {
    private final JdbcTemplate jdbc;

    public UiPrefsRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Row(String valueJson, LocalDateTime updatedAt) { }

    public Optional<Row> find(long operatorId, String key) {
        return jdbc.query("SELECT value::text AS value, updated_at FROM operator_ui_prefs WHERE operator_id = ? AND pref_key = ?",
                (rs, n) -> new Row(rs.getString("value"), rs.getTimestamp("updated_at").toLocalDateTime()),
                operatorId, key).stream().findFirst();
    }

    /** 後に書いたものが勝つ（同じ人が 2 台で開いたときの上書き） */
    public void upsert(long operatorId, String key, String valueJson, LocalDateTime updatedAt) {
        jdbc.update("""
                INSERT INTO operator_ui_prefs (operator_id, pref_key, value, updated_at)
                VALUES (?, ?, CAST(? AS jsonb), ?)
                ON CONFLICT (operator_id, pref_key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
                """, operatorId, key, valueJson, updatedAt);
    }

    public int delete(long operatorId, String key) {
        return jdbc.update("DELETE FROM operator_ui_prefs WHERE operator_id = ? AND pref_key = ?", operatorId, key);
    }

    /** 操作員を物理削除するとき */
    public int deleteAll(long operatorId) {
        return jdbc.update("DELETE FROM operator_ui_prefs WHERE operator_id = ?", operatorId);
    }
}
