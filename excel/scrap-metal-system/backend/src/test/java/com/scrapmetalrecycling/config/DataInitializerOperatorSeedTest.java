package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.entity.Operator;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 空の DB に作る最初の操作員（2026-12-20 演示機の验收で発見: 実在の従業員名＋公開の初期パスワードが来訪者の目に触れた）。
 */
class DataInitializerOperatorSeedTest {

    @Test
    @DisplayName("最初の操作員は架空の名前・管理者 1 人と操作員 2 人・初回ログインで変更を強制")
    void defaultOperatorsAreFictional() {
        List<Operator> ops = DataInitializer.defaultOperators("h");
        assertThat(ops).extracting(Operator::getLoginCode).containsExactly("demo", "staff1", "staff2");
        assertThat(ops).extracting(Operator::getRole).containsExactly("ADMIN", "OPERATOR", "OPERATOR");
        assertThat(ops).allSatisfy(o -> {
            assertThat(o.getMustChangePassword()).isTrue();
            assertThat(o.getPasswordHash()).isEqualTo("h");
        });
    }

    @Test
    @DisplayName("初期化の源に実在の従業員名・旧いログイン ID が残っていない")
    void seedSourceHasNoRealStaffNames() throws IOException {
        String src = Files.readString(Path.of("src/main/java/com/scrapmetalrecycling/config/DataInitializer.java"),
                StandardCharsets.UTF_8);
        assertThat(src).as("母数: 源を読めている").contains("defaultOperators");
        // 実名は文字列で書かず符号位置で持つ（このテスト自身が実名を抱えないように）
        String surname = new String(new int[]{0x56DB, 0x672C, 0x677E}, 0, 3);
        String other = new String(new int[]{0x585A, 0x7530}, 0, 2);
        assertThat(src).doesNotContain(surname).doesNotContain(other)
                .doesNotContain("\"rika\"").doesNotContain("\"ryui\"").doesNotContain("\"makoto\"");
    }

    @Test
    @DisplayName("パスワード: 設定値があればそれ・デモで未設定なら公開の既定値を使わず乱数・手元開発は従来の既定値")
    void initialPasswordNeverUsesThePublicDefaultInDemo() {
        assertThat(DataInitializer.initialOperatorPassword("given", true, () -> "rnd")).isEqualTo("given");
        assertThat(DataInitializer.initialOperatorPassword("given", false, () -> "rnd")).isEqualTo("given");
        assertThat(DataInitializer.initialOperatorPassword(null, true, () -> "rnd")).isEqualTo("rnd");
        assertThat(DataInitializer.initialOperatorPassword("  ", true, () -> "rnd")).isEqualTo("rnd");
        assertThat(DataInitializer.initialOperatorPassword("", false, () -> "rnd"))
                .isEqualTo(DataInitializer.LOCAL_DEV_INITIAL_PASSWORD);
    }
}
