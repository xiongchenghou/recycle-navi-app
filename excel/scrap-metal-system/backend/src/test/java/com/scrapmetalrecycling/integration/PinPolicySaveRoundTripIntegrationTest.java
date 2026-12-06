package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.service.PinPolicyService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 実 DB（PostgreSQL 15 + 実 Flyway）で、保存した PIN 方針が
 * 別の GET（＝設定画面の再入場を模す）でもそのまま読める回帰テスト。
 *
 * <p>過去に {@code PinPolicyService.save()} の保存自体は成功しているのに、
 * 直後の再読み込みで {@code protectedPaths} だけが必ず既定値へ戻る欠陥があった
 * （原因: {@code BaseMapper.selectById()} の自動生成 resultMap が
 * {@code @TableField(typeHandler=StringArrayTypeHandler.class)} を読み出し側で
 * 反映しないことを実機で確認。書き込み側は問題なく効いていた）。
 * {@link PinPolicyService#get()} 等は必ず {@code PinPolicyMapper.selectPolicyRow()}
 * （typeHandler を {@code @Results} で明示した専用メソッド）を通ることを、
 * この回帰テストが保証する。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: PIN 方針は保存後の再読み込みでも既定値に戻らない（実 DB）")
class PinPolicySaveRoundTripIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired PinPolicyService pinPolicyService;

    @Test
    @DisplayName("save() で書いた protectedPaths/idle/maxAge が、新しい get() でそのまま読める")
    void savedValueSurvivesFreshGet() {
        List<String> newPaths = List.of("/cash", "/ledger", "/payables");
        pinPolicyService.save(newPaths, 600, 30, "test-admin");

        // Service を経由しない新しい呼び出し（＝画面の再入場を模す）で読み直す
        PinPolicy after = pinPolicyService.get();

        assertThat(after.getProtectedPaths()).as("保存した paths が読み戻る").containsExactly("/cash", "/ledger", "/payables");
        assertThat(after.getIdleLockSeconds()).as("保存した idle が読み戻る").isEqualTo(600);
        assertThat(after.getPinMaxAgeDays()).as("保存した maxAge が読み戻る").isEqualTo(30);
    }

    @Test
    @DisplayName("一時停止(pause)・再開(resume)後も protectedPaths は既定値に化けない")
    void pauseAndResumePreserveProtectedPaths() {
        pinPolicyService.save(List.of("/cash"), 300, 20, "test-admin");

        pinPolicyService.pause(1, "test-admin");
        PinPolicy afterPause = pinPolicyService.get();
        assertThat(afterPause.getProtectedPaths()).containsExactly("/cash");
        assertThat(afterPause.getPausedUntil()).isNotNull();

        pinPolicyService.resume("test-admin");
        PinPolicy afterResume = pinPolicyService.get();
        assertThat(afterResume.getProtectedPaths()).as("resume 後も paths は保たれる").containsExactly("/cash");
        assertThat(afterResume.getPausedUntil()).isNull();
    }
}
