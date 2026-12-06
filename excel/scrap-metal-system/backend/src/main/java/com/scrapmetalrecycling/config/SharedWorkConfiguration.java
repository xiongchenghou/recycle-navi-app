package com.scrapmetalrecycling.config;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.*;

@Configuration
public class SharedWorkConfiguration implements WebMvcConfigurer {
    private final FieldDeviceFilter filter;
    public SharedWorkConfiguration(FieldDeviceFilter filter){this.filter=filter;}
    public void addInterceptors(InterceptorRegistry registry){registry.addInterceptor(filter).addPathPatterns("/**").order(0);}
}
