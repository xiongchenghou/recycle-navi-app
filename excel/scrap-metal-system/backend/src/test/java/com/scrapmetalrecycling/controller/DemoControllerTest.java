package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.DemoMode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.demo.DemoResetService;
import com.scrapmetalrecycling.service.CounterTestScanService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Arrays;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 演示套件の口: 本番（DEMO_MODE なし）では札は false・ほかの口は 404 で、何も数えず何も消さない */
class DemoControllerTest {

    private final DemoResetService reset = mock(DemoResetService.class);
    private final CounterTestScanService scans = mock(CounterTestScanService.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final DemoController controller = new DemoController(reset, scans, jdbc);

    @AfterEach
    void off() { DemoMode.setForTest(false); }

    @Test void outsideDemoTheBadgeIsOffAndEveryOtherDoorIs404() {
        assertThat(controller.status().getBody()).isEqualTo(new DemoController.Status(false));
        assertThatThrownBy(controller::preview).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(controller::reset).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> controller.testScan(new DemoController.TestScanRequest(UUID.randomUUID(), null)))
                .isInstanceOf(ResourceNotFoundException.class);
        verifyNoInteractions(reset, scans, jdbc);
    }

    @Test void inDemoTheBadgeIsOnAndResetGoesThrough() {
        DemoMode.setForTest(true);
        when(reset.preview()).thenReturn(new DemoResetService.Preview(3, 1, 2));
        assertThat(controller.status().getBody()).isEqualTo(new DemoController.Status(true));
        assertThat(controller.preview()).isEqualTo(new DemoResetService.Preview(3, 1, 2));
    }

    @Test void resetIsAdminOnly() throws Exception {
        for (String m : new String[]{"preview", "reset"}) {
            RequireRole r = DemoController.class.getMethod(m).getAnnotation(RequireRole.class);
            assertThat(r).as(m).isNotNull();
            assertThat(Arrays.asList(r.value())).as(m).containsExactly("ADMIN");
        }
    }
}
