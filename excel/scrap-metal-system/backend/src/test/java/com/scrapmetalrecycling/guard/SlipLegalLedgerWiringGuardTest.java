package com.scrapmetalrecycling.guard;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「明細を書いたのに法定台帳を書かない道」を作れないようにする（便4）。
 *
 * <h2>なぜ呼び出し点を数えるのか</h2>
 * 伝票が生まれる・変わる入口は 4 つ在り、{@code slipMapper.insert} は 1 か所へ
 * 集約されていない。台帳の書き込みを<b>入口ごとに手で足す</b>形にすると、
 * 5 本目の道が生えた日に 1 つだけ落ちる —— 例外も試験失敗も出ず、
 * <b>その経路の伝票だけが永久に台帳へ載らない</b>（{@code last-hop-never-connected}）。
 *
 * <p>だから不変量を機械で持つ: <b>明細を insert するメソッドは、必ず台帳も書く。</b>
 * 台帳は明細が揃ってからでないと組み立てられない（銅の判定に要る）ので、
 * 「insert を包む」形には出来ない。ゆえに<b>メソッド単位</b>で見る。</p>
 *
 * <p>⚠️ この試験を消さないこと。消すと、次に伝票の保存経路を足した人が
 * 台帳を書き忘れ、しかも誰も気づかない。</p>
 */
@DisplayName("法定台帳の接線: 明細を書く道は必ず台帳も書く")
class SlipLegalLedgerWiringGuardTest {

    private static final Path SOURCE = Path.of(
            "src/main/java/com/scrapmetalrecycling/service/SlipService.java");

    private static final String WRITES_ITEMS = "slipItemMapper.insert(";
    /**
     * 台帳は<b>savepoint の中でだけ</b>書く（A の査読 2026-09-26）。同じ取引で直接呼ぶと、台帳の SQL が
     * 失敗した瞬間に伝票の保存ごと巻き戻る（#276 / #295 と同じ形）。だから明細を書くメソッドが呼ぶべきは
     * この 1 本で、生の {@code legalLedger.upsertFor(} は下の試験がこの 1 本の中にしか居させない。
     */
    private static final String WRITES_LEDGER = "upsertLegalLedgerInSavepoint(";
    private static final String RAW_LEDGER_CALL = "legalLedger.upsertFor(";
    private static final String SAVEPOINT_HELPER = "upsertLegalLedgerInSavepoint";

    @Test
    @DisplayName("走査対象が実在する（恒真試験にしない）")
    void sourceExists() throws IOException {
        assertThat(SOURCE).exists();
        String body = Files.readString(SOURCE, StandardCharsets.UTF_8);
        assertThat(body.length()).as("SlipService の行数が極端に減っていないこと").isGreaterThan(100_000);
        // 陽性対照: 探している形そのものが在る
        assertThat(body).contains(WRITES_ITEMS);
    }

    @Test
    @DisplayName("明細を insert するメソッドは、同じメソッドの中で台帳も書いている")
    void everyItemWriterAlsoWritesTheLedger() throws IOException {
        Map<String, String> methods = methodsOf(Files.readString(SOURCE, StandardCharsets.UTF_8));

        List<String> itemWriters = methods.entrySet().stream()
                .filter(e -> strip(e.getValue()).contains(WRITES_ITEMS))
                .map(Map.Entry::getKey)
                .toList();

        // 母数を先に言う。0 件を「違反なし」と読み違えないため
        assertThat(itemWriters)
                .as("明細を書くメソッドが見つかっていること（見つからなければ走査が壊れている）")
                .hasSizeGreaterThanOrEqualTo(4);

        List<String> missing = itemWriters.stream()
                .filter(name -> !strip(methods.get(name)).contains(WRITES_LEDGER))
                .toList();

        assertThat(missing)
                .as("明細を書くのに法定台帳を書いていないメソッド（母数 %d 件中）", itemWriters.size())
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 台帳を savepoint の外で直接書くメソッドが無い（書けば伝票ごと巻き戻る形になる）")
    void theLedgerIsOnlyWrittenInsideTheSavepoint() throws IOException {
        Map<String, String> methods = methodsOf(Files.readString(SOURCE, StandardCharsets.UTF_8));
        // 鍵は「宣言の 1 行@順番」。名前ではなく宣言で見分ける
        java.util.function.Predicate<String> isHelper = key -> key.contains(" " + SAVEPOINT_HELPER + "(");
        List<String> helpers = methods.keySet().stream().filter(isHelper).toList();
        assertThat(helpers).as("savepoint の 1 本が実在する").hasSize(1);
        assertThat(strip(methods.get(helpers.getFirst())))
                .as("陽性対照: その中で台帳を書いている").contains(RAW_LEDGER_CALL);
        List<String> direct = methods.entrySet().stream()
                .filter(e -> !isHelper.test(e.getKey()))
                .filter(e -> strip(e.getValue()).contains(RAW_LEDGER_CALL))
                .map(Map.Entry::getKey)
                .toList();
        assertThat(direct).as("savepoint を通らずに台帳を書いているメソッド").isEmpty();
    }

    /** 注釈の中に禁止形が書いてあるので、必ずコメントを外してから見る */
    private static String strip(String src) {
        return src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("(?m)//.*$", "");
    }

    /**
     * 深さ 4 のインデントで始まるメソッドを、対応する {@code "    }"} まで切り出す。
     * このリポジトリの整形に依存するが、依存していることが崩れれば
     * {@link #everyItemWriterAlsoWritesTheLedger} の母数断言が先に落ちる。
     */
    private static Map<String, String> methodsOf(String source) {
        Map<String, String> out = new LinkedHashMap<>();
        String[] lines = source.split("\n", -1);
        String current = null;
        List<String> buf = new ArrayList<>();
        for (String line : lines) {
            if (current == null) {
                if (line.matches("^    (public|private|protected)[^;=]*\\([^;]*\\)[^;]*\\{\\s*$")
                        || line.matches("^    (public|private|protected)[^;=]*\\(.*$")) {
                    current = line.trim();
                    buf.clear();
                    buf.add(line);
                }
            } else {
                buf.add(line);
                if (line.equals("    }")) {
                    out.put(current + "@" + out.size(), String.join("\n", buf));
                    current = null;
                }
            }
        }
        return out;
    }
}
