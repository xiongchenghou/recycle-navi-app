package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/** 店外からの中継は管理員だけ・代理からの画像は上限で止まる */
class CameraRelayEndpointsTest {
    @Test
    void relayEndpointsAreAdminOnly() {
        var relayMethods = Arrays.stream(CameraController.class.getDeclaredMethods())
                .filter(m -> m.getName().startsWith("relay")).toList();
        assertThat(relayMethods).extracting(Method::getName)
                .containsExactlyInAnyOrder("relay", "relayStatus", "relayImage", "relayAgent");
        for (Method m : relayMethods) {
            assertThat(m.getAnnotation(RequireRole.class).value()).as(m.getName()).containsExactly("ADMIN");
        }
    }

    @Test
    void readAtMostStopsAtTheLimitEvenWhenContentLengthLies() throws Exception {
        assertThat(CameraAgentController.readAtMost(new ByteArrayInputStream(new byte[10]), 10)).hasSize(10);
        assertThat(CameraAgentController.readAtMost(new ByteArrayInputStream(new byte[11]), 10)).isNull();
        assertThat(CameraAgentController.readAtMost(new ByteArrayInputStream(new byte[0]), 10)).isEmpty();
    }
}
