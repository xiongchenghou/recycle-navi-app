package com.scrapmetalrecycling.guard;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * <h1>日本語の文中に紛れ込んだキリル文字を落とす</h1>
 *
 * <p>2026-09-20 に本番の javadoc へ「оператор」（キリル）が出た。4 回目である。
 * コンパイルも既存のテストも 1 つも赤にならない —— 字形が似ているので目視でも読み飛ばす。
 * だから機械で数える。
 *
 * <p>⚠️ <b>置き換え先を機械では決められない</b>ので、この守衛は検出だけを行い、
 * どう直すか（「操作員」なのか別の語なのか）は人が決める。
 */
class CyrillicInSourceGuardTest {

    /** キリル文字（U+0400〜U+04FF）。ギリシャ文字は別問題なのでここでは見ない。 */
    private static final Pattern CYRILLIC = Pattern.compile("[\\u0400-\\u04FF]");

    @Test
    void 本文にキリル文字が混ざっていない() throws IOException {
        List<String> hits = new ArrayList<>();
        int scanned = 0;

        for (Roots root : Roots.values()) {
            Path dir = resolve(root.relativePath);
            if (dir == null) {
                continue;
            }
            try (Stream<Path> walk = Files.walk(dir)) {
                List<Path> files = walk.filter(Files::isRegularFile)
                        .filter(p -> root.matches(p.getFileName().toString()))
                        .toList();
                scanned += files.size();
                for (Path file : files) {
                    List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
                    for (int i = 0; i < lines.size(); i++) {
                        if (CYRILLIC.matcher(lines.get(i)).find()) {
                            hits.add(file + ":" + (i + 1) + "  " + lines.get(i).trim());
                        }
                    }
                }
            }
        }

        // 母数 —— 「0 件」が「1 つも読まなかった」の言い換えになっていないことを示す。
        assertThat(scanned)
                .as("走査したファイル数（0 なら経路が間違っている）")
                .isGreaterThan(500);

        // 陽性対照 —— 検出そのものが働くことを、同じ述語で示す。
        assertThat(CYRILLIC.matcher("оператор").find())
                .as("陽性対照: キリル文字を検出できる")
                .isTrue();
        assertThat(CYRILLIC.matcher("操作員 operator オペレーター").find())
                .as("陰性対照: 日本語・英字・カナは拾わない")
                .isFalse();

        assertThat(hits)
                .as("日本語の文中にキリル文字が混ざっている（字形が似ているので目視では読み飛ばす）")
                .isEmpty();
    }

    /** 走査対象。後端の本体コードと前端のソース。 */
    private enum Roots {
        BACKEND("src/main/java", ".java"),
        FRONTEND("../frontend/src", ".ts", ".tsx");

        private final String relativePath;
        private final String[] suffixes;

        Roots(String relativePath, String... suffixes) {
            this.relativePath = relativePath;
            this.suffixes = suffixes;
        }

        boolean matches(String fileName) {
            for (String suffix : suffixes) {
                if (fileName.endsWith(suffix)) {
                    return true;
                }
            }
            return false;
        }
    }

    /** モジュール直下から走る場合とリポジトリ根から走る場合の両方に対応する。 */
    private static Path resolve(String relativePath) {
        Path direct = Paths.get(relativePath);
        if (Files.isDirectory(direct)) {
            return direct;
        }
        Path fromRepoRoot = Paths.get("backend").resolve(relativePath).normalize();
        return Files.isDirectory(fromRepoRoot) ? fromRepoRoot : null;
    }
}
