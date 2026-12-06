package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>証件の値が顧客主档へ入る出口は決められた 2 本だけ、しかも氏名・住所・生年月日の 3 項目だけ</b>
 * （大王 2026-09-27 00:4x「自动替换…证件 100% 无条件信」・裁定表 #352。C-0 / G4b を覆した）。
 *
 * <h2>出口</h2>
 * <ol>
 *   <li>{@link CounterIdAutoTranscribeService} —— 伝票の保存で自動（今回）</li>
 *   <li>{@code CustomerIdDocumentService.transcribeAsDeclared} —— 操作員が押す「申告として転記」（裁定 14-2・既存）</li>
 * </ol>
 *
 * <p>主档の住所・生年月日・電話・郵便番号・証件番号をまとめて書く唯一の口は {@code profileFieldsUpdate}。
 * それを立てる所をこの 2 つに限れば、<b>証件の値が別の道から黙って主档へ入る</b>形を字面で止められる
 * （後端の新しい service が 1 行 {@code setProfileFieldsUpdate(true)} と書いた瞬間に赤くなる）。</p>
 *
 * <p>前端側の守りは {@code idDocumentAppliedFields.guard.test.ts}（読み取った値を前端の出口へ流さない）—— 変わらない。</p>
 */
@DisplayName("証明書の値 → 顧客主档の出口は 2 本・3 項目だけ")
class IdDocumentToMasterExitGuardTest {

    private static final Path MAIN = Path.of("src/main/java/com/scrapmetalrecycling");

    private static List<Path> javaSources() throws IOException {
        try (Stream<Path> s = Files.walk(MAIN)) {
            return s.filter(p -> p.toString().endsWith(".java")).toList();
        }
    }

    private static String read(Path p) {
        try {
            return Files.readString(p);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    @DisplayName("profileFieldsUpdate を立てる service は自動転記と申告として転記の 2 つだけ")
    void onlyTwoWritersRaiseTheProfileFlag() throws IOException {
        List<Path> sources = javaSources();
        assertThat(sources).hasSizeGreaterThan(100);   // 陽性対照: 走査が空転していない
        List<String> writers = sources.stream()
                .filter(p -> read(p).contains("setProfileFieldsUpdate("))
                .map(p -> p.getFileName().toString())
                .sorted().toList();
        assertThat(writers).containsExactly("CounterIdAutoTranscribeService.java", "CustomerIdDocumentService.java");
    }

    /**
     * 自動転記が<b>新しい値</b>を入れてよいのは氏名・住所・生年月日だけ。ほかの列は「今の値を渡し直す」
     * （{@code current.getXxx()}）以外を許さない —— 電話・郵便番号・証件番号を証件から書き始めたら赤。
     */
    @Test
    @DisplayName("🔴 自動転記が新しい値を入れる欄は氏名・住所・生年月日だけ（ほかは今の値を渡し直すのみ）")
    void autoTranscribeWritesOnlyTheThreeFields() {
        String src = read(MAIN.resolve("service/CounterIdAutoTranscribeService.java"));
        Matcher m = Pattern.compile("patch\\.(set\\w+)\\(([^;]*)\\);").matcher(src);
        int seen = 0;
        while (m.find()) {
            seen++;
            String setter = m.group(1);
            String arg = m.group(2).trim();
            if (List.of("setName", "setAddress", "setBirthDate", "setProfileFieldsUpdate").contains(setter)) continue;
            // 郵便番号だけは「今の値」か「新しい住所から郵便番号表で引いた値」（大王 2026-09-27 01:4x）。証件そのものからは入れない
            if ("setPostalCode".equals(setter)) {
                assertThat(arg).as("郵便番号の出どころ").matches("address \\? postalCodeFor\\(declared\\.address\\(\\)\\) : current\\.getPostalCode\\(\\)");
                continue;
            }
            assertThat(arg).as(setter + " に証明書の値を入れている").startsWith("current.get");
        }
        assertThat(seen).as("patch.set* が 1 つも見つからない＝検出器が壊れている").isGreaterThan(4);
    }
}
