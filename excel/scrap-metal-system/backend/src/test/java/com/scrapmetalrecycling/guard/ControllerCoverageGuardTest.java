package com.scrapmetalrecycling.guard;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>「Controller は全 N 個」と書いたら、その N と一覧を機械で見る</b>（2026-09-20）。
 *
 * <p>大王の点検で判った実態: {@code skills/SKILL-backend-api.md} は
 * <b>全 31 個</b>・「個別記載が無いのは 2 個」と書いていたが、実際は <b>49 個</b>で、
 * <b>名前すら出てこない Controller が 10 個</b>あった
 * （受付・会社しらべ・法定台帳・来場カメラなど、この 2 週間で増えた分がまるごと）。
 * {@code CLAUDE.md} のほうも「39 Controller」で、<b>3 つの数字が三者三様</b>だった。</p>
 *
 * <p>数を書くこと自体は悪くない —— 読む人は「この文書で全部か」を知りたい。
 * 悪いのは<b>誰も見ていない数</b>。だから機械で結ぶ。</p>
 *
 * <p>⚠️ Controller を足したら 3 か所を直すことになる:
 * {@code SKILL-backend-api.md} の総数・同じ文書のどこか（節か一覧の行）・{@code CLAUDE.md} の総数。
 * <b>それが狙い</b> —— 足した人が一番よく分かっているうちに書かせる。</p>
 */
@DisplayName("Controller の数と一覧: 文書と実体を機械で結ぶ")
class ControllerCoverageGuardTest {

    /** surefire はモジュールの basedir（= backend/）で走る */
    private static final Path MODULE_DIR = Path.of("").toAbsolutePath();
    private static final Path DOC_ROOT = MODULE_DIR.getParent();
    private static final Path CONTROLLERS =
            MODULE_DIR.resolve("src/main/java/com/scrapmetalrecycling/controller");
    private static final Path API_DOC = DOC_ROOT.resolve("skills/SKILL-backend-api.md");
    private static final Path CLAUDE_MD = DOC_ROOT.resolve("CLAUDE.md");

    /** `実際の Controller は全 49 個` */
    private static final Pattern DOC_TOTAL = Pattern.compile("実際の Controller は全 (\\d+) 個");
    /** `（49 Controller、権限注解つき）` */
    private static final Pattern CLAUDE_TOTAL = Pattern.compile("(\\d+) Controller");

    private List<String> controllerNames() throws IOException {
        try (Stream<Path> s = Files.list(CONTROLLERS)) {
            return s.map(p -> p.getFileName().toString())
                    .filter(n -> n.endsWith("Controller.java"))
                    .map(n -> n.substring(0, n.length() - ".java".length()))
                    .sorted()
                    .toList();
        }
    }

    private String read(Path p) throws IOException {
        assertThat(p).as("文書が見つからない: " + p).exists();
        return Files.readString(p, StandardCharsets.UTF_8);
    }

    @Test
    @DisplayName("陽性対照: Controller を実際に数えられている")
    void weActuallyCountControllers() throws IOException {
        // 🔴 0 件のまま下を走らせると「全部載っている」が空振りで緑になる
        assertThat(controllerNames())
                .as("Controller が 1 つも見つからない（探した場所: " + CONTROLLERS + "）")
                .hasSizeGreaterThan(20);
    }

    @Test
    @DisplayName("🔴 SKILL-backend-api.md の総数が実体と一致する")
    void apiDocStatesTheRealTotal() throws IOException {
        int actual = controllerNames().size();
        Matcher m = DOC_TOTAL.matcher(read(API_DOC));
        assertThat(m.find())
                .as("SKILL-backend-api.md から「実際の Controller は全 ◯ 個」を取り出せない —— "
                        + "文言を変えたならこの正規表現も直すこと")
                .isTrue();
        assertThat(Integer.parseInt(m.group(1)))
                .as("SKILL-backend-api.md の Controller 総数（実体は " + actual + " 個）")
                .isEqualTo(actual);
    }

    @Test
    @DisplayName("🔴 CLAUDE.md の総数も同じ数を指す")
    void claudeMdStatesTheSameTotal() throws IOException {
        int actual = controllerNames().size();
        Matcher m = CLAUDE_TOTAL.matcher(read(CLAUDE_MD));
        assertThat(m.find()).as("CLAUDE.md から「◯ Controller」を取り出せない").isTrue();
        assertThat(Integer.parseInt(m.group(1)))
                .as("CLAUDE.md の Controller 総数（実体は " + actual + " 個）")
                .isEqualTo(actual);
    }

    @Test
    @DisplayName("🔴 どの Controller も名前が文書のどこかに在る（丸ごと存在しない状態を作らない）")
    void everyControllerIsNamedSomewhereInTheApiDoc() throws IOException {
        String doc = read(API_DOC);
        List<String> missing = controllerNames().stream().filter(n -> !doc.contains(n)).toList();
        assertThat(missing)
                .as("この Controller は SKILL-backend-api.md に名前すら出てこない。"
                        + "節を書くか、総数の下の一覧へ 1 行足すこと")
                .isEmpty();
    }
}
