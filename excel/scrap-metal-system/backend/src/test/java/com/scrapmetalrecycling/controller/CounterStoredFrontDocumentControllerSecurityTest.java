package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import java.util.Arrays;
import static org.assertj.core.api.Assertions.assertThat;

/** PC role gate plus the real PG owner/tab tests; device-key access is not this route. */
class CounterStoredFrontDocumentControllerSecurityTest {
    @Test void bothRoutesRequirePcOperatorRole() {
        assertThat(CounterStoredFrontDocumentController.class.getAnnotation(RequireRole.class).value())
                .containsExactly("ADMIN","OPERATOR");
        assertThat(CounterStoredFrontDocumentController.class.getAnnotation(RequestMapping.class).value())
                .containsExactly("/counter/sessions/{sessionId}/stored-front");
    }
    @Test void onlyQualificationAndExplicitAdoptionAreExposed() {
        var methods=Arrays.stream(CounterStoredFrontDocumentController.class.getDeclaredMethods())
                .filter(m->m.isAnnotationPresent(GetMapping.class)||m.isAnnotationPresent(PostMapping.class)).toList();
        // 個人の旧写し（qualification/adopt）と、法人の司機直接署名（Q-21: driverQualification/adoptDriver）の 4 口だけ
        assertThat(methods).extracting(java.lang.reflect.Method::getName)
                .containsExactlyInAnyOrder("qualification","adopt","driverQualification","adoptDriver");
        var post=methods.stream().filter(m->m.getName().equals("adopt")).findFirst().orElseThrow();
        assertThat(post.getAnnotation(PostMapping.class).value()).containsExactly("/adopt");
        var driverPost=methods.stream().filter(m->m.getName().equals("adoptDriver")).findFirst().orElseThrow();
        assertThat(driverPost.getAnnotation(PostMapping.class).value()).containsExactly("/driver/adopt");
        var driverGet=methods.stream().filter(m->m.getName().equals("driverQualification")).findFirst().orElseThrow();
        assertThat(driverGet.getAnnotation(GetMapping.class).value()).containsExactly("/driver");
    }
}
