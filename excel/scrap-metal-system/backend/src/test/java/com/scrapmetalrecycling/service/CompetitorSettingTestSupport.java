package com.scrapmetalrecycling.service;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

/** テスト用：競合先の「比較する／しない」を固定して返す */
final class CompetitorSettingTestSupport {
    private CompetitorSettingTestSupport() {}

    static CompetitorSettingService allOn() {
        return only("SHINEI", "SUNBEAM", "OHATA");
    }

    static CompetitorSettingService only(String... codes) {
        CompetitorSettingService s = mock(CompetitorSettingService.class);
        Set<String> set = new LinkedHashSet<>(List.of(codes));
        lenient().when(s.enabledCodes()).thenReturn(set);
        for (String c : List.of("SHINEI", "SUNBEAM", "OHATA")) {
            lenient().when(s.isEnabled(c)).thenReturn(set.contains(c));
        }
        return s;
    }
}
