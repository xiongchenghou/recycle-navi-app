package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class ArchiveSchemaRegistryTest {

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

    @Test
    @DisplayName("archive_YYYYMMDD だけを拾い、最大日付が退避日になる")
    void cutoffIsMaxArchiveDate() {
        when(jdbc.queryForList(anyString(), eq(String.class)))
                .thenReturn(List.of("archive_20260901", "archive_x", "archive_20250901"));
        ArchiveSchemaRegistry r = new ArchiveSchemaRegistry(jdbc);

        assertThat(r.schemas()).containsExactly("archive_20250901", "archive_20260901");
        assertThat(r.cutoffDate()).contains(LocalDate.of(2026, 9, 1));
        assertThat(r.isArchivedMonth(2026, 8)).isTrue();    // 翌月初 9/1 ≤ 9/1
        assertThat(r.isArchivedMonth(2026, 9)).isFalse();   // 翌月初 10/1 > 9/1
        assertThat(r.isArchivedMonth(2024, 1)).isTrue();
    }

    @Test
    @DisplayName("退避スキーマが無ければ凍結月は 1 つも無い（開発・CI の正常系）")
    void noSchemaMeansNothingArchived() {
        when(jdbc.queryForList(anyString(), eq(String.class))).thenReturn(List.of());
        ArchiveSchemaRegistry r = new ArchiveSchemaRegistry(jdbc);
        assertThat(r.cutoffDate()).isEmpty();
        assertThat(r.isArchivedMonth(2026, 8)).isFalse();
    }

    @Test
    @DisplayName("DB を読めなくても例外にせず『退避なし』へ倒す（fail-soft）。成功結果は 1 回しか問い合わせない")
    void failSoftAndCached() {
        when(jdbc.queryForList(anyString(), eq(String.class)))
                .thenThrow(new RuntimeException("boom"))
                .thenReturn(List.of("archive_20260901"));
        ArchiveSchemaRegistry r = new ArchiveSchemaRegistry(jdbc);
        assertThat(r.cutoffDate()).isEmpty();                       // 1 回目: 失敗 → 空・キャッシュしない
        assertThat(r.cutoffDate()).contains(LocalDate.of(2026, 9, 1)); // 2 回目: 成功 → キャッシュ
        r.cutoffDate();
        verify(jdbc, times(2)).queryForList(anyString(), eq(String.class));
    }
}
