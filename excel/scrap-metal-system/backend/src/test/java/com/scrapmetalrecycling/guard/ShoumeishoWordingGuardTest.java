package com.scrapmetalrecycling.guard;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * <h1>日本語の文言に「証件」を書かない（「証明書」と書く）</h1>
 *
 * <p>大王 2026-10-19「这里写的证件是不对的，証明書才对」。「証件」は中国語の「证件」を
 * 日本の字に直しただけで日本語ではない。後端の文字列は、画面の提示・監査の記録・
 * 本人確認記録や法定台帳の PDF にそのまま出る。
 *
 * <p>見るのは<b>文字列リテラルだけ</b>（コメント・javadoc は開発者向けなので見ない）。
 */
class ShoumeishoWordingGuardTest {

    private static final String WRONG = "証件";

    @Test
    void 文字列リテラルに証件が無い() throws IOException {
        Path dir = resolve("src/main/java");
        assertThat(dir).as("src/main/java が見つからない").isNotNull();

        List<String> hits = new ArrayList<>();
        int scanned = 0;
        try (Stream<Path> walk = Files.walk(dir)) {
            List<Path> files = walk.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().endsWith(".java"))
                    .toList();
            scanned = files.size();
            for (Path file : files) {
                String src = Files.readString(file, StandardCharsets.UTF_8);
                for (String lit : literals(src)) {
                    if (lit.contains(WRONG)) {
                        hits.add(file.getFileName() + "  " + lit);
                    }
                }
            }
        }

        assertThat(scanned).as("走査したファイル数（0 なら経路が間違っている）").isGreaterThan(500);
        assertThat(hits).as("日本語の文言は「証明書」と書く").isEmpty();
    }

    /**
     * 店頭告知（A4・カード・受付変更）は印刷してお客様へ見せる・渡す紙。画面ではないが同じ語を守る。
     * HTML コメント（制作メモ）は見ない。
     */
    @Test
    void 店頭告知の印刷物に証件が無い() throws IOException {
        Path docs = resolve("../docs");
        assertThat(docs).as("docs が見つからない").isNotNull();

        List<String> hits = new ArrayList<>();
        List<Path> files;
        try (Stream<Path> walk = Files.list(docs)) {
            files = walk.filter(p -> {
                String name = p.getFileName().toString();
                return name.contains("店頭告知") && name.endsWith(".html");
            }).toList();
        }
        for (Path file : files) {
            String visible = Files.readString(file, StandardCharsets.UTF_8).replaceAll("(?s)<!--.*?-->", "");
            if (visible.contains(WRONG)) {
                hits.add(file.getFileName().toString());
            }
        }

        assertThat(files).as("店頭告知の HTML（A4・カード・受付変更 × 3 語）").hasSizeGreaterThanOrEqualTo(9);
        assertThat(hits).as("店頭告知の印刷物は「証明書」と書く").isEmpty();
    }

    @Test
    void 検出の対照_文字列は拾いコメントは拾わない() {
        String sample = String.join("\n",
                "// 証件 はコメント",
                "/** 証件 の javadoc */",
                "String a = \"証件A\";",
                "String b = \"\\\"x\\\" 証件B\";",
                "char c = '\"';",
                "String d = \"\"\"",
                "    証件D",
                "    \"\"\";",
                "String e = \"証明書E\";");
        List<String> found = literals(sample).stream().filter(s -> s.contains(WRONG)).toList();
        assertThat(found).hasSize(3);
        assertThat(literals(sample)).anyMatch(s -> s.contains("証明書E"));
    }

    /** Java の字句をざっと追い、コメントの外にある文字列リテラル（テキストブロック含む）を返す。 */
    static List<String> literals(String src) {
        List<String> out = new ArrayList<>();
        int i = 0;
        int n = src.length();
        while (i < n) {
            char c = src.charAt(i);
            if (src.startsWith("//", i)) {
                int j = src.indexOf('\n', i);
                i = j < 0 ? n : j;
            } else if (src.startsWith("/*", i)) {
                int j = src.indexOf("*/", i + 2);
                i = j < 0 ? n : j + 2;
            } else if (src.startsWith("\"\"\"", i)) {
                int j = src.indexOf("\"\"\"", i + 3);
                int end = j < 0 ? n : j + 3;
                out.add(src.substring(i, end));
                i = end;
            } else if (c == '"' || c == '\'') {
                int j = i + 1;
                while (j < n && src.charAt(j) != c && src.charAt(j) != '\n') {
                    if (src.charAt(j) == '\\') {
                        j++;
                    }
                    j++;
                }
                int end = Math.min(j + 1, n);
                if (c == '"') {
                    out.add(src.substring(i, end));
                }
                i = end;
            } else {
                i++;
            }
        }
        return out;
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
