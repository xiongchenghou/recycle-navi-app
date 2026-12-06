package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.MetalMarketReportMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;

/** 定時の周报は「前日（日曜）まで」で締める —— 月曜 07:30 の当日分を混ぜない（A 意見 weeklyToday）。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("MetalMarketReportService 定時の周报の締め")
class MetalMarketReportServiceTest {

    @Mock private MetalMarketReportMapper mapper;
    @Mock private NotificationService notificationService;
    @InjectMocks private MetalMarketReportService service;

    @Test
    @DisplayName("行情は前日まで・収货は今日 0 時の手前までを読む")
    void weeklyClosesAtYesterday() {
        LocalDate today = JstBusinessDate.today();
        LocalDate yesterday = today.minusDays(1);

        service.sendWeekly();

        verify(mapper).series(eq("COPPER"), eq(MetalMarketReportService.JX_SOURCE), any(LocalDate.class), eq(yesterday));
        verify(mapper).productDays(any(LocalDateTime.class), eq(today.atStartOfDay()));
        verify(mapper).purchaseMix(any(LocalDateTime.class), eq(today.atStartOfDay()));
    }
}
