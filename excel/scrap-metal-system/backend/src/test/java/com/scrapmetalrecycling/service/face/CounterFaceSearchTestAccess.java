package com.scrapmetalrecycling.service.face;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Clock;

/** 統合テストから時計と偽の顔庫を差し替えて C を作るための口（本体の包内コンストラクタを開く） */
public final class CounterFaceSearchTestAccess {
    private CounterFaceSearchTestAccess() {}

    public static CounterFaceSearchSettings settings(JdbcTemplate jdbc, Clock clock) {
        return new CounterFaceSearchSettings(jdbc, clock);
    }

    public static CounterFaceIndexService index(JdbcTemplate jdbc, FaceCollection collection, CounterFaceSearchSettings settings, Clock clock) {
        return new CounterFaceIndexService(jdbc, collection, settings, new CustomerIdDocumentAuditService(jdbc), clock);
    }

    public static CounterFaceSearchService search(JdbcTemplate jdbc, FaceCollection collection, CounterFaceCheckService faces,
                                                  CounterFaceSearchSettings settings, CounterFaceSearchService.CarFinder cars, Clock clock) {
        return new CounterFaceSearchService(jdbc, collection, faces, settings, cars, new CustomerIdDocumentAuditService(jdbc),
                new ObjectMapper(), clock);
    }
}
