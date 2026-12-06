package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import java.nio.charset.StandardCharsets;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * PC が外場の読取を直す（correctReading）ための品目 1 件: 単位と masterRevision はマスタの今の値そのもの。
 * 読むだけ（行ロックを取る current ではなく readCurrent）・余計な鍵は 400。
 */
class StaffSharedWorkCatalogItemTest {
    private final FieldCatalogService catalog=mock(FieldCatalogService.class);
    private final CurrentActorService actors=mock(CurrentActorService.class);
    private final StaffSharedWorkController controller=new StaffSharedWorkController(mock(FieldTerminalService.class),actors,new FieldBusinessCodec(),
            mock(TypedSharedWorkService.class),mock(FieldBusinessService.class),mock(FieldReadService.class),mock(FieldPcTabService.class),catalog);
    private final HttpServletRequest req=mock(HttpServletRequest.class);

    @Test void returnsTheCurrentUnitAndRevisionWithoutLocking() throws Exception {
        when(catalog.readCurrent("7")).thenReturn(new FieldCatalogService.Product(7,"鉄くず",null,null,"kg","RESOLVED","0","5","a".repeat(64),null,null,null,null));
        var out=new ObjectMapper().readTree(controller.catalogItem("{\"productId\":\"7\"}".getBytes(StandardCharsets.UTF_8),req).getBody());
        assertEquals("staff-catalog-item/1",out.path("wireVersion").asText());
        assertEquals("7",out.path("productId").asText());
        assertEquals("kg",out.path("unitCode").asText());
        assertEquals("a".repeat(64),out.path("masterRevision").asText());
        verify(actors).requireActor(req);
        verify(catalog,never()).current(anyString());
    }

    @Test void rejectsUnknownKeys() {
        var e=assertThrows(FieldProtocolException.class,()->controller.catalogItem("{\"productId\":\"7\",\"x\":1}".getBytes(StandardCharsets.UTF_8),req));
        assertEquals(400,e.status());
        verifyNoInteractions(catalog);
    }
}
