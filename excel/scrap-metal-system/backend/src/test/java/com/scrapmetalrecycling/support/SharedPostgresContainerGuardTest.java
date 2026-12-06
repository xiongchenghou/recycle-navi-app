package com.scrapmetalrecycling.support;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 新しい統合テストは {@link SharedPostgresContainer} を使う（#1176・後端 CI 66 分 → 39 分）。
 * 自前の {@code new PostgreSQLContainer} を 1 本足すたびに容器・全 Flyway 移行・郵便番号取り込みが 1 回ずつ戻る。
 * 下の 6 本だけは容器そのもの・版の上げ下げ・専用の像を扱うので専用容器のまま（#1176 で 1 本ずつ判断済み）。
 */
class SharedPostgresContainerGuardTest {

    private static final Path TEST = Path.of("src/test/java/com/scrapmetalrecycling");

    private static final Set<String> OWN_CONTAINER_ALLOWED = Set.of(
            "integration/ArchiveBaselineStartupIntegrationTest.java",
            "service/CashClosingReadPostgresIntegrationTest.java",
            "service/CashControlServicePostgresIntegrationTest.java",
            "service/SlipAgentPrintJobIntegrationTest.java",
            "migration/V60CashClosingMigrationIntegrationTest.java",
            "migration/FlywayUpgradePathIntegrationTest.java",
            "support/SharedPostgresContainer.java",
            "support/SharedPostgresContainerGuardTest.java");

    @Test
    @DisplayName("自前の PostgreSQL 容器を起こすテストは許可した 6 本だけ（新しいテストは SharedPostgresContainer.migrated／empty）")
    void newIntegrationTestsUseTheSharedContainer() throws IOException {
        List<String> own;
        try (Stream<Path> s = Files.walk(TEST)) {
            own = s.filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> read(p).contains("new PostgreSQLContainer"))
                    .map(p -> TEST.relativize(p).toString().replace('\\', '/'))
                    .sorted()
                    .toList();
        }
        // 検索が効いていることを、確かに在る 1 本で示す（0 件の緑を信じない）
        assertThat(own).contains("migration/FlywayUpgradePathIntegrationTest.java");
        assertThat(own).as("新しいテストは SharedPostgresContainer.migrated(...)／empty(...) を使う。"
                        + "容器そのものを扱うなど本当に専用容器が要るなら理由を書いて OWN_CONTAINER_ALLOWED へ足す")
                .allMatch(OWN_CONTAINER_ALLOWED::contains);
    }

    private static String read(Path p) {
        try {
            return Files.readString(p);
        } catch (IOException e) {
            throw new IllegalStateException(p.toString(), e);
        }
    }
}
