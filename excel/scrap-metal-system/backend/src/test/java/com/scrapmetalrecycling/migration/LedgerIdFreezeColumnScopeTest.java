package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 台帳に凍結した生年月日・書類番号（V116）を<b>読んでよい場所を固定する</b>。
 *
 * <p>台帳の既存の出口（台帳 PDF・CSV 12 枚・税理士 CSV）は社外へ出る紙で、V101 以来
 * 証件セットを載せない方針。この 2 列を載せるのは大王が確定した<b>本人確認書</b>だけ。
 * 出口の SELECT に「ついでに」足されると、黙って社外へ出る。</p>
 *
 * <p>🔴 <b>住所は 2026-09-27 10:4x に開いた</b>（大王「台帐…都没有地址」・0 が原話を確認）——
 * 証件で本人確認した便の住所は {@code counterparty_address} に載り、台帳の全出口と税理士 CSV へ出る
 * （口径は {@code LedgerAddressRule}、守りは {@code SlipLegalLedgerIntegrationTest}）。
 * 生年月日・書類番号・証件の氏名は<b>開いていない</b>ので、この守衛はそのまま。</p>
 *
 * <p>本人確認書の実装を足すときは、そのクラスを {@link #ALLOWED} に足す（意図して増やす）。</p>
 */
@DisplayName("台帳に凍結した生年月日・書類番号を読むのは許した場所だけ")
class LedgerIdFreezeColumnScopeTest {

    private static final Set<String> ALLOWED = Set.of(
            "service/SlipLegalLedgerService.java",    // 書き込み点
            "service/HonninKakuninPdfService.java",  // 本人確認書以外へ公開しない
            // 本人確認書を「探して選ぶ」（大王 2026-11-21）: 生年月日・番号で探して同じ人を束ねる。番号は応答に出さない
            "service/HonninKakuninSearchService.java",
            // V129: 明示差替だけで旧受付の凍結列を外す書込点。旧資料は長期auditへ保持し、読取/外部出力には使わない。
            "service/CounterQuickVisitService.java");  // 本人確認書（大王 2026-09-26 草稿 B）—— 読むのはここだけ

    private static final List<String> COLUMNS = List.of("frozen_birth_date", "frozen_id_doc_no");

    @Test
    void onlyAllowedClassesTouchTheFrozenIdColumns() throws IOException {
        Path root = Path.of("src/main/java/com/scrapmetalrecycling");
        List<Path> files;
        try (Stream<Path> s = Files.walk(root)) {
            files = s.filter(p -> p.toString().endsWith(".java")).toList();
        }
        assertThat(files).as("母数: 後端のソースを読めている").hasSizeGreaterThan(300);

        List<String> touching = files.stream()
                .filter(p -> {
                    try {
                        String src = Files.readString(p, StandardCharsets.UTF_8);
                        return COLUMNS.stream().anyMatch(src::contains);
                    } catch (IOException e) {
                        throw new RuntimeException(e);
                    }
                })
                .map(p -> root.relativize(p).toString().replace('\\', '/'))
                .toList();

        assertThat(touching).as("陽性対照: 書き込み点は確かに触っている").contains("service/SlipLegalLedgerService.java");
        assertThat(touching).as("許していない場所がこの 2 列に触れている").isSubsetOf(ALLOWED);
    }
}
