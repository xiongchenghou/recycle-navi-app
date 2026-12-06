package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.SalesRow;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 実物CSVサンプル（黄金ファイル）を生成器の入力行モデルへ読み戻すテスト専用パーサー。
 *
 * 全てのデータ癖（末尾スペース付き "T " フラグ、仕入先名のスペース欠落、
 * 2027年日付の売上行、行ごとの列1マーク、ダスト実測値、備考の実データ等）を
 * 「データ」として保持し、生成器に通した結果が黄金ファイルとバイト完全一致する
 * ことを回帰テストで確認する。
 *
 * 【正規化ルール（回帰テストの同語反復防止）】数値は必ずフォーマット情報を
 * 落とした正規形へパースする — 「{n}.0 」「{n} kg」「{n}.0円」系は素の long、
 * 小数を持ち得る「単価(税込み)」は stripTrailingZeros() した BigDecimal。
 * これにより生成器側が桁数・接尾辞を再導出しない限り回帰は一致せず、
 * 生成器のフォーマット規則（setScale(2, HALF_UP) 等）の削除を回帰が検出できる。
 */
final class TaxGoldenSampleParser {

    private TaxGoldenSampleParser() {
    }

    static List<String> toLines(byte[] bytes) {
        if (bytes.length < 3 || (bytes[0] & 0xFF) != 0xEF
                || (bytes[1] & 0xFF) != 0xBB || (bytes[2] & 0xFF) != 0xBF) {
            throw new IllegalArgumentException("UTF-8 BOM がありません");
        }
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        if (!text.endsWith("\n")) {
            throw new IllegalArgumentException("末尾LFがありません");
        }
        // 末尾LFの後の空要素を除去（-1 で空フィールドは保持）
        String[] arr = text.split("\n", -1);
        return new ArrayList<>(Arrays.asList(arr).subList(0, arr.length - 1));
    }

    // ---------------- 仕入記録 ----------------

    record ParsedPurchase(List<PurchaseRow> rows, int trailingBlankRows) {
    }

    static ParsedPurchase parsePurchase(byte[] bytes) {
        List<String> lines = toLines(bytes);
        List<PurchaseRow> rows = new ArrayList<>();
        int blanks = 0;
        for (int i = 2; i < lines.size(); i++) {  // ヘッダー・期首行をスキップ
            String line = lines.get(i);
            if (line.equals(TaxReportCsvGenerator.PURCHASE_BLANK_LINE)) {
                blanks++;
                continue;
            }
            String[] f = line.split(",", -1);
            String summary = f[3];
            if (!summary.endsWith("仕入")) {
                throw new IllegalStateException("摘要が仕入で終わっていません: " + line);
            }
            String body = summary.substring(0, summary.length() - "仕入".length());
            String[] segments = body.split("、", -1);
            // 先頭セグメント =「仕入先部分 + 品目1」。最後の半角スペースで分割する。
            // スペース欠落行（例: 成澤鉄くず…）は supplierPart="" として癖ごと保持。
            String first = segments[0];
            int sp = first.lastIndexOf(' ');
            String supplierPart = sp >= 0 ? first.substring(0, sp + 1) : "";
            List<String> items = new ArrayList<>();
            items.add(sp >= 0 ? first.substring(sp + 1) : first);
            items.addAll(Arrays.asList(segments).subList(1, segments.length));

            String credit = f[5];
            if (!credit.endsWith(" ")) {
                throw new IllegalStateException("貸方金額に末尾スペースがありません: " + line);
            }
            long amount = Long.parseLong(credit.substring(0, credit.length() - 1));
            rows.add(new PurchaseRow(Integer.parseInt(f[0]), Integer.parseInt(f[1]),
                    Integer.parseInt(f[2]), supplierPart, items, amount, f[7]));
        }
        return new ParsedPurchase(rows, blanks);
    }

    // ---------------- 売上記録 ----------------

    private static final Pattern SALES_DATE = Pattern.compile("(\\d+)年(\\d+)月(\\d+)日");

    static List<SalesRow> parseSales(byte[] bytes) {
        List<String> lines = toLines(bytes);
        List<SalesRow> rows = new ArrayList<>();
        for (int i = 1; i < lines.size(); i++) {
            String[] f = lines.get(i).split(",", -1);
            Matcher m = SALES_DATE.matcher(f[0]);
            if (!m.matches()) {
                throw new IllegalStateException("日付形式不正: " + f[0]);
            }
            rows.add(new SalesRow(
                    Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)),
                    f[1],
                    f[2].isEmpty() ? null : stripKg(f[2]),
                    stripKg(f[3]),
                    stripKg(f[4]),
                    stripPointZeroSpace(f[5]),
                    stripPointZeroSpace(f[6]),
                    f[7].isEmpty() ? null : stripSuffixLong(f[7], ".0円"),
                    // 正規化: 末尾ゼロを剥がし、生成器に小数2桁への再フォーマット
                    // （setScale(2, HALF_UP)）を強制する（"53.90円" → 5.39E+1）
                    new BigDecimal(stripSuffix(f[8], "円")).stripTrailingZeros(),
                    stripSuffixLong(f[9], ".0 円"),
                    f[10], f[11], f[12]));
        }
        return rows;
    }

    private static long stripKg(String s) {
        return stripSuffixLong(s, " kg");
    }

    /** 「{n}.0 」形式 → n */
    private static long stripPointZeroSpace(String s) {
        return stripSuffixLong(s, ".0 ");
    }

    private static long stripSuffixLong(String s, String suffix) {
        return Long.parseLong(stripSuffix(s, suffix));
    }

    private static String stripSuffix(String s, String suffix) {
        if (!s.endsWith(suffix)) {
            throw new IllegalStateException("想定サフィックス『" + suffix + "』がありません: [" + s + "]");
        }
        return s.substring(0, s.length() - suffix.length());
    }

    // ---------------- 経費一覧 ----------------

    record ParsedExpense(long openingBalance, List<ExpenseRow> rows, ExpenseArtifacts artifacts) {
    }

    static ParsedExpense parseExpense(byte[] bytes) {
        List<String> lines = toLines(bytes);
        String[] carry = lines.get(1).split(",", -1);
        if (!TaxReportCsvGenerator.EXPENSE_CARRYOVER_LABEL.equals(carry[3])) {
            throw new IllegalStateException("繰越ラベル不一致: [" + carry[3] + "]");
        }
        long opening = Long.parseLong(carry[6]);

        List<ExpenseRow> rows = new ArrayList<>();
        int stubs = 0;
        int fillers = 0;
        Map<Integer, Map<Integer, String>> injections = new HashMap<>();
        String stubLine = "8" + ",".repeat(15);
        String fillerLine = ",".repeat(15);
        for (int i = 2; i < lines.size(); i++) {
            String line = lines.get(i);
            if (line.equals(stubLine)) {
                stubs++;
                continue;
            }
            if (line.equals(fillerLine)) {
                fillers++;
                continue;
            }
            String[] f = line.split(",", -1);
            if (f[0].isEmpty()) {
                // フィラー行へのセル単位ゴミ混入（例: 115行目 第10フィールド U+3000）
                fillers++;
                Map<Integer, String> cells = new HashMap<>();
                for (int j = 0; j < f.length; j++) {
                    if (!f[j].isEmpty()) {
                        cells.put(j + 1, f[j]);
                    }
                }
                injections.put(i + 1, cells);  // 1始まり行番号
                continue;
            }
            rows.add(new ExpenseRow(
                    Integer.parseInt(f[0]), Integer.parseInt(f[1]), Integer.parseInt(f[2]),
                    f[3],
                    f[4].isEmpty() ? null : Long.parseLong(f[4]),
                    f[5].isEmpty() ? null : Long.parseLong(f[5])));
        }
        return new ParsedExpense(opening, rows, new ExpenseArtifacts(stubs, fillers, injections));
    }
}
