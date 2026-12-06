package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceRequest;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * A 査読 #1478 M14: 外場の札（/field-agent/shared-work/presence）は、本文の deviceKey が鍵で認めた端末と同じときだけ受ける。
 * 他の端末の deviceKey を書いても、その端末の名で札を立てたり消したりできない（403・DB に触らない）。
 */
class SharedWorkPresenceDeviceKeyTest {
    final SharedWorkPrincipal me=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),"fd_me",UUID.randomUUID(),UUID.randomUUID(),"TEST");
    final JdbcTemplate jdbc=mock(JdbcTemplate.class);
    final SharedWorkPresenceService service;
    SharedWorkPresenceDeviceKeyTest(){
        var terminals=mock(FieldTerminalService.class);
        when(terminals.lockVerified("k")).thenReturn(new FieldTerminalService.Verified(me,1));
        service=new SharedWorkPresenceService(jdbc,terminals);
    }
    int status(PresenceRequest r){
        try{service.field("k",r);return 200;}catch(FieldProtocolException e){return e.status();}
    }

    @Test void 他の端末のdeviceKeyを書いた札は断り_DBに触らない() {
        assertThat(status(new PresenceRequest("fd_other",UUID.randomUUID().toString(),"l1","enter"))).isEqualTo(403);
        assertThat(status(new PresenceRequest(null,UUID.randomUUID().toString(),"l1","enter"))).isEqualTo(403);
        assertThat(status(null)).isEqualTo(403);
        verifyNoInteractions(jdbc);
    }

    @Test void 自分のdeviceKeyなら鍵の門は通り_次の形の検査まで進む() {
        // 形の検査（action が不正）で 400 —— 403 ではない＝ deviceKey の照合は通った
        assertThat(status(new PresenceRequest("fd_me",UUID.randomUUID().toString(),"l1","grab"))).isEqualTo(400);
    }
}
