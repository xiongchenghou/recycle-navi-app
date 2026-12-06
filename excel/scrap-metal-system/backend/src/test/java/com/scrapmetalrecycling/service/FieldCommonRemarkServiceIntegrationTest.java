package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の「よく使う備考」（{@link FieldCommonRemarkService}）を Flyway の本物の表で引く。
 * PC の▼（{@code CommonRemarkMapper.findAllOrderedByFrequency}）と同じ順、12 件まで、字だけ、読むだけ（回数を書かない）を固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldCommonRemarkServiceIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    FieldCommonRemarkService service;

    @BeforeAll
    static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE common_remarks RESTART IDENTITY CASCADE");
        service = new FieldCommonRemarkService(jdbc);
    }

    void remark(String text, int count, LocalDateTime lastUsed) {
        jdbc.update("INSERT INTO common_remarks(text, use_count, last_used) VALUES (?,?,?)", text, count, lastUsed == null ? null : Timestamp.valueOf(lastUsed));
    }

    @SuppressWarnings("unchecked")
    List<String> list() {
        var reply = service.remarks();
        assertThat(reply.keySet()).containsExactly("wireVersion", "remarks");
        assertThat(reply.get("wireVersion")).isEqualTo("field-common-remarks/1");
        return (List<String>) reply.get("remarks");
    }

    @Test void PCの備考の一覧と同じ_使った回数_そして最後に使った時の順() {
        var d = LocalDateTime.of(2026, 11, 1, 9, 0);
        remark("後日精算", 3, d);
        remark("雨濡れあり", 9, d);
        remark("袋込み", 3, d.plusHours(1));   // 同じ回数 → 新しく使った方が先
        remark("計量のみ", 3, null);           // 一度も使っていない → 同じ回数の末尾
        assertThat(list()).containsExactly("雨濡れあり", "袋込み", "後日精算", "計量のみ");
    }

    @Test void 上から12件まで_空白は外し_前後の空白は落とし_同じ字は1つ() {
        var d = LocalDateTime.of(2026, 11, 1, 9, 0);
        remark("  ", 99, d);
        remark(" 油付き ", 98, d);
        remark("油付き", 97, d);
        for (int i = 0; i < 20; i++) remark("備考" + i, 50 - i, d);
        var l = list();
        assertThat(l).hasSize(12);
        assertThat(l.get(0)).isEqualTo("油付き");
        assertThat(l.subList(1, 12)).containsExactly("備考0", "備考1", "備考2", "備考3", "備考4", "備考5", "備考6", "備考7", "備考8", "備考9", "備考10");
    }

    @Test void 読むだけ_使った回数も最後に使った時も変えない() {
        var d = LocalDateTime.of(2026, 11, 1, 9, 0);
        remark("雨濡れあり", 2, d);
        list();
        assertThat(jdbc.queryForObject("SELECT use_count FROM common_remarks", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT last_used FROM common_remarks", Timestamp.class).toLocalDateTime()).isEqualTo(d);
    }

    @Test void 一覧が空なら空() {
        assertThat(list()).isEmpty();
    }
}
