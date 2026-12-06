package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「内場（PC）が作った外場の行」を見分ける約束を固定する（2.0 11-12 裁決①・協議は変えない）。
 *
 * <p>外場の快照は誰が作った行かを出さない（{@code created_actor_kind} は DB にだけ在る）。だから外場は
 * <b>読取の番号の頭</b>で見分ける: PC の 2 経路は {@code pc-} + UUID、外場は素の UUID。
 * 外場の {@code fieldModel.isOfficeRow} はこれを頼りに「内場の行は外場で行ごと消さない」を決める。</p>
 *
 * <p>どちらかが黙って変わると、内場の行が外場で消せるようになる（PC から {@code pc-} が落ちた）か、
 * 外場の行が外場で消せなくなる（外場が {@code pc-} を付け始めた）。どちらも画面では気づけないので字面で守る。
 * 作法は {@link PlateConstantsFrontEndParityTest} の {@code readSource()}。</p>
 */
@DisplayName("PC が作る外場の読取は pc- で始まり、外場が作る読取は素の UUID")
class PcReadingIdPrefixParityTest {

    @Test
    @DisplayName("外場へ回す（後端）は pc- + UUID で行と読取を作る")
    void handoverUsesPcPrefix() {
        assertThat(readSource("src/main/java/com/scrapmetalrecycling/service/FieldHandoverService.java"))
                .contains("\"pc-\"+UUID.randomUUID()");
    }

    @Test
    @DisplayName("PC で足す（前端 fieldPcEdit）は pc- + UUID・外場の判定は同じ頭を見る")
    void pcEditAndFieldJudgeShareThePrefix() {
        assertThat(readSource("../frontend/src/utils/fieldPcEdit.ts"))
                .contains("newPcReadingId = () => `pc-${crypto.randomUUID()}`");
        String model = readSource("../frontend/src/field/fieldModel.ts");
        assertThat(model).contains("export const PC_READING_ID_PREFIX = 'pc-';");
        assertThat(model).contains("row.readingId.startsWith(PC_READING_ID_PREFIX)");
    }

    /** 外場の協議（2 つの写し）の番号の既定: {@code allocateXxx = () => crypto.randomUUID()} */
    private static final Pattern ALLOCATE = Pattern.compile("allocate\\w*\\s*=\\s*\\(\\)\\s*=>\\s*([^,}]+)");

    @Test
    @DisplayName("外場の協議は素の crypto.randomUUID() で番号を作る（pc- を付けない）")
    void fieldProtocolAllocatesBareUuid() {
        int seen = 0;
        for (String dir : List.of("../frontend/src/field/protocol", "../field-frontend/src")) {
            for (Path p : mjsUnder(dir)) {
                String src = read(p);
                assertThat(src).as(p + " に pc- が現れた").doesNotContain("pc-");
                Matcher m = ALLOCATE.matcher(src);
                while (m.find()) {
                    assertThat(m.group(1).trim()).as(p + " の番号の既定").isEqualTo("crypto.randomUUID()");
                    seen++;
                }
            }
        }
        // 空振り（置き場や書き方が変わって 1 件も読めない）を「一致」と読み違えない
        assertThat(seen).as("allocate の既定を読めた数").isGreaterThanOrEqualTo(10);
    }

    private static List<Path> mjsUnder(String relativeDir) {
        Path dir = resolve(relativeDir);
        assertThat(Files.isDirectory(dir)).as("置き場が見つかりません: " + relativeDir).isTrue();
        try (Stream<Path> s = Files.list(dir)) {
            List<Path> out = s.filter(p -> p.toString().endsWith(".mjs") && !p.toString().endsWith(".test.mjs")).sorted().toList();
            assertThat(out).as(relativeDir + " の .mjs").hasSizeGreaterThanOrEqualTo(5);
            return out;
        } catch (IOException e) {
            throw new AssertionError("一覧を読めません: " + dir, e);
        }
    }

    private static Path resolve(String relativePath) {
        Path path = Paths.get(relativePath);
        return Files.exists(path) ? path : Paths.get("backend").resolve(relativePath);
    }

    private static String readSource(String relativePath) {
        Path path = resolve(relativePath);
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        return read(path);
    }

    private static String read(Path path) {
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
