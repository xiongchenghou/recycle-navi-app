package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * F2 受入コア: 2026年6月分の実物税理士提出CSV（黄金ファイル）とのバイト完全一致回帰。
 *
 * 黄金ファイルをテスト用パーサーで生成器の入力行モデルへ読み戻し
 * （全てのデータ癖をデータとして保持）、Excel使用範囲アーティファクトの
 * パラメータにサンプル実測値を渡して生成した結果が、黄金ファイルと
 * 1バイトも違わないことを検証する。
 */
@DisplayName("税理士CSV 202606 バイト回帰テスト")
class TaxReportCsvRegressionTest {

    private byte[] loadGolden(String name) throws IOException {
        String path = "/tax-samples/202606/" + name;
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("黄金ファイルが存在すること: " + path).isNotNull();
            return in.readAllBytes();
        }
    }

    /** バイト不一致時に最初の相違オフセット＋前後の16進コンテキストを表示する */
    static void assertBytesEqual(byte[] expected, byte[] actualCrlf) {
        // 仓库内の 6 月黄金サンプルは LF、生成器は実発送どおり CRLF（2026-10-10）。改行だけ揃えて 1 バイト単位で比べる
        byte[] actual = new String(actualCrlf, java.nio.charset.StandardCharsets.ISO_8859_1)
                .replace("\r\n", "\n").getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
        if (Arrays.equals(expected, actual)) {
            return;
        }
        int n = Math.min(expected.length, actual.length);
        int off = n;  // 長さ違いのみの場合
        for (int i = 0; i < n; i++) {
            if (expected[i] != actual[i]) {
                off = i;
                break;
            }
        }
        int from = Math.max(0, off - 24);
        int toE = Math.min(expected.length, off + 24);
        int toA = Math.min(actual.length, off + 24);
        fail(String.format(
                "バイト不一致: offset=%d (expected長=%d, actual長=%d)%n" +
                        "expected[%d..%d]: %s%n" +
                        "actual  [%d..%d]: %s%n" +
                        "expected文脈: %s%n" +
                        "actual文脈  : %s",
                off, expected.length, actual.length,
                from, toE, hex(expected, from, toE),
                from, toA, hex(actual, from, toA),
                text(expected, from, toE), text(actual, from, toA)));
    }

    private static String hex(byte[] b, int from, int to) {
        StringBuilder sb = new StringBuilder();
        for (int i = from; i < to; i++) {
            sb.append(String.format("%02x ", b[i]));
        }
        return sb.toString();
    }

    private static String text(byte[] b, int from, int to) {
        return new String(b, from, to - from, java.nio.charset.StandardCharsets.UTF_8)
                .replace("\n", "\\n");
    }

    @Test
    @DisplayName("仕入記録: 黄金ファイルとバイト完全一致（1983データ行+空行364行）")
    void purchaseCsvByteIdentical() throws IOException {
        byte[] golden = loadGolden("202606_仁和商事_仕入記録.csv");
        var parsed = TaxGoldenSampleParser.parsePurchase(golden);

        // サンプル実測: データ1983行、末尾空行364行、フラグ4種
        assertThat(parsed.rows()).hasSize(1983);
        assertThat(parsed.trailingBlankRows()).isEqualTo(364);
        assertThat(parsed.rows().stream().map(r -> r.flag()).distinct())
                .containsExactlyInAnyOrder("", "T", "T ", "月结T");

        byte[] generated = TaxReportCsvGenerator.generatePurchaseCsv(
                parsed.rows(), parsed.trailingBlankRows());
        assertBytesEqual(golden, generated);
    }

    @Test
    @DisplayName("売上記録: 黄金ファイルとバイト完全一致（2027年誤入力行・列1マーク含む）")
    void salesCsvByteIdentical() throws IOException {
        byte[] golden = loadGolden("202606_仁和商事_売上記録.csv");
        var rows = TaxGoldenSampleParser.parseSales(golden);

        // サンプル実測: 70明細行、2027年の誤入力が3行（データとして保持）
        assertThat(rows).hasSize(70);
        assertThat(rows.stream().filter(r -> r.year() == 2027).count()).isEqualTo(3);

        byte[] generated = TaxReportCsvGenerator.generateSalesCsv(rows, TaxReportCsvGenerator.SALES_HEADER_LEGACY);   // 6 月実物は旧表頭
        assertBytesEqual(golden, generated);
    }

    @Test
    @DisplayName("経費一覧: 黄金ファイルとバイト完全一致（繰越-8290/スタブ7行/フィラー672行/115行目U+3000混入）")
    void expenseCsvByteIdentical() throws IOException {
        byte[] golden = loadGolden("202606_仁和商事_経費一覧.csv");
        var parsed = TaxGoldenSampleParser.parseExpense(golden);

        // サンプル実測
        assertThat(parsed.openingBalance()).isEqualTo(-8290L);
        assertThat(parsed.rows()).hasSize(15);
        assertThat(parsed.artifacts().stubRows()).isEqualTo(7);
        assertThat(parsed.artifacts().fillerRows()).isEqualTo(672);
        assertThat(parsed.artifacts().cellInjections())
                .containsEntry(115, java.util.Map.of(10, "　"));

        byte[] generated = TaxReportCsvGenerator.generateExpenseCsv(
                parsed.openingBalance(), parsed.rows(), parsed.artifacts());
        assertBytesEqual(golden, generated);
    }
}
