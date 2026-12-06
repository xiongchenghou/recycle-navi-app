package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CameraRelayQueue;
import com.scrapmetalrecycling.service.YardLookFrameKeeper;
import com.scrapmetalrecycling.service.YardPlateLookService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class CameraAgentLookFrameKeepTest {

    @Test
    @DisplayName("「看车牌」の 1 枚は、読み取りへ渡す前に残し役へも渡す（残すかどうかは残し役が決める）")
    void lookFrameIsHandedToKeeperBeforeReading() throws Exception {
        YardPlateLookService looks = mock(YardPlateLookService.class);
        YardLookFrameKeeper keeper = mock(YardLookFrameKeeper.class);
        UUID id = UUID.randomUUID();
        byte[] jpeg = {(byte) 0xFF, (byte) 0xD8, 9, (byte) 0xFF, (byte) 0xD9};
        when(looks.frame(id, 7, jpeg)).thenReturn(true);
        MockHttpServletRequest http = new MockHttpServletRequest();
        http.setContent(jpeg);

        CameraAgentController c = new CameraAgentController(mock(CameraRelayQueue.class), looks, keeper);
        assertThat(c.lookFrame(id, 7, http).more()).isTrue();

        InOrder order = inOrder(keeper, looks);
        order.verify(keeper).keep(id, 7, jpeg);
        order.verify(looks).frame(id, 7, jpeg);
    }
}
