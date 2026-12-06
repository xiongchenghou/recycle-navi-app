package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 旧写しを今回使えない理由（{@code reason}）を、前端が<b>全部</b>一言の理由へ直せるか。
 *
 * <p>なぜ要るか: 前端は対応表に無い理由を「使えません（理由コード）」へ倒す（使える扱いには
 * しない）。安全側ではあるが、後端が理由を 1 つ足しただけで、操作員には符号しか見えなくなる ——
 * REQ-20261005-07 で直した「理由を言わない」形へ静かに戻る。</p>
 *
 * <p>前端の試験から後端のソースを読むと CI と Vercel で {@code TS2307} になるので、
 * 両端の字面は後端の試験から読む（{@link PlateConstantsFrontEndParityTest} と同じ作法）。</p>
 */
@DisplayName("旧写しの不可理由: 後端の reason が前端の対応表に全部ある")
class StoredFrontReasonFrontEndParityTest {

    /** 後端: {@code .put("reason","X")} と、理由を返す関数（{@code …Reason(}・司機の 2 関数を含む 7 つ）の {@code return "X"} */
    private static final Pattern PUT_REASON = Pattern.compile("\\.put\\(\\s*\"reason\"\\s*,\\s*\"([A-Z_]+)\"\\s*\\)");
    private static final Pattern REASON_FN =
            Pattern.compile("private (?:static )?String \\w*Reason\\([\\s\\S]*?\\n {4}\\}");
    private static final Pattern RETURN_CODE = Pattern.compile("return\\s+\"([A-Z_]+)\"");
    /** 前端: {@code STORED_FRONT_REASON_GROUP} の中の {@code KEY: 'group'} */
    private static final Pattern FRONT_TABLE =
            Pattern.compile("STORED_FRONT_REASON_GROUP[^{]*\\{([\\s\\S]*?)\\n\\};");
    private static final Pattern FRONT_KEY = Pattern.compile("^\\s*([A-Z_]+):\\s*'", Pattern.MULTILINE);

    /**
     * 帯を出さない理由（旧写しが無い＝読み取りが通常の流れ）。対応表には載せない。
     * NO_CUSTOMER は押す前の予告（preview）だけが返す —— 客を選んでいない＝受付の帯は出ない（12-06）
     */
    private static final Set<String> NO_STRIP = Set.of("NO_STORED_FRONT", "NO_CUSTOMER");

    @Test
    @DisplayName("🔴 後端が返し得る reason はすべて前端の対応表にある")
    void 後端の理由はすべて前端にある() {
        Set<String> backend = backendReasons();
        Set<String> frontend = frontendKeys();

        // 母数と陽性対照を先に出す。正規表現が空振りして「0 個どうし一致」で緑にならないように
        assertThat(backend).as("後端の reason を拾えている").contains("MATERIAL_NOT_REVIEWED", "CURRENT_DOCUMENT_EXISTS", "NO_STORED_FRONT",
                "NOT_CORPORATE_CUSTOMER", "DRIVER_BIRTH_UNVERIFIED");
        assertThat(backend.size()).as("後端の reason の数（増減したら前端の対応表と文言も見直す）").isGreaterThanOrEqualTo(26);
        assertThat(frontend).as("前端の対応表を拾えている").contains("MATERIAL_NOT_REVIEWED", "IMAGE_UNREADABLE");

        Set<String> missing = new TreeSet<>(backend);
        missing.removeAll(frontend);
        missing.removeAll(NO_STRIP);
        assertThat(missing).as("前端 utils/counterStoredFrontView.ts の STORED_FRONT_REASON_GROUP に無い reason").isEmpty();
    }

    @Test
    @DisplayName("前端の対応表に、後端がもう返さない理由が残っていない")
    void 前端に死んだ理由が無い() {
        Set<String> stale = new TreeSet<>(frontendKeys());
        stale.removeAll(backendReasons());
        assertThat(stale).as("後端 CounterStoredFrontDocumentService が返さない reason").isEmpty();
    }

    private Set<String> backendReasons() {
        String src = readSource("src/main/java/com/scrapmetalrecycling/service/CounterStoredFrontDocumentService.java");
        Set<String> found = new TreeSet<>();
        Matcher put = PUT_REASON.matcher(src);
        while (put.find()) found.add(put.group(1));
        Matcher fn = REASON_FN.matcher(src);
        int functions = 0;
        while (fn.find()) {
            functions++;
            Matcher ret = RETURN_CODE.matcher(fn.group());
            while (ret.find()) found.add(ret.group(1));
        }
        assertThat(functions).as("sourceReason（hardSourceReason / reviewReason / imageReason に分割・目視照合 v3）/ subjectReason / driverSubjectReason / driverPersonReason / freshnessReason（住所・期限・大王 10-12）/ masterReason・documentReason（押す前の予告と共有・大王 12-06）の 10 関数を拾えている").isEqualTo(10);
        return found;
    }

    private Set<String> frontendKeys() {
        String src = readSource("../frontend/src/utils/counterStoredFrontView.ts");
        Matcher table = FRONT_TABLE.matcher(src);
        assertThat(table.find()).as("前端の STORED_FRONT_REASON_GROUP を取り出せない（書き方が変わったら正規表現も直す）").isTrue();
        Set<String> keys = new TreeSet<>();
        Matcher key = FRONT_KEY.matcher(table.group(1));
        while (key.find()) keys.add(key.group(1));
        return keys;
    }

    /** {@code PlateConstantsFrontEndParityTest.readSource} と同じ作法（実行位置に依存しない） */
    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) path = Paths.get("backend").resolve(relativePath);
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
