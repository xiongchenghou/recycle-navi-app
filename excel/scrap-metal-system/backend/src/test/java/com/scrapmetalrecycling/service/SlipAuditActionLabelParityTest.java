package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票の監査ログに書く action が、取引履歴の「この伝票の経過」で<b>画面の言葉に訳されている</b>こと。
 *
 * <p>🔴 2026-11-11 大王「这里头所有应该动起来的功能…是否有效」で詳細を実際に押して回ったら、経過に
 * {@code PHOTO_ADD}・{@code REASSIGN_CUSTOMER} が<b>内部名のまま</b>並んでいた。訳の表
 * （取引履歴の中にあった 11 種の表）で止まり、後から足した 10 種が素通りしていた。</p>
 *
 * <p>後端の書く側を数えて前端の表と突き合わせる（前端パッケージの外を読むので、作法どおり後端の試験から両端を読む）。</p>
 */
@DisplayName("監査ログの action は全部、取引履歴の経過で訳されている")
class SlipAuditActionLabelParityTest {

    /** {@code slipAuditService.logAction(slip, "PRINT", …)} ／ {@code logActionRequired(after, ACTION, …)} */
    private static final Pattern CALL = Pattern.compile("logAction\\w*\\(\\s*[^,()]+,\\s*(\"([A-Z_]+)\"|([A-Za-z_][A-Za-z0-9_.]*))\\s*,");
    /**
     * SQL で直接書く口（{@code INSERT INTO slip_audit_log (…) VALUES (?, ?, 'HONNIN_PRINT', …)}）。
     * 2026-11-21: 本人確認書の出力がこの形で書いていて上の CALL に拾われず、取引履歴の経過に「HONNIN_PRINT」のまま出ていた
     */
    private static final Pattern SQL_INSERT = Pattern.compile(
            "INSERT INTO slip_audit_log[^;]{0,300}?VALUES \\(\\?, \\?, '([A-Z_]+)'", Pattern.DOTALL);
    /** 前端 AUDIT_ACTION_LABEL_KEYS の鍵（画面が読む三語の表。FACES は色だけ） */
    private static final Pattern LABEL_KEY = Pattern.compile("^\\s{2}([A-Z_]+):\\s*'history\\.audit\\.[A-Za-z]+',", Pattern.MULTILINE);

    /** 字面でなく定数で渡している呼び口。増えたらここへ足す（足し忘れは下の断言が落とす） */
    private static final Map<String, String> CONSTANTS = Map.of("ACTION", SlipCustomerReassignService.ACTION,
            "ACK_ACTION", SaleTaxNoticeService.ACK_ACTION);

    @Test
    void everyWrittenActionHasAScreenLabel() throws IOException {
        Set<String> written = new TreeSet<>();
        Set<String> unresolved = new TreeSet<>();
        Path main = resolve("src/main/java");
        try (Stream<Path> files = Files.walk(main)) {
            for (Path f : (Iterable<Path>) files.filter(p -> p.toString().endsWith(".java"))::iterator) {
                String src = Files.readString(f);
                Matcher sql = SQL_INSERT.matcher(src);
                while (sql.find()) written.add(sql.group(1));
                Matcher m = CALL.matcher(src);
                while (m.find()) {
                    if (m.group(2) != null) {
                        written.add(m.group(2));
                    } else if (CONSTANTS.containsKey(m.group(3))) {
                        written.add(CONSTANTS.get(m.group(3)));
                    } else {
                        unresolved.add(f.getFileName() + ":" + m.group(3));
                    }
                }
            }
        }
        assertThat(unresolved).as("定数で渡す呼び口が増えた。CONSTANTS へ足す").isEmpty();
        // 母数: 書く側を本当に拾えているか（拾えないまま 0 で緑にしない）
        assertThat(written).as("後端の action を拾えていない").contains("CREATE", "PRINT", "VOID", "REASSIGN_CUSTOMER", "HONNIN_PRINT").hasSizeGreaterThan(15);

        String timeline = Files.readString(resolve("../frontend/src/utils/slipAuditTimeline.ts"));
        int from = timeline.indexOf("AUDIT_ACTION_LABEL_KEYS");
        assertThat(from).as("画面の訳の表が見つからない").isPositive();
        Set<String> labelled = new TreeSet<>();
        Matcher k = LABEL_KEY.matcher(timeline.substring(from, timeline.indexOf("};", from)));
        while (k.find()) labelled.add(k.group(1));
        assertThat(labelled).as("前端の表を読めていない").contains("CREATE", "PRINT").hasSizeGreaterThan(10);

        Set<String> missing = new TreeSet<>(written);
        missing.removeAll(labelled);
        assertThat(missing).as("取引履歴の経過に内部名のまま出る action（slipAuditTimeline.ts の AUDIT_ACTION_LABEL_KEYS と三語の訳を足す）").isEmpty();
    }

    private static Path resolve(String relative) {
        Path p = Paths.get(relative);
        if (!Files.exists(p)) p = Paths.get("backend").resolve(relative);   // リポジトリ直下から実行された場合
        assertThat(Files.exists(p)).as("見つかりません: " + relative).isTrue();
        return p;
    }
}
