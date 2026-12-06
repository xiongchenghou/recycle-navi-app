package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V41: 売掛金リマインダ（設定列 + 防重複標記）の構造ガード。
 * V26MigrationTest と同じ流儀 — DB に繋がず、SQL 原文・Entity・schema.sql の三面を固定する。
 */
@DisplayName("V41マイグレーション: 売掛金リマインダの設定列と防重複標記")
class V41MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V41__receivable_reminder.sql");
    }

    private void containsPattern(String sql, String regex) {
        assertThat(Pattern.compile(regex).matcher(sql).find())
                .as("SQL がパターンを含むこと: " + regex)
                .isTrue();
    }

    @Test
    @DisplayName("notification_settings に有効フラグ + テンプレート2列（NULL=既定書式）")
    void addsSettingsColumns() {
        String sql = migration();
        containsPattern(sql, "ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS\\s+receivable_reminder_enabled BOOLEAN DEFAULT false");
        containsPattern(sql, "ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS\\s+receivable_template TEXT");
        containsPattern(sql, "ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS\\s+receivable_item_template TEXT");
        // 既定書式を DDL に焼かない（V39 と同じ契約）— テンプレート列に DEFAULT があってはならない
        assertThat(sql).doesNotContainPattern("receivable_template TEXT DEFAULT");
        assertThat(sql).doesNotContainPattern("receivable_item_template TEXT DEFAULT");
    }

    @Test
    @DisplayName("有効フラグの既定は false（デプロイした瞬間に鳴り始めない）")
    void reminderIsOffByDefault() {
        containsPattern(migration(), "receivable_reminder_enabled BOOLEAN DEFAULT false");
    }

    @Test
    @DisplayName("shipments に防重複標記3列（段階 + 期日スナップショット。sync_health の notified_* + 再約定対応）")
    void addsShipmentReminderColumns() {
        String sql = migration();
        containsPattern(sql, "ALTER TABLE shipments ADD COLUMN IF NOT EXISTS\\s+reminder_notified_at TIMESTAMP");
        containsPattern(sql, "ALTER TABLE shipments ADD COLUMN IF NOT EXISTS\\s+reminder_notified_severity VARCHAR\\(20\\)");
        // 期日スナップショットが無いと「督促→再約定で期日を延ばす」で通知が永久沈黙する
        containsPattern(sql, "ALTER TABLE shipments ADD COLUMN IF NOT EXISTS\\s+reminder_notified_due_date DATE");
    }

    @Test
    @DisplayName("冪等性: ADD COLUMN はすべて IF NOT EXISTS")
    void isIdempotent() {
        for (String line : migration().split("\n")) {
            if (line.contains("ADD COLUMN")) {
                assertThat(line).as("冪等でない ADD COLUMN: " + line).contains("IF NOT EXISTS");
            }
        }
    }

    @Test
    @DisplayName("Entity にフィールドが対応している（駝峰）")
    void entitiesHaveFields() {
        assertThat(Arrays.stream(com.scrapmetalrecycling.entity.NotificationSettings.class.getDeclaredFields())
                .map(java.lang.reflect.Field::getName))
                .contains("receivableReminderEnabled", "receivableTemplate", "receivableItemTemplate");
        assertThat(Arrays.stream(com.scrapmetalrecycling.entity.Shipment.class.getDeclaredFields())
                .map(java.lang.reflect.Field::getName))
                .contains("reminderNotifiedAt", "reminderNotifiedSeverity", "reminderNotifiedDueDate");
    }

    @Test
    @DisplayName("schema.sql が V41 を鏡映している（新規インストールで同じ形になる）")
    void schemaMirrorsMigration() {
        String schema = load("/schema.sql");
        assertThat(schema).contains("receivable_reminder_enabled BOOLEAN DEFAULT false");
        assertThat(schema).contains("receivable_template TEXT");
        assertThat(schema).contains("receivable_item_template TEXT");
        assertThat(schema).contains("reminder_notified_at TIMESTAMP");
        assertThat(schema).contains("reminder_notified_severity VARCHAR(20)");
        assertThat(schema).contains("reminder_notified_due_date DATE");
    }
}
