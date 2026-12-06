package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseTaxEvidenceRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.SalesRow;
import com.scrapmetalrecycling.util.CsvUtil;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 税理士CSV生成器のフォーマット単体テスト
 * （実物サンプル全体との一致は TaxReportCsvRegressionTest が担保。
 *   ここでは個々のバイト形式ルールを検証する）
 */
@DisplayName("税理士CSV生成器 フォーマットテスト")
class TaxReportCsvGeneratorTest {

    private static List<String> decode(byte[] bytes) {
        assertThat(bytes[0] & 0xFF).isEqualTo(0xEF);
        assertThat(bytes[1] & 0xFF).isEqualTo(0xBB);
        assertThat(bytes[2] & 0xFF).isEqualTo(0xBF);
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        assertThat(text).endsWith("\r\n");
        return List.of(text.substring(0, text.length() - 2).split("\r\n", -1));
    }

    @Nested
    @DisplayName("CsvUtil 共通形式")
    class CsvUtilFormat {

        @Test
        @DisplayName("UTF-8 BOM + CRLF改行（実発送の 9 ファイルと同じ・2026-10-10）+ 末尾CRLF + クォートなし")
        void bomCrlfNoQuote() {
            byte[] bytes = CsvUtil.toCsvBytes(List.of("a,b", "c,,"));
            assertThat(bytes[0] & 0xFF).isEqualTo(0xEF);
            assertThat(bytes[1] & 0xFF).isEqualTo(0xBB);
            assertThat(bytes[2] & 0xFF).isEqualTo(0xBF);
            assertThat(bytes[bytes.length - 2]).isEqualTo((byte) '\r');
            assertThat(bytes[bytes.length - 1]).isEqualTo((byte) '\n');
            for (int i = 0; i < bytes.length; i++) {
                assertThat(bytes[i]).as("ダブルクォート禁止").isNotEqualTo((byte) '"');
                if (bytes[i] == '\n') assertThat(bytes[i - 1]).as("LF の直前は必ず CR（裸の LF 禁止）").isEqualTo((byte) '\r');
                if (bytes[i] == '\r') assertThat(bytes[i + 1]).as("CR の直後は必ず LF（裸の CR 禁止）").isEqualTo((byte) '\n');
            }
        }

        @Test
        @DisplayName("toCsvBytesLf（法定台帳の CSV など税理士 3 本以外）は従来どおり BOM + LF")
        void lfVariantKeepsBareLf() {
            byte[] bytes = CsvUtil.toCsvBytesLf(List.of("a,b", "c,,"));
            assertThat(new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8)).isEqualTo("a,b\nc,,\n");
        }

        @Test
        @DisplayName("和暦変換: 2026年=令和8年, 2019年=令和1年")
        void wareki() {
            assertThat(TaxReportCsvGenerator.toWarekiYear(2026)).isEqualTo(8);
            assertThat(TaxReportCsvGenerator.toWarekiYear(2019)).isEqualTo(1);
        }

        @Test
        @DisplayName("sanitizeField: カンマ→読点 / CRLF・CR・LF→スペース1個 / 引用符除去 / null→空")
        void sanitizeField() {
            assertThat(CsvUtil.sanitizeField(null)).isEmpty();
            assertThat(CsvUtil.sanitizeField("急ぎ,要確認")).isEqualTo("急ぎ、要確認");
            assertThat(CsvUtil.sanitizeField("a\r\nb")).isEqualTo("a b");
            assertThat(CsvUtil.sanitizeField("a\rb\nc")).isEqualTo("a b c");
            assertThat(CsvUtil.sanitizeField("\"高値\"")).isEqualTo("高値");
            assertThat(CsvUtil.sanitizeField("安全な文字列（、・）")).isEqualTo("安全な文字列（、・）");
        }
    }

    @Nested
    @DisplayName("仕入記録")
    class Purchase {

        @Test
        @DisplayName("ヘッダーは摘+全角スペース3個+要、期首行は残高0+半角スペース")
        void headerAndOpening() {
            List<String> lines = decode(TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0));
            assertThat(lines.get(0)).isEqualTo("年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,");
            assertThat(lines.get(1)).isEqualTo(",,,,,,0 ,,,");
            assertThat(lines).hasSize(2);
        }

        @Test
        @DisplayName("データ行: 摘要=仕入先+スペース+品目「、」結合+仕入直結、金額/残高に末尾スペース、残高は負の連算")
        void dataRow() {
            List<PurchaseRow> rows = List.of(
                    new PurchaseRow(8, 6, 1, "吉田 ", List.of("鉄くず", "銅A"), 8866, ""),
                    new PurchaseRow(8, 6, 2, "杉山 ", List.of("鉄くず", "鉄くず"), 1134, "T"));
            List<String> lines = decode(TaxReportCsvGenerator.generatePurchaseCsv(rows, 0));
            assertThat(lines.get(2)).isEqualTo("8,6,1,吉田 鉄くず、銅A仕入,,8866 ,-8866 ,,,");
            // 品目の重複はそのまま保持・残高は累減
            assertThat(lines.get(3)).isEqualTo("8,6,2,杉山 鉄くず、鉄くず仕入,,1134 ,-10000 ,T,,");
        }

        @Test
        @DisplayName("月結フラグ「月结T」は簡体字の结(U+7ED3)を使う")
        void monthlyFlagUsesSimplifiedChinese() {
            List<PurchaseRow> rows = List.of(
                    new PurchaseRow(8, 6, 2, "(株)ケイテック ", List.of("鉄くず"), 66541, "月结T"));
            List<String> lines = decode(TaxReportCsvGenerator.generatePurchaseCsv(rows, 0));
            assertThat(lines.get(2)).contains(",月结T,,");
            assertThat(lines.get(2).charAt(lines.get(2).indexOf("月结T") + 1)).isEqualTo('结');
        }

        @Test
        @DisplayName("末尾空行パラメータ: 回帰=364 / 本番既定=0（カンマ9個の空行）")
        void trailingBlankRows() {
            List<String> lines = decode(TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 3));
            assertThat(lines).hasSize(5);
            assertThat(lines.get(2)).isEqualTo(",,,,,,,,,");
            assertThat(lines.get(4)).isEqualTo(",,,,,,,,,");
        }

        @Test
        @DisplayName("拡張仕入CSVは既存10列を保ったまま支払条件・登録確認状況・登録番号を末尾へ追加する")
        void extendedPurchaseColumnsPreserveLegacyPrefix() {
            PurchaseRow row = new PurchaseRow(8, 9, 1, "山田商店 ", List.of("銅A"), 12000, "月结T",
                    "MONTHLY / 締日31 / 支払日31", "VERIFIED_REGISTERED", "T1234567890123",
                    "山田 太郎", "3410003", "埼玉県三郷市1-2-3", "048-111-2222",
                    "会社員", "個人", "申告済");

            List<String> lines = decode(TaxReportCsvGenerator.generateExtendedPurchaseCsv(List.of(row)));

            // 便6 E-3（裁定 11-1）: 13 → 20 列
            assertThat(lines.get(0).split(",", -1)).hasSize(20);
            assertThat(lines.get(0)).startsWith(TaxReportCsvGenerator.PURCHASE_HEADER + ",");
            assertThat(lines.get(1)).isEqualTo(TaxReportCsvGenerator.PURCHASE_EXTENDED_OPENING_LINE);
            // 🔴 先頭 13 列は<b>一字も変わらない</b>（税理士は列位置で読む。V86/V87 と同じ作法）
            assertThat(lines.get(2)).startsWith(
                    "8,9,1,山田商店 銅A仕入,,12000 ,-12000 ,月结T,,,MONTHLY / 締日31 / 支払日31,VERIFIED_REGISTERED,T1234567890123,");
            assertThat(lines.get(2)).isEqualTo(
                    "8,9,1,山田商店 銅A仕入,,12000 ,-12000 ,月结T,,,MONTHLY / 締日31 / 支払日31,VERIFIED_REGISTERED,T1234567890123"
                    + ",山田 太郎,3410003,埼玉県三郷市1-2-3,048-111-2222,会社員,個人,申告済");
        }

        @Test
        @DisplayName("🔴 便6 E-3 の 7 欄が空でも、先頭 13 列の並びは動かない（空欄は空欄のまま）")
        void emptyCustomerColumnsDoNotShiftTheLegacyPrefix() {
            PurchaseRow row = new PurchaseRow(8, 9, 1, "山田商店 ", List.of("銅A"), 12000, "月结T",
                    "MONTHLY", "VERIFIED_REGISTERED", "T1234567890123");   // 旧 10 引数版 = 7 欄は空

            List<String> lines = decode(TaxReportCsvGenerator.generateExtendedPurchaseCsv(List.of(row)));

            assertThat(lines.get(0).split(",", -1)).hasSize(20);
            assertThat(lines.get(2)).isEqualTo(
                    "8,9,1,山田商店 銅A仕入,,12000 ,-12000 ,月结T,,,MONTHLY,VERIFIED_REGISTERED,T1234567890123"
                    + ",,,,,,,");
        }

        @Test
        @DisplayName("仕入税額根拠CSVは取引・顧客・登録確認・行別材質・覆写監査を22列で固定する")
        void purchaseTaxEvidenceColumns() {
            PurchaseTaxEvidenceRow row = new PurchaseTaxEvidenceRow(
                    38001, "2026-09-01", 1, "山田商店", "埼玉県三郷市1-2-3",
                    "MONTHLY", "締日31 / 支払日31", "VERIFIED_NOT_FOUND", "",
                    "2026-09-01T10:20", "NTA_MANUAL", "銅A", new BigDecimal("120.50"), "kg",
                    new BigDecimal("120000"), "COPPER_BASED", "MANUAL_OVERRIDE", "OTHER_METAL",
                    "分析結果で銅が重量の半分以上", "operator", "2026-09-01T10:30",
                    "要確認:銅主体・登録なし確認済");

            List<String> lines = decode(TaxReportCsvGenerator.generatePurchaseTaxEvidenceCsv(List.of(row)));

            assertThat(lines.get(0).split(",", -1)).hasSize(22);
            assertThat(lines.get(1).split(",", -1)).hasSize(22);
            assertThat(lines.get(1)).contains("38001,2026-09-01,1,山田商店,埼玉県三郷市1-2-3")
                    .contains("COPPER_BASED,MANUAL_OVERRIDE,OTHER_METAL,分析結果で銅が重量の半分以上")
                    .endsWith("要確認:銅主体・登録なし確認済");
        }
    }

    @Nested
    @DisplayName("売上記録")
    class Sales {

        private final SalesRow fullRow = new SalesRow(2026, 6, 1, "鉄くず",
                15470L, 22220, 6750, 70, 6680,
                49L, new BigDecimal("53.9"), 360052, "\\", "富山繫", "");

        @Test
        @DisplayName("ヘッダーは半角括弧・13フィールド。第12・13列は Excel 最新（7・8月実物）の「会社名,車両番号」。旧表頭（6月）は引数で選べる")
        void header() {
            List<String> lines = decode(TaxReportCsvGenerator.generateSalesCsv(List.of()));
            assertThat(lines.get(0))
                    .isEqualTo("日付,品名,空車重量,総重量,重量,ダスト引き,正味重量,単価(税抜き),単価(税込み),金額計,列1,会社名,車両番号");
            assertThat(decode(TaxReportCsvGenerator.generateSalesCsv(List.of(), TaxReportCsvGenerator.SALES_HEADER_LEGACY)).get(0))
                    .isEqualTo("日付,品名,空車重量,総重量,重量,ダスト引き,正味重量,単価(税抜き),単価(税込み),金額計,列1,,");
        }

        @Test
        @DisplayName("数値形式: kg単位・ダスト/正味は{n}.0+スペース・税込単価は常に2桁・金額計は{n}.0 円")
        void numberFormats() {
            List<String> lines = decode(TaxReportCsvGenerator.generateSalesCsv(List.of(fullRow)));
            assertThat(lines.get(1)).isEqualTo(
                    "2026年6月1日,鉄くず,15470 kg,22220 kg,6750 kg,70.0 ,6680.0 ,49.0円,53.90円,360052.0 円,\\,富山繫,");
        }

        @Test
        @DisplayName("kg以外は同じ13列のまま記録時単位を表示し、kg黄金形式は変えない")
        void recordedNonKgUnit() {
            SalesRow row = new SalesRow(2026, 6, 1, "タイヤ", null, 2, 2, 0, 2,
                    500L, new BigDecimal("550"), 1100, "", "東京金属", "", "本");
            List<String> lines = decode(TaxReportCsvGenerator.generateSalesCsv(List.of(row)));

            assertThat(lines.get(1)).isEqualTo(
                    "2026年6月1日,タイヤ,,2 本,2 本,0.0 本 ,2.0 本 ,500.0円,550.00円,1100.0 円,,東京金属,");
            assertThat(lines.get(1).split(",", -1)).hasSize(13);
        }

        @Test
        @DisplayName("空車重量と税抜単価は空フィールド可・列1/備考は行データ")
        void nullableFields() {
            SalesRow row = new SalesRow(2026, 6, 4, "トラックホイール",
                    null, 33, 33, 0, 33,
                    null, new BigDecimal("556"), 18348, "￥",
                    "(株)ワールドエクスポートインポート", "8F");
            List<String> lines = decode(TaxReportCsvGenerator.generateSalesCsv(List.of(row)));
            assertThat(lines.get(1)).isEqualTo(
                    "2026年6月4日,トラックホイール,,33 kg,33 kg,0.0 ,33.0 ,,556.00円,18348.0 円,￥,(株)ワールドエクスポートインポート,8F");
        }

        @Test
        @DisplayName("日付は西暦YYYY年M月D日ゼロ埋めなし（2027年の誤入力もデータとして出力）")
        void gregorianUnpaddedDate() {
            SalesRow row = new SalesRow(2027, 6, 2, "鉄くず", 16600L, 25410, 8810, 90, 8720,
                    49L, new BigDecimal("53.90"), 470008, "\\", "富山繫", "");
            List<String> lines = decode(TaxReportCsvGenerator.generateSalesCsv(List.of(row)));
            assertThat(lines.get(1)).startsWith("2027年6月2日,");
        }
    }

    @Nested
    @DisplayName("経費一覧")
    class Expense {

        @Test
        @DisplayName("ヘッダー16フィールド・繰越ラベルは繰+全角SP+越+全角SP（末尾込み）・残高はマイナス許容")
        void headerAndCarryover() {
            List<String> lines = decode(TaxReportCsvGenerator.generateExpenseCsv(
                    -8290, List.of(), ExpenseArtifacts.production()));
            assertThat(lines.get(0)).isEqualTo("年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,,,,,,,");
            assertThat(lines.get(1)).isEqualTo(",,,繰　越　,,,-8290,,,,,,,,,");
            assertThat(lines).hasSize(2);
        }

        @Test
        @DisplayName("入金行は摘要空+借方、経費行は摘要+貸方、差引残高は全行で連算")
        void transactionRows() {
            List<ExpenseRow> rows = List.of(
                    new ExpenseRow(8, 6, 1, "", 300000L, null),
                    new ExpenseRow(8, 6, 2, "工場用品", null, 10407L));
            List<String> lines = decode(TaxReportCsvGenerator.generateExpenseCsv(
                    -8290, rows, ExpenseArtifacts.production()));
            assertThat(lines.get(2)).isEqualTo("8,6,1,,300000,,291710,,,,,,,,,");
            assertThat(lines.get(3)).isEqualTo("8,6,2,工場用品,,10407,281303,,,,,,,,,");
        }

        @Test
        @DisplayName("アーティファクト: スタブ行「8,,,…」/フィラー行/セル混入（1始まり行番号・フィールド番号）")
        void artifacts() {
            ExpenseArtifacts artifacts = new ExpenseArtifacts(2, 3,
                    Map.of(6, Map.of(10, "　")));  // 6行目の第10フィールドに全角スペース
            List<String> lines = decode(TaxReportCsvGenerator.generateExpenseCsv(
                    0, List.of(), artifacts));
            // 1:ヘッダー 2:繰越 3-4:スタブ 5-7:フィラー
            assertThat(lines).hasSize(7);
            assertThat(lines.get(2)).isEqualTo("8,,,,,,,,,,,,,,,");
            assertThat(lines.get(3)).isEqualTo("8,,,,,,,,,,,,,,,");
            assertThat(lines.get(4)).isEqualTo(",,,,,,,,,,,,,,,");
            assertThat(lines.get(5)).isEqualTo(",,,,,,,,,　,,,,,,");
            assertThat(lines.get(6)).isEqualTo(",,,,,,,,,,,,,,,");
        }

        @Test
        @DisplayName("本番既定アーティファクトはスタブ0・フィラー0・混入なし")
        void productionDefaults() {
            ExpenseArtifacts p = ExpenseArtifacts.production();
            assertThat(p.stubRows()).isZero();
            assertThat(p.fillerRows()).isZero();
            assertThat(p.cellInjections()).isEmpty();
        }
    }

    @Nested
    @DisplayName("振込手数料一覧（裁定 275）")
    class TransferFee {

        @Test
        @DisplayName("見出し 6 列・1 行 ＝ 伝票 1 枚・勘定科目は支払手数料・消費税の区分は書かない")
        void headerAndRow() {
            List<String> lines = decode(TaxReportCsvGenerator.generateTransferFeeCsv(List.of(
                    new TaxReportCsvGenerator.TransferFeeRow("2026-11-05", "大和金属", 100201, new BigDecimal("660")))));
            assertThat(lines).containsExactly(
                    "入金日,買主,伝票番号,金額,勘定科目,摘要",
                    "2026-11-05,大和金属,100201,660,支払手数料,"
                            + "売上代金の入金で相手が差し引いた振込手数料（現金の出入りなし・売掛金をこの額で締めた）");
            assertThat(String.join("\n", lines)).doesNotContain("課税").doesNotContain("税区分");
        }
    }

    @Nested
    @DisplayName("経過措置適用一覧（扣税・裁定 11-3）")
    class TransitionalRelief {

        private static TaxReportCsvGenerator.TransitionalReliefRow row() {
            return new TaxReportCsvGenerator.TransitionalReliefRow(
                    90026, "2026-09-17", "佐藤", "4321",
                    new BigDecimal("144880"), new BigDecimal("147515"),
                    80, new BigDecimal("2634"), new BigDecimal("2635"));
        }

        @Test
        @DisplayName("見出しは 9 列（伝票番号から調整金額まで）")
        void header() {
            List<String> lines = decode(
                    TaxReportCsvGenerator.generateTransitionalReliefCsv(List.of()));
            assertThat(lines).hasSize(1);
            assertThat(lines.get(0)).isEqualTo(
                    "伝票番号,取引日,仕入先,車号,税込金額(調整後),税込金額(調整前),"
                            + "経過措置割合,控除不可額,調整金額");
        }

        @Test
        @DisplayName("1 行が税理士の突き合わせに要る数を全部持つ")
        void oneRow() {
            List<String> lines = decode(
                    TaxReportCsvGenerator.generateTransitionalReliefCsv(List.of(row())));
            assertThat(lines).hasSize(2);
            assertThat(lines.get(1))
                    .isEqualTo("90026,2026-09-17,佐藤,4321,144880,147515,80%,2634,2635");
        }

        @Test
        @DisplayName("🔴 控除不可額と調整金額は別の数（5 円へ落としたぶんずれる）")
        void nonDeductibleAndAdjustedAreDifferentNumbers() {
            // 同じ数だと思って片方だけ載せると、税理士が突き合わせられなくなる
            String line = decode(TaxReportCsvGenerator.generateTransitionalReliefCsv(
                    List.of(row()))).get(1);
            String[] cells = line.split(",");
            assertThat(cells[7]).as("控除不可額").isEqualTo("2634");
            assertThat(cells[8]).as("調整金額").isEqualTo("2635");
        }

        @Test
        @DisplayName("割合が分からない古い伝票でも、額は落とさない")
        void missingRateStillPrintsAmounts() {
            var noRate = new TaxReportCsvGenerator.TransitionalReliefRow(
                    90027, "2026-09-17", "鈴木", "88",
                    new BigDecimal("1000"), new BigDecimal("1050"), null, null,
                    new BigDecimal("50"));
            String line = decode(TaxReportCsvGenerator.generateTransitionalReliefCsv(
                    List.of(noRate))).get(1);
            assertThat(line).isEqualTo("90027,2026-09-17,鈴木,88,1000,1050,,,50");
        }
    }
}
