package com.scrapmetalrecycling.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.Timestamp;
import java.time.LocalDateTime;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import com.scrapmetalrecycling.util.YardScaleRules;

/**
 * 大秤の記録が読めないとき F8 を止めない（A 審 #1863 nit ②）。
 * {@code truckTripStart} は DataAccessException で null（＝錨なしで従来どおり束で見る）を返す。
 * 投げ直すように変えると F8 の {@code /scale-now} が 500 になる —— それをここで捕まえる。
 */
class YardArrivalServiceTripFallbackTest {

    private static YardArrivalService service(JdbcTemplate jdbc) {
        return new YardArrivalService(jdbc, new YardPlateHistory(jdbc), mock(YardArrivalHub.class), true, 90, 60, 180,
                "nvr-ch6=SCALE,nvr-ch7=SCALE", 600);
    }

    @Test
    void 大秤の記録が読めなければ_null_で錨なしへ退く() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(anyString(), eq(Timestamp.class), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("scale_history_events が読めない"));

        assertThat(service(jdbc).truckTripStart(LocalDateTime.of(2026, 11, 24, 10, 0), null)).isNull();
    }

    @Test
    void 読めれば_その時刻を返す() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        LocalDateTime trip = LocalDateTime.of(2026, 11, 24, 9, 59, 20);
        when(jdbc.queryForObject(anyString(), eq(Timestamp.class), any(), any()))
                .thenReturn(Timestamp.valueOf(trip));

        assertThat(service(jdbc).truckTripStart(LocalDateTime.of(2026, 11, 24, 10, 0), null)).isEqualTo(trip);
    }

    @Test
    void 乗り降りの終わりが読めなければ_始まりだけで見る() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(anyString(), any(RowMapper.class), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("scale_history_events が読めない"));
        LocalDateTime trip = LocalDateTime.of(2026, 11, 24, 9, 59, 20);

        assertThat(service(jdbc).truckTrip(trip, trip.plusMinutes(1))).isEqualTo(YardScaleRules.Trip.startingAt(trip));
    }
}
