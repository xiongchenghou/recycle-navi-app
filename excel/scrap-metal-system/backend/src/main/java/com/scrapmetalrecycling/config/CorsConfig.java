package com.scrapmetalrecycling.config;

import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
@EnableScheduling
@RequiredArgsConstructor
public class CorsConfig implements WebMvcConfigurer {

    private final JwtAuthFilter jwtAuthFilter;
    private final RoleAuthInterceptor roleAuthInterceptor;

    @Value("${app.cors.origins:http://localhost:*,https://localhost:*}")
    private String corsOrigins;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        String[] patterns = java.util.Arrays.stream(corsOrigins.split(",")).map(String::trim).toArray(String[]::new);
        registry.addMapping("/**")
                .allowedOriginPatterns(patterns)
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                // Content-Disposition: 税理士CSV/ZIPダウンロードのファイル名を
                // フロントエンドが読み取るために公開する（F2）。指定印刷版の出所・版も検証する。
                // X-Honnin-*: 本人確認書まとめ落としが「実際に入れた枚数・飛ばした伝票番号」を画面へ言う。
                // X-Server-Ms: サーバーで使った ms（ServerTimingFilter）。開単頁の軌跡が「待ちのうちサーバーの分」を記録する（無感監視 第 4 歩）。
                .exposedHeaders("Authorization", "Content-Disposition", "X-Slip-Group-Ids", "X-PDF-Source", "X-PDF-Snapshot-Version",
                        "X-Honnin-Count", "X-Honnin-Skipped", ServerTimingFilter.HEADER)
                .allowCredentials(true)
                .maxAge(3600);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(jwtAuthFilter)
                .addPathPatterns("/**")
                .order(1);
        registry.addInterceptor(roleAuthInterceptor)
                .addPathPatterns("/**")
                .order(2);
    }
}
