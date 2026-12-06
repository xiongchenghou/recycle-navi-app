package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Set;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("PriceCenter 同步触发: 每次请求先取得单调 generation")
class PriceCenterGenerationRequestTest {

    @Test
    @DisplayName("五分钟触发原子登记 generation 后才进入统一 dispatcher")
    void scheduledRequestCarriesItsGeneration() {
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        PriceCenterSyncDispatcher dispatcher = Mockito.mock(PriceCenterSyncDispatcher.class);
        PriceCenterService service = service(state, dispatcher);
        when(state.requestSync(null)).thenReturn(33L);

        service.requestScheduledSync();

        verify(state).requestSync(null);
        verify(dispatcher).dispatch(null, 33L);
    }

    @Test
    @DisplayName("手动全量同步同样携带本次 generation")
    void manualRequestCarriesItsGeneration() {
        PriceCenterStateRepository state = Mockito.mock(PriceCenterStateRepository.class);
        PriceCenterSyncDispatcher dispatcher = Mockito.mock(PriceCenterSyncDispatcher.class);
        PriceCenterService service = service(state, dispatcher);
        CurrentActor actor = new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of());
        when(state.requestSync(actor)).thenReturn(34L);

        service.requestFullSync(actor, PriceCenterService.SyncTrigger.MANUAL);

        verify(state).requestSync(actor);
        verify(dispatcher).dispatch(actor, 34L);
    }

    private static PriceCenterService service(PriceCenterStateRepository state,
                                              PriceCenterSyncDispatcher dispatcher) {
        return new PriceCenterService(Mockito.mock(JdbcTemplate.class), Mockito.mock(ProductService.class),
                Mockito.mock(PriceCenterMappingService.class), state, dispatcher);
    }
}
