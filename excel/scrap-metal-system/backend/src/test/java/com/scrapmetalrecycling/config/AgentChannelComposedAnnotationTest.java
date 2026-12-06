package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * {@link AgentChannelOnly} を<b>合成注解に包んでも</b>、門番（{@link RoleAuthInterceptor}）と
 * 2 つの守衛（{@code AgentChannelPathVariantTest}・{@code VbaAndCounterChannelAnnotationGuardTest}）が
 * 同じ答えを出すことを固定する（A 審 #1529/#1543 意見②）。
 *
 * <p>以前は 3 か所とも {@code getAnnotation} で<b>直に</b>読んでいた。{@code @VbaOnly} のような
 * 合成注解を作った日、class に付けた分は門番も守衛も「注解なし」と読み、変種の経路で社員の JWT が届く。
 * 読み方は {@link RoleAuthInterceptor#agentChannelOf} の 1 か所だけにして、守衛もそれを呼ぶ。</p>
 */
@DisplayName("代理の通路の注解: 合成注解に包んでも門番と守衛が読める")
class AgentChannelComposedAnnotationTest {

    @Target({ElementType.TYPE, ElementType.METHOD})
    @Retention(RetentionPolicy.RUNTIME)
    @AgentChannelOnly("vbaChannel")
    @interface VbaOnly {}

    @RestController
    @RequestMapping("/composed-class")
    @VbaOnly
    static class OnClass {
        @GetMapping("/x")
        public String x() { return "ok"; }
    }

    @RestController
    @RequestMapping("/composed-method")
    static class OnMethod {
        @VbaOnly
        @GetMapping("/x")
        public String x() { return "ok"; }
    }

    /** class と method が<b>別の通路</b>を言う形。method が勝つ（細かいほうが勝つ・A2 審 #1572 備考①）。 */
    @RestController
    @RequestMapping("/composed-both")
    @AgentChannelOnly("counterAgentChannel")
    static class Both {
        @VbaOnly
        @GetMapping("/x")
        public String x() { return "ok"; }
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new OnClass(), new OnMethod(), new Both())
            .addInterceptors(new RoleAuthInterceptor())
            .build();

    @Test
    void theResolverSeesTheComposedAnnotationOnClassAndMethod() throws Exception {
        AgentChannelOnly c = RoleAuthInterceptor.agentChannelOf(OnClass.class.getMethod("x"), OnClass.class);
        AgentChannelOnly m = RoleAuthInterceptor.agentChannelOf(OnMethod.class.getMethod("x"), OnMethod.class);
        assertThat(c).as("class の合成注解").isNotNull();
        assertThat(c.value()).isEqualTo("vbaChannel");
        assertThat(m).as("method の合成注解").isNotNull();
        assertThat(m.value()).isEqualTo("vbaChannel");
    }

    @Test
    void theGateStopsBothWithoutTheChannelMark() throws Exception {
        for (String p : new String[]{"/composed-class/x", "/composed-method/x"}) {
            assertThat(mvc.perform(get(p)).andReturn().getResponse().getStatus()).as(p).isEqualTo(403);
        }
    }

    @Test
    void theGateOpensBothWithTheChannelMark() throws Exception {
        for (String p : new String[]{"/composed-class/x", "/composed-method/x"}) {
            assertThat(mvc.perform(get(p).requestAttr("vbaChannel", true)).andReturn().getResponse().getStatus())
                    .as(p).isEqualTo(200);
        }
    }

    @Test
    void theMethodChannelWinsOverTheClassChannel() throws Exception {
        AgentChannelOnly a = RoleAuthInterceptor.agentChannelOf(Both.class.getMethod("x"), Both.class);
        assertThat(a).isNotNull();
        assertThat(a.value()).as("method の通路が class の通路に勝つ").isEqualTo("vbaChannel");
        // class 側の通路の印だけでは通らない（class を読んでいたら 200 になる）
        assertThat(mvc.perform(get("/composed-both/x").requestAttr("counterAgentChannel", true))
                .andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(mvc.perform(get("/composed-both/x").requestAttr("vbaChannel", true))
                .andReturn().getResponse().getStatus()).isEqualTo(200);
    }
}
