package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.ResourcePropertySource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 演示套件の総開関 {@code DEMO_MODE} は<b>既定で切</b>。本番は環境変数を設定しないので、
 * application.properties の既定値と {@link DemoMode} の {@code @Value} の既定値の 2 か所がそのまま効く。
 * どちらかが true になると、本番の通知・抓価・備份・官網同期が黙って全部止まる（A 審 #53 N1）。
 */
@DisplayName("DEMO_MODE: 環境変数が無ければ切（本番の既定）")
class DemoModeDefaultOffTest {

    @Test
    void applicationPropertiesResolvesToFalseWithoutTheEnvVar() throws Exception {
        StandardEnvironment env = new StandardEnvironment();
        MutablePropertySources sources = env.getPropertySources();
        sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        sources.addFirst(new ResourcePropertySource(new ClassPathResource("application.properties")));

        assertThat(env.getProperty("app.demo-mode")).as("属性は在る（消すと @Value の既定だけが頼り）").isNotNull();
        assertThat(env.getProperty("app.demo-mode", Boolean.class)).isFalse();
    }

    @Test
    void constructorDefaultIsFalse() throws Exception {
        Value v = (Value) DemoMode.class.getConstructor(boolean.class).getParameterAnnotations()[0][0];
        assertThat(v.value()).isEqualTo("${app.demo-mode:false}");
    }
}
