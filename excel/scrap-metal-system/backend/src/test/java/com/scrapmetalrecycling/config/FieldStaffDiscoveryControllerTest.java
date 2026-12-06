package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.controller.FieldShiftController;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** standalone MVCだけ。実HTTP、Spring Boot、DBを起動しない。 */
class FieldStaffDiscoveryControllerTest {
    final FieldShiftService shifts=mock(FieldShiftService.class);
    final CurrentActorService actors=mock(CurrentActorService.class);
    final CurrentActor current=new CurrentActor(7L,"synthetic","synthetic","ADMIN",Set.of());
    final FieldShiftController controller=new FieldShiftController(shifts,actors,new FieldBusinessCodec());
    MockMvc mvc(){return MockMvcBuilders.standaloneSetup(controller).build();}
    @Test void getDefaultsAndCallerOperatorIdNeverSelectIdentity()throws Exception{
        when(actors.requireActor(any())).thenReturn(current);
        when(shifts.discover(current,"OPEN",20,null,null)).thenReturn(new FieldShiftService.ShiftPage("field-staff-shifts/1","OPEN",List.of(),null));
        mvc().perform(get("/field-shifts").param("operatorId","99")).andExpect(status().isOk()).andExpect(jsonPath("$.wireVersion").value("field-staff-shifts/1")).andExpect(jsonPath("$.state").value("OPEN")).andExpect(jsonPath("$.items").isEmpty());
        verify(shifts).discover(current,"OPEN",20,null,null);verify(actors).requireActor(any());verifyNoMoreInteractions(shifts);
    }
    @Test void explicitClosedCursorIsForwardedToSameTrustedActor()throws Exception{
        when(actors.requireActor(any())).thenReturn(current);
        String time="2026-10-04T09:00:00+09:00",id="00000000-0000-4000-8000-000000000001";
        mvc().perform(get("/field-shifts").param("state","CLOSED").param("limit","5").param("beforeOpenedAt",time).param("beforeShiftId",id)).andExpect(status().isOk());
        verify(shifts).discover(current,"CLOSED",5,time,id);verifyNoMoreInteractions(shifts);
    }
    @Test void malformedLimitIs400BeforeService()throws Exception{mvc().perform(get("/field-shifts").param("limit","not-integer")).andExpect(status().isBadRequest());verifyNoInteractions(shifts,actors);}
    @Test void staffRouteIsNotDeviceCredentialPublicBypass()throws Exception{
        var filter=new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),true,"",false,"");var req=new MockHttpServletRequest("GET","/api/field-shifts");req.setContextPath("/api");req.addHeader("X-Field-Key","synthetic-device");var res=new MockHttpServletResponse();assertThat(filter.preHandle(req,res,new Object())).isFalse();assertThat(res.getStatus()).isEqualTo(401);
    }
    @Test void controllerRoleAndGetMappingRemainExplicit()throws Exception{
        assertThat(FieldShiftController.class.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN","OPERATOR");assertThat(FieldShiftController.class.getMethod("discover",String.class,int.class,String.class,String.class,jakarta.servlet.http.HttpServletRequest.class).isAnnotationPresent(GetMapping.class)).isTrue();
    }
}
