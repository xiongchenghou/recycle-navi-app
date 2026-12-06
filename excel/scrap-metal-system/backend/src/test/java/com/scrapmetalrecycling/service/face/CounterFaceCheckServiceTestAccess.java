package com.scrapmetalrecycling.service.face;

import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Clock;

/** 統合テストから時計を差し替えて作るための口（本体の包内コンストラクタを開く） */
public final class CounterFaceCheckServiceTestAccess {
    private CounterFaceCheckServiceTestAccess() {}

    public static CounterFaceCheckService create(JdbcTemplate jdbc, FaceMatcher matcher,
                                                 CounterFaceCheckService.CandidateFinder finder, Clock clock) {
        return new CounterFaceCheckService(jdbc, matcher, finder, clock);
    }
}
