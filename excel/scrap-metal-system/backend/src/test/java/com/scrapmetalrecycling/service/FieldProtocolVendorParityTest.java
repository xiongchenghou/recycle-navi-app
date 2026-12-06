package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の通信規約（{@code field-frontend/src/*.mjs}）を主前端へ写した
 * {@code frontend/src/field/protocol/*.mjs} が、<b>元と一字も違わないか</b>を突き合わせる。
 *
 * <p>なぜ要るか: 規約の正本は field-frontend 側で、そちらの試験（node --test・ブラウザ試験）が
 * 守っている。主前端の写しが黙ってずれると、<b>試験で守られていない別物</b>が本番の外場で動く。
 * 主前端の vitest からは包の外を読めない（{@code ?raw} で外を読む作りは禁止）ので、両方を見られる
 * 後端の試験で固定する（{@link PlateConstantsFrontEndParityTest} と同じ作法）。</p>
 *
 * <p>意図して変えた写しは {@link #INTENTIONAL_DIFFS} に理由付きで載せる（いまは 0 件）。
 * 元を直したら写しも同じ便で写し直す —— 写しだけ直さない。</p>
 */
@DisplayName("外場の通信規約: 主前端の写しが field-frontend の元と一致しているか")
class FieldProtocolVendorParityTest {

    private static final String VENDOR_DIR = "../frontend/src/field/protocol";
    private static final String ORIGIN_DIR = "../field-frontend/src";

    /** 写した数。増減したら「閉包を取り直した」ことを意味するので、ここも同じ便で直す */
    private static final int EXPECTED_VENDORED = 52;

    /** 意図して元と変えた写し: ファイル名 → 理由。空のままが正しい状態 */
    private static final Map<String, String> INTENTIONAL_DIFFS = Map.of();

    private static final Pattern RELATIVE_IMPORT =
            Pattern.compile("(?:import|export)\\s[^;]*?from\\s+['\"](\\./[^'\"]+)['\"]|import\\s*\\(\\s*['\"](\\./[^'\"]+)['\"]\\s*\\)");

    @Test
    @DisplayName("写しの数が決めた数と同じ")
    void vendoredCount() {
        assertThat(vendoredNames()).hasSize(EXPECTED_VENDORED);
    }

    @Test
    @DisplayName("写しは元とバイト単位で同じ（意図した差分を除く）")
    void vendoredFilesAreByteIdentical() {
        List<String> drifted = new ArrayList<>();
        for (String name : vendoredNames()) {
            if (INTENTIONAL_DIFFS.containsKey(name)) continue;
            Path origin = dir(ORIGIN_DIR).resolve(name);
            assertThat(Files.exists(origin))
                    .as("元が無い写し: " + name + "（field-frontend/src で改名・削除されたなら写しも直す）")
                    .isTrue();
            if (!Arrays.equals(bytes(dir(VENDOR_DIR).resolve(name)), bytes(origin))) drifted.add(name);
        }
        assertThat(drifted)
                .as("field-frontend/src の元とずれた写し（元から写し直すか、理由付きで INTENTIONAL_DIFFS へ）")
                .isEmpty();
    }

    @Test
    @DisplayName("意図した差分は実際に差がある（直ったのに載せっぱなしにしない）")
    void intentionalDiffsStillDiffer() {
        for (String name : INTENTIONAL_DIFFS.keySet()) {
            assertThat(Arrays.equals(bytes(dir(VENDOR_DIR).resolve(name)), bytes(dir(ORIGIN_DIR).resolve(name))))
                    .as("INTENTIONAL_DIFFS に載っているのに元と同じ: " + name)
                    .isFalse();
        }
    }

    @Test
    @DisplayName("写しの相対 import は全部写しの中で解決する（閉包が欠けていない）")
    void vendoredImportsAreClosed() {
        TreeSet<String> names = new TreeSet<>(vendoredNames());
        List<String> missing = new ArrayList<>();
        for (String name : names) {
            String src = new String(bytes(dir(VENDOR_DIR).resolve(name)), StandardCharsets.UTF_8);
            Matcher m = RELATIVE_IMPORT.matcher(src);
            while (m.find()) {
                String spec = m.group(1) != null ? m.group(1) : m.group(2);
                String target = spec.substring(2);
                if (!names.contains(target)) missing.add(name + " → " + spec);
            }
        }
        assertThat(missing).as("写しから import しているのに写していないファイル").isEmpty();
    }

    private List<String> vendoredNames() {
        try (Stream<Path> s = Files.list(dir(VENDOR_DIR))) {
            return s.map(p -> p.getFileName().toString()).filter(n -> n.endsWith(".mjs")).sorted().toList();
        } catch (IOException e) {
            throw new AssertionError("写しの一覧を読めません: " + VENDOR_DIR, e);
        }
    }

    /** {@link PlateConstantsFrontEndParityTest#readSource} と同じ作法（実行位置に依存しない） */
    private static Path dir(String relative) {
        Path path = Paths.get(relative);
        if (!Files.isDirectory(path)) path = Paths.get("backend").resolve(relative);
        assertThat(Files.isDirectory(path)).as("フォルダが見つかりません: " + relative).isTrue();
        return path;
    }

    private static byte[] bytes(Path path) {
        try {
            return Files.readAllBytes(path);
        } catch (IOException e) {
            throw new AssertionError("読めません: " + path, e);
        }
    }
}
