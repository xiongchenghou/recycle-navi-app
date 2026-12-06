package com.scrapmetalrecycling.guard;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 古物台帳の「1 万円」判断は拆単の束の合計（{@code SlipLegalLedgerService.JUDGMENT_AMOUNT_SQL}）で行う。
 * 本張の金額（total_amount）を直接 1 万円と比べる書き方が一か所でも紛れると、分けた伝票の台帳判定が静かに割れる。
 * 字面でしか守れないので、次の 2 つを留める:
 * ① SQL の中で {@code total_amount} を 1 万円と比べない（比較は判断額の断片だけが持つ）
 * ② {@code antiqueLaw(} / {@code antiqueApplicable(} の金額実引数に {@code total_amount}・{@code getTotalAmount} を直接渡さない
 *
 * <p>白名単に載せるときは理由を書く（受付側のように「本張の金額で足りる」と言い切れる場所だけ）。</p>
 */
@DisplayName("古物の 1 万円判断は束合計の断片だけ（本張の金額を直接比べない）")
class AntiqueJudgmentAmountGuardTest {

    private static final Path MAIN = Path.of("src/main/java");
    /** 理由つき。ファイル名 → 理由 */
    private static final Set<String> WHITELIST = Set.of();

    static final Pattern SQL_COMPARE = Pattern.compile("total_amount[^\\n;\"]{0,24}>=\\s*10_?000");
    static final Pattern CALL_ARG = Pattern.compile("(antiqueLaw|antiqueApplicable)\\(\\s*([^,)]*(total_amount|getTotalAmount)[^,)]*)[,)]");

    static List<String> violations(String fileName, String source) {
        List<String> out = new ArrayList<>();
        if (WHITELIST.contains(fileName)) return out;
        Matcher m = SQL_COMPARE.matcher(source);
        while (m.find()) out.add(fileName + ": SQL で total_amount を 1 万円と比較 → " + m.group());
        m = CALL_ARG.matcher(source);
        while (m.find()) out.add(fileName + ": " + m.group(1) + " の金額実引数に本張の金額 → " + m.group(2));
        return out;
    }

    @Test
    @DisplayName("src/main/java に違反が無い（母数と陽性対照つき）")
    void noViolationsInMainSources() throws Exception {
        List<String> violations = new ArrayList<>();
        int scanned = 0;
        boolean sawJudgmentFragment = false;
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                String src = Files.readString(p);
                scanned++;
                sawJudgmentFragment |= src.contains("JUDGMENT_AMOUNT_SQL");
                violations.addAll(violations(p.getFileName().toString(), src));
            }
        }
        assertThat(scanned).as("母数: 読んだソース数").isGreaterThan(200);
        assertThat(sawJudgmentFragment).as("陽性対照: 判断額の断片そのものは読めている").isTrue();
        assertThat(violations).isEmpty();
    }

    @Test
    @DisplayName("違反サンプルは検出される（守卫が赤になる形）")
    void detectsViolatingSamples() {
        assertThat(violations("X.java", "\"SELECT 1 FROM slip_legal_ledger WHERE total_amount >= 10000\"")).hasSize(1);
        assertThat(violations("X.java", "count(*) FILTER (WHERE s.total_amount >= 10_000)")).hasSize(1);
        assertThat(violations("X.java", "LedgerLawJudgment.antiqueLaw(slip.getTotalAmount().longValue(), s, null)")).hasSize(1);
        assertThat(violations("X.java", "antiqueApplicable(r.get(\"total_amount\"), x)")).hasSize(1);
        assertThat(violations("X.java", "LedgerLawJudgment.antiqueLaw(amount, s, null)")).isEmpty();
        assertThat(violations("X.java", "(\" + JUDGMENT_AMOUNT_SQL + \") >= 10000")).isEmpty();
    }
}
