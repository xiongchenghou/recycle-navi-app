package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 一時計量票が正式伝票・現金・台帳・正式番号に<b>触れない</b>ことを、方法（メソッド）と SQL の層で固定する守衛。
 *
 * <p>クラス名だけでは足りない（A の指摘）: {@code SlipMapper} は MyBatis の {@code BaseMapper} を継承していて
 * insert/update/delete を最初から持つので、関連づけの検証のために注入すると、クラス名だけを見る守衛は素通りする。
 * だから ①SQL の文字列リテラルを読み、書き込み（INSERT/UPDATE/DELETE）の対象表が {@code temp_weigh_slips} だけか、
 * ②正式番号の序列・正式伝票のサービスや mapper への参照が無いか、を見る。</p>
 *
 * <p>守りが盲になっていないことは、<b>違反サンプルを食わせて赤くなる</b>ことで同じテストの中に持つ
 * （{@code violationSamplesAreCaught}）。母数（読めたファイル数・リテラル数）も断言する。</p>
 */
@DisplayName("一時計量票の反方向の守衛（正式伝票・現金・台帳・正式番号に触れない）")
class TempWeighSlipGuardTest {

    private static final Path MAIN_JAVA = Path.of("src/main/java/com/scrapmetalrecycling");
    private static final String OWN_TABLE = "temp_weigh_slips";

    private static final Pattern STRING_LITERAL = Pattern.compile("\"(?:[^\"\\\\\\n]|\\\\.)*\"");
    private static final Pattern WRITE_STATEMENT = Pattern.compile(
            "(?i)\\b(INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+([a-z_][a-z0-9_.]*)");
    /** 参照してはいけない名前（正式番号・正式伝票の書き込み口・MyBatis の書き込み付き基底） */
    private static final List<Pattern> FORBIDDEN_REFERENCES = List.of(
            Pattern.compile("\\bnextSlipNo\\b"),
            Pattern.compile("\\breserveNextSlipNo\\b"),
            Pattern.compile("(?i)\\bsetval\\b"),
            Pattern.compile("\\bslip_no_seq\\b"),
            // 型名だけでなく変数名（slipService.create(...) / slipMapper.updateById(...)）も捕まえる
            Pattern.compile("(?i)\\bslipService\\b"),
            Pattern.compile("(?i)\\b(slip|slipItem|cashLedgerEntry)Mapper\\b"),
            Pattern.compile("\\bBaseMapper\\b"),
            Pattern.compile("\\b(updateById|deleteById|insert)\\("));

    // ── 純関数（実ソースと違反サンプルの両方に使う） ──

    /** コメントを落とす（文字列リテラルは残す）。簡易だが、リテラル内の // は URL 等に無い前提で足りる */
    static String stripComments(String src) {
        String noBlock = Pattern.compile("/\\*.*?\\*/", Pattern.DOTALL).matcher(src).replaceAll(" ");
        return Pattern.compile("(?m)^\\s*//.*$|(?<=[;{}])\\s*//.*$").matcher(noBlock).replaceAll(" ");
    }

    /** SQL（文字列リテラル）の書き込みのうち、対象が自分の表でないもの */
    static List<String> foreignWrites(String src) {
        List<String> bad = new ArrayList<>();
        Matcher lit = STRING_LITERAL.matcher(stripComments(src));
        while (lit.find()) {
            Matcher w = WRITE_STATEMENT.matcher(lit.group());
            while (w.find()) {
                if (!w.group(2).equalsIgnoreCase(OWN_TABLE)) bad.add(w.group(1).trim() + " " + w.group(2));
            }
        }
        return bad;
    }

    /** 参照してはいけない名前が（コメント以外に）現れた箇所 */
    static List<String> forbiddenReferences(String src) {
        List<String> bad = new ArrayList<>();
        String code = stripComments(src);
        for (Pattern p : FORBIDDEN_REFERENCES) {
            Matcher m = p.matcher(code);
            while (m.find()) bad.add(m.group());
        }
        return bad;
    }

    private static List<Path> ownSources() throws IOException {
        try (Stream<Path> s = Files.walk(MAIN_JAVA)) {
            return s.filter(p -> p.getFileName().toString().startsWith("TempWeighSlip") && p.toString().endsWith(".java"))
                    .sorted().toList();
        }
    }

    // ── 実ソース ──

    @Test
    @DisplayName("TempWeighSlip* は自分の表以外へ INSERT/UPDATE/DELETE しない・正式番号や正式伝票の書き込み口を参照しない")
    void ownSourcesTouchOnlyTheirOwnTable() throws IOException {
        List<Path> files = ownSources();
        // 母数: 読めたこと自体を断言する（0 件だと以降が全部空転して緑になる）
        assertThat(files).as("読めた TempWeighSlip* のファイル数").hasSizeGreaterThanOrEqualTo(7);
        int writeLiterals = 0;
        for (Path f : files) {
            String src = Files.readString(f);
            assertThat(foreignWrites(src)).as("自分の表以外への書き込み SQL: " + f.getFileName()).isEmpty();
            assertThat(forbiddenReferences(src)).as("禁止の参照: " + f.getFileName()).isEmpty();
            Matcher lit = STRING_LITERAL.matcher(stripComments(src));
            while (lit.find()) if (WRITE_STATEMENT.matcher(lit.group()).find()) writeLiterals++;
        }
        assertThat(writeLiterals).as("書き込み SQL を実際に 1 本以上見つけて検査した（陽性対照）").isGreaterThanOrEqualTo(4);
    }

    @Test
    @DisplayName("関連づけのための正式伝票への接触は、専用の SELECT 1 本だけ")
    void slipsAreOnlyReadByOneDedicatedSelect() throws IOException {
        List<String> slipsSelects = new ArrayList<>();
        for (Path f : ownSources()) {
            Matcher lit = STRING_LITERAL.matcher(stripComments(Files.readString(f)));
            while (lit.find()) {
                if (Pattern.compile("(?i)\\bFROM\\s+slips\\b").matcher(lit.group()).find()) slipsSelects.add(lit.group());
            }
        }
        assertThat(slipsSelects).as("slips を読む SQL").hasSize(1);
        assertThat(slipsSelects.get(0)).startsWith("\"SELECT ");
    }

    @Test
    @DisplayName("正方向: 一時計量票の表と序列は TempWeighSlip* の外で参照されない")
    void tableAndSequenceAreNotUsedElsewhere() throws IOException {
        List<String> leaks = new ArrayList<>();
        int scanned = 0;
        try (Stream<Path> s = Files.walk(MAIN_JAVA)) {
            for (Path p : s.filter(x -> x.toString().endsWith(".java")).toList()) {
                scanned++;
                if (p.getFileName().toString().startsWith("TempWeighSlip")) continue;
                String code = stripComments(Files.readString(p));
                if (code.contains(OWN_TABLE) || code.contains("temp_slip_no_seq")) leaks.add(p.getFileName().toString());
            }
        }
        assertThat(scanned).as("走査した Java ファイル数").isGreaterThan(300);
        assertThat(leaks).as("別の場所から一時計量票の表・序列を参照している").isEmpty();
    }

    // ── 守衛が盲でないこと（違反サンプルを食わせて赤くなる） ──

    @Test
    @DisplayName("違反サンプルは検出される（正式伝票・現金・台帳への書き込み、正式番号、Slip の書き込み口）")
    void violationSamplesAreCaught() {
        List<String> badWrites = List.of(
                "jdbc.update(\"UPDATE slips SET status='VOID' WHERE id=?\", id);",
                "jdbc.update(\"INSERT INTO cash_ledger_entries (a) VALUES (1)\");",
                "jdbc.update(\"DELETE FROM slip_items WHERE slip_id=?\", id);",
                "jdbc.update(\"insert into slip_legal_ledger (a) values (1)\");",
                "jdbc.update(\"UPDATE   public.slips SET x=1\");");
        for (String s : badWrites) assertThat(foreignWrites(s)).as(s).isNotEmpty();

        List<String> badRefs = List.of(
                "slipMapper.updateById(slip);",
                "private final SlipMapper slipMapper;",
                "jdbc.queryForObject(\"SELECT nextval('slip_no_seq')\", Integer.class);",
                "jdbc.queryForObject(\"SELECT setval('temp_slip_no_seq', 1)\", Long.class);",
                "slipService.create(request);",
                "class X extends BaseMapper<Y> {}",
                "mapper.insert(row);");
        for (String s : badRefs) assertThat(forbiddenReferences(s)).as(s).isNotEmpty();
    }

    @Test
    @DisplayName("正しい書き方は通る（自分の表への書き込み・slips の読み取り・コメント内の言及）")
    void legitimateCodeIsNotFlagged() {
        String ok = """
                // slips へは INSERT/UPDATE/DELETE しない。nextSlipNo も使わない
                /** SlipService を呼ばない。UPDATE slips もしない */
                jdbc.update("UPDATE temp_weigh_slips SET print_count = print_count + 1 WHERE id = ?", id);
                jdbc.update("INSERT INTO temp_weigh_slips (a) VALUES (1) ON CONFLICT DO NOTHING");
                jdbc.query("SELECT id, status FROM slips WHERE id = ?", mapper, id);
                jdbc.queryForObject("SELECT nextval('temp_slip_no_seq')", Integer.class);
                """;
        assertThat(foreignWrites(ok)).isEmpty();
        assertThat(forbiddenReferences(ok)).isEmpty();
    }
}
