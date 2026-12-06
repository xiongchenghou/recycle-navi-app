package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninSearchService;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Criteria;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Excluded;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Result;
import com.scrapmetalrecycling.service.HonninSearchAuditService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 本人確認書「探して選ぶ」の口（大王 2026-11-21 問答卡）。
 * 権限は後端で落とす（管理者だけ）・探したら必ず監査に残す（問答卡③「要记」・値は残さない）。
 */
@DisplayName("本人確認書「探して選ぶ」の口: 管理者だけ・探したら監査")
class HonninKakuninSearchControllerTest {

    private final HonninKakuninSearchService search = mock(HonninKakuninSearchService.class);
    private final HonninKakuninBulkService bulk = mock(HonninKakuninBulkService.class);
    private final HonninSearchAuditService audit = mock(HonninSearchAuditService.class);
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final HonninKakuninSearchController controller = new HonninKakuninSearchController(search, bulk, audit, actors);
    private final HttpServletRequest http = mock(HttpServletRequest.class);

    @Test
    @DisplayName("🔴 クラスレベルで ADMIN だけ。メソッドで緩めていない")
    void adminOnly() {
        RequireRole role = HonninKakuninSearchController.class.getAnnotation(RequireRole.class);
        assertThat(role).as("クラスに @RequireRole").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
        for (Method m : HonninKakuninSearchController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(RequireRole.class)).as("%s でロールを上書きしない", m.getName()).isNull();
        }
    }

    @Test
    @DisplayName("🔴 探したら、誰が・条件の種類・件数を監査へ書く（値は渡さない）")
    void searchRecordsAudit() {
        CurrentActor admin = new CurrentActor(7L, "admin01", "架空 管理者", "ADMIN", Set.of());
        Criteria c = new Criteria(null, null, null, null, null, "09011112222", null, null, null, null, null, null, null, null,
                null, null, null, null);
        Result r = new Result(List.of(), 3, 2, new Excluded(1, 0, 0, 0, 0), false, List.of(), false, List.of("PHONE"));
        when(actors.requireActor(http)).thenReturn(admin);
        when(search.search(c)).thenReturn(r);

        ResponseEntity<Result> res = controller.search(http, c);

        assertThat(res.getBody()).isSameAs(r);
        assertThat(res.getHeaders().getCacheControl()).isEqualTo("no-store");
        verify(audit).record(7L, List.of("PHONE"), 3);
    }
}
