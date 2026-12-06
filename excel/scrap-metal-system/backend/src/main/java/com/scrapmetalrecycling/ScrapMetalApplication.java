package com.scrapmetalrecycling;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.util.TimeZone;

@SpringBootApplication
@MapperScan("com.scrapmetalrecycling.mapper")
@EnableScheduling
public class ScrapMetalApplication {

    public static void main(String[] args) {
        // 業務タイムゾーン: 日本標準時（JST）
        // EC2サーバーのデフォルトUTCではLocalDateTime.now()が9時間ずれるため必須。
        //
        // 値は JstBusinessDate.ZONE ただ一つを使う。ここは main() なので
        // <b>テストは通らない</b> —— テスト JVM 側は pom.xml surefire の
        // -Duser.timezone で同じ時間帯に揃えてあり、両者がズレていないかは
        // BusinessTimeZoneTest が毎回見ている（2026-09-15 の CI 赤の再発防止）。
        TimeZone.setDefault(TimeZone.getTimeZone(JstBusinessDate.ZONE));
        SpringApplication.run(ScrapMetalApplication.class, args);
    }

}
