package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CsvUtil;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * 税理士提出用 月次CSV（仕入記録・売上記録・経費一覧）のバイト忠実生成器。
 *
 * 実際に税理士へ送付されている 2026年6月分の実物CSVをバイト単位で解析した
 * フォーマット仕様を忠実に再現する（回帰テスト: TaxReportCsvRegressionTest が
 * 実物サンプルとのバイト完全一致を担保）。
 *
 * 共通形式: UTF-8 BOM / LF改行 / クォートなし（CsvUtil 参照）。
 *
 * Excel 由来の「使用範囲アーティファクト」（末尾の空行、経費一覧のスタブ行、
 * セル単位のゴミ混入）は生成パラメータとして注入可能にしてある:
 *   - 回帰テストではサンプルの実測値を渡してバイト一致を確認する
 *   - 本番生成では artifact なし（空行0行・スタブ0行・混入なし）を既定とする
 */
public final class TaxReportCsvGenerator {

    private TaxReportCsvGenerator() {
    }

    /** 和暦（令和）年へ変換: 2019年=令和1年 */
    public static int toWarekiYear(int gregorianYear) {
        return gregorianYear - 2018;
    }

    // ================================================================
    // 仕入記録
    // ================================================================

    /**
     * 仕入記録の1行（=仕入伝票1枚）。
     *
     * @param warekiYear   和暦年（例: 8 = 令和8年 = 2026年）。ゼロ埋めなし
     * @param month        月（ゼロ埋めなし）
     * @param day          日（ゼロ埋めなし）
     * @param supplierPart 摘要の仕入先部分。通常は「仕入先名 + 半角スペース1個」。
     *                     実物には仕入先名とスペースの欠落（例: 「成澤鉄くず…」）等の
     *                     揺らぎがあるため、区切りスペースごとデータとして保持する
     * @param itemNames    品目名リスト。伝票明細の行順のまま、重複も除去しない
     *                     （摘要 = supplierPart + 品目を「、」結合 + 「仕入」直結）
     * @param amount       貸方金額 = 伝票の税込合計（整数円）
     * @param flag         第8フィールドのフラグ。空 / "T"（適格請求書登録業者）/
     *                     "月结T"（月結、簡体字「结」U+7ED3）。実物には "T "（末尾
     *                     スペース付き）の揺らぎもあるため生の文字列で保持する
     */
    public record PurchaseRow(int warekiYear, int month, int day,
                              String supplierPart, List<String> itemNames,
                              long amount, String flag,
                              String paymentTerms, String invoiceRegistrationStatus,
                              String invoiceRegistrationNumber,
                              /* ── 便6 E-3（裁定 11-1）: 客の 7 欄。値の決め方は
                                    {@code util.TaxReportCustomerColumns} 1 か所が持つ ── */
                              String customerName, String customerPostalCode, String customerAddress,
                              String customerPhone, String customerOccupation,
                              String customerKind, String infoProvision) {
        /** 既存の黄金サンプルと保存済み旧版を読むための互換コンストラクタ。 */
        public PurchaseRow(int warekiYear, int month, int day,
                           String supplierPart, List<String> itemNames,
                           long amount, String flag) {
            this(warekiYear, month, day, supplierPart, itemNames, amount, flag, "", "", "");
        }

        /**
         * 便6 E-3 より前の 10 引数版。<b>黄金サンプルと保存済みの旧レポートを読むためだけ</b>。
         *
         * <p>⚠️ 新しい呼び出しでこれを使わないこと —— 7 欄が黙って空になる。
         * 呼び出し側は全欄を明示する（{@code TaxReportService.buildPurchaseRows}）。</p>
         */
        public PurchaseRow(int warekiYear, int month, int day,
                           String supplierPart, List<String> itemNames,
                           long amount, String flag,
                           String paymentTerms, String invoiceRegistrationStatus,
                           String invoiceRegistrationNumber) {
            this(warekiYear, month, day, supplierPart, itemNames, amount, flag,
                    paymentTerms, invoiceRegistrationStatus, invoiceRegistrationNumber,
                    "", "", "", "", "", "", "");
        }
    }

    /** 仕入記録ヘッダー: 摘要は「摘」+ 全角スペース(U+3000)×3 +「要」 */
    static final String PURCHASE_HEADER = "年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,";
    /** 2行目の期首行: 残高「0」+ 半角スペース1個 */
    static final String PURCHASE_OPENING_LINE = ",,,,,,0 ,,,";
    /** 末尾の空行（Excel使用範囲アーティファクト）: 10フィールド=カンマ9個 */
    static final String PURCHASE_BLANK_LINE = ",,,,,,,,,";
    /** 新規生成版。先頭10列を一字も動かさず、確認事実を末尾へ分離する。 */
    static final String PURCHASE_EXTENDED_HEADER =
            PURCHASE_HEADER + ",支払条件,登録確認状況,登録番号"
            // 便6 E-3（裁定 11-1）。🔴 <b>末尾へ足すだけ</b> —— 1〜13 列は一字も動かさない
            + ",氏名又は名称,郵便番号,住所又は所在地,電話番号,職業,顧客区分,情報提供状況";
    /**
     * 期首行。⚠️ <b>列数はヘッダーと同数</b>（20）—— 1 つでも足りないと凍結ファイルの復核が
     * 「2 行目が 19 列」で落ちる。便6 E-3 の 7 欄ぶんはカンマ 7 個。
     */
    static final String PURCHASE_EXTENDED_OPENING_LINE = PURCHASE_OPENING_LINE + ",,," + ",,,,,,,";

    /**
     * 仕入記録CSVを生成する。
     *
     * 行構成: ヘッダー / 期首行(残高0) / データ行（日付昇順・同日内はソース順）/
     *         末尾空行 × trailingBlankRows。合計行は存在しない。
     * 差引残高 = 0 から貸方金額を累減した負の残高（ASCIIマイナス）。
     * 貸方金額・差引残高は末尾に半角スペース1個が付く。
     *
     * @param trailingBlankRows 末尾空行数（回帰フィクスチャ=364 / 本番既定=0）
     */
    public static byte[] generatePurchaseCsv(List<PurchaseRow> rows, int trailingBlankRows) {
        List<String> lines = new ArrayList<>(rows.size() + trailingBlankRows + 2);
        lines.add(PURCHASE_HEADER);
        lines.add(PURCHASE_OPENING_LINE);
        long balance = 0L;
        for (PurchaseRow row : rows) {
            balance -= row.amount();
            String summary = row.supplierPart() + String.join("、", row.itemNames()) + "仕入";
            lines.add(CsvUtil.joinFields(
                    String.valueOf(row.warekiYear()),
                    String.valueOf(row.month()),
                    String.valueOf(row.day()),
                    summary,
                    "",                            // 借方金額: 常に空
                    row.amount() + " ",            // 貸方金額 + 半角スペース
                    balance + " ",                 // 差引残高 + 半角スペース
                    row.flag(),
                    "", ""));
        }
        for (int i = 0; i < trailingBlankRows; i++) {
            lines.add(PURCHASE_BLANK_LINE);
        }
        return CsvUtil.toCsvBytes(lines);
    }

    /**
     * 新規レポート用の拡張仕入CSV。旧10列は同じ位置・同じ値で保持し、
     * 支払条件、登録確認状況、登録番号を11〜13列へ追加する。
     */
    public static byte[] generateExtendedPurchaseCsv(List<PurchaseRow> rows) {
        List<String> lines = new ArrayList<>(rows.size() + 2);
        lines.add(PURCHASE_EXTENDED_HEADER);
        lines.add(PURCHASE_EXTENDED_OPENING_LINE);
        long balance = 0L;
        for (PurchaseRow row : rows) {
            balance -= row.amount();
            String summary = row.supplierPart() + String.join("、", row.itemNames()) + "仕入";
            lines.add(CsvUtil.joinFields(
                    String.valueOf(row.warekiYear()), String.valueOf(row.month()), String.valueOf(row.day()),
                    summary, "", row.amount() + " ", balance + " ", row.flag(), "", "",
                    CsvUtil.sanitizeField(row.paymentTerms()),
                    CsvUtil.sanitizeField(row.invoiceRegistrationStatus()),
                    CsvUtil.sanitizeField(row.invoiceRegistrationNumber()),
                    // 便6 E-3。⚠️ 並びはヘッダーと 1 対 1（税理士が列位置で読む）
                    CsvUtil.sanitizeField(row.customerName()),
                    CsvUtil.sanitizeField(row.customerPostalCode()),
                    CsvUtil.sanitizeField(row.customerAddress()),
                    CsvUtil.sanitizeField(row.customerPhone()),
                    CsvUtil.sanitizeField(row.customerOccupation()),
                    CsvUtil.sanitizeField(row.customerKind()),
                    CsvUtil.sanitizeField(row.infoProvision())));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    /** 仕入税額の判断根拠を、伝票合計ではなく明細単位で凍結する補助CSV。 */
    public record PurchaseTaxEvidenceRow(
            Integer slipNo, String transactionDate, Integer lineNo,
            String customerName, String customerAddress, String paymentMethod, String paymentTerms,
            String invoiceRegistrationStatus, String invoiceRegistrationNumber,
            String invoiceVerifiedAt, String invoiceVerificationSource,
            String productName, BigDecimal netWeight, String unit, BigDecimal amount,
            String materialClassification, String materialClassificationSource,
            String originalMaterialClassification, String overrideReason,
            String overriddenBy, String overriddenAt, String specialTreatmentBasis) {
    }

    public static byte[] generatePurchaseTaxEvidenceCsv(List<PurchaseTaxEvidenceRow> rows) {
        List<String> lines = new ArrayList<>(rows.size() + 1);
        lines.add("伝票番号,取引日,行番号,仕入先,住所,支払方法,支払条件,登録確認状況,登録番号,登録確認日時,登録確認元,"
                + "品名,正味数量,単位,金額,税務材質分類,分類元,変更前分類,変更理由,変更者,変更日時,特定金属くず判断根拠");
        for (PurchaseTaxEvidenceRow row : rows) {
            lines.add(CsvUtil.joinFields(
                    value(row.slipNo()), value(row.transactionDate()), value(row.lineNo()),
                    value(row.customerName()), value(row.customerAddress()), value(row.paymentMethod()),
                    value(row.paymentTerms()), value(row.invoiceRegistrationStatus()),
                    value(row.invoiceRegistrationNumber()), value(row.invoiceVerifiedAt()),
                    value(row.invoiceVerificationSource()), value(row.productName()),
                    decimal(row.netWeight()), value(row.unit()), decimal(row.amount()),
                    value(row.materialClassification()), value(row.materialClassificationSource()),
                    value(row.originalMaterialClassification()), value(row.overrideReason()),
                    value(row.overriddenBy()), value(row.overriddenAt()), value(row.specialTreatmentBasis())));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    // ================================================================
    // 経過措置適用一覧（裁定 11-3）
    // ================================================================

    /**
     * 情報未提供を理由に経過措置で差し引いた伝票 1 枚 ＝ 1 行。
     *
     * <p>🔴 <b>「控除不可額」と「調整金額」は別の数</b>。前者は税法上の
     * 「控除できない仕入税額」で、後者は<b>実際に客への支払から引いた額</b>。
     * 引いた後の合計を 5 円の倍数へ落としているぶん数円ずれる —— 税理士が
     * 突き合わせるのはこの 2 つなので、<b>両方載せる</b>。</p>
     */
    public record TransitionalReliefRow(
            Integer slipNo, String transactionDate, String customerName, String plateNo,
            BigDecimal totalAmountAfter, BigDecimal totalAmountBefore,
            Integer ratePercent, BigDecimal nonDeductibleTax, BigDecimal adjustedAmount) {}

    /**
     * 経過措置適用一覧（裁定 11-3）。ZIP に同梱して税理士へ送る。
     *
     * <p>🔴 <b>割合は伝票ごとに違い得る</b>（取引日で決まる・裁定 65-3）。
     * 見出しに「80%」のような固定値を書かないこと —— 月をまたいだ訂正伝票が混ざると嘘になる。</p>
     */
    public static byte[] generateTransitionalReliefCsv(List<TransitionalReliefRow> rows) {
        List<String> lines = new ArrayList<>(rows.size() + 1);
        lines.add("伝票番号,取引日,仕入先,車号,税込金額(調整後),税込金額(調整前),"
                + "経過措置割合,控除不可額,調整金額");
        for (TransitionalReliefRow row : rows) {
            lines.add(CsvUtil.joinFields(
                    value(row.slipNo()), value(row.transactionDate()),
                    value(row.customerName()), value(row.plateNo()),
                    decimal(row.totalAmountAfter()), decimal(row.totalAmountBefore()),
                    row.ratePercent() == null ? "" : row.ratePercent() + "%",
                    decimal(row.nonDeductibleTax()), decimal(row.adjustedAmount())));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    // ================================================================
    // 振込手数料一覧（裁定 275）
    // ================================================================

    /** 表頭。列を足すときは税理士へ断ってから（ZIP の中の 1 本として送る） */
    static final String TRANSFER_FEE_HEADER = "入金日,買主,伝票番号,金額,勘定科目,摘要";

    /** 振込手数料一覧の摘要（全行同じ）。現金が動いていないことと、何の差額かを 1 文で言う */
    static final String TRANSFER_FEE_NOTE = "売上代金の入金で相手が差し引いた振込手数料（現金の出入りなし・売掛金をこの額で締めた）";

    /** 振込手数料一覧の 1 行 ＝ 伝票 1 枚（入金日は YYYY-MM-DD） */
    public record TransferFeeRow(String paymentDate, String buyerName, Integer slipNo, BigDecimal amount) {}

    /**
     * 振込手数料一覧（裁定 275）。売りの入金が残より少なく、人が「振込手数料として締める」を選んだ差額＝現金外の経費
     * 「支払手数料」。ZIP に同梱して税理士へ送る。<b>経費一覧（小口現金の帳簿の写し）には入れない</b> ——
     * あちらの差引残高は金庫の現金なので、現金の動いていない手数料を入れると残高が狂う。
     *
     * <p>消費税の区分（課税仕入の支払手数料か、売上値引か）は書かない —— 税理士の判断に任せる（裁定 275）。</p>
     */
    public static byte[] generateTransferFeeCsv(List<TransferFeeRow> rows) {
        List<String> lines = new ArrayList<>(rows.size() + 1);
        lines.add(TRANSFER_FEE_HEADER);
        for (TransferFeeRow row : rows) {
            lines.add(CsvUtil.joinFields(
                    value(row.paymentDate()), value(row.buyerName()), value(row.slipNo()),
                    decimal(row.amount()), value("支払手数料"), value(TRANSFER_FEE_NOTE)));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    private static String value(Object value) {
        return CsvUtil.sanitizeField(value == null ? "" : String.valueOf(value));
    }

    private static String decimal(BigDecimal value) {
        return value == null ? "" : value.stripTrailingZeros().toPlainString();
    }

    // ================================================================
    // 売上記録
    // ================================================================

    /**
     * 売上記録の1行（=出荷明細1行。複数品目の出荷は連続行になる）。
     *
     * @param year              西暦年（和暦ではない）。実物には 2027年 の誤入力行も
     *                          そのまま存在するため、日付はデータとして保持する
     * @param month             月（ゼロ埋めなし）
     * @param day               日（ゼロ埋めなし）
     * @param itemName          品名
     * @param emptyWeightKg     空車重量 kg（null = 空フィールド）
     * @param grossWeightKg     総重量 kg
     * @param weightKg          重量 kg（= 総重量 - 空車重量）
     * @param dustKg            ダスト引き kg の絶対値（率ではなく実測データ）
     * @param netWeightKg       正味重量 kg（= 重量 - ダスト引き）
     * @param unitPriceExcl     単価(税抜き) 整数円（null = 空フィールド）
     * @param unitPriceIncl     単価(税込み)。常に小数2桁で出力（空は存在しない）
     * @param totalAmount       金額計 整数円（= 正味重量 × 税込単価、整数になる）
     * @param col1Mark          列1: "￥"(U+FFE5) / "\"(0x5C) / 空。行単位のデータとして
     *                          保持する（本番生成の既定は空）
     * @param customerName      得意先名（第12フィールド）
     * @param note              第13フィールド。新表頭では<b>車両番号</b>（6 月の旧表頭では備考欄で "8F" 等の実データあり）
     */
    public record SalesRow(int year, int month, int day, String itemName,
                           Long emptyWeightKg, long grossWeightKg, long weightKg,
                           long dustKg, long netWeightKg,
                           Long unitPriceExcl, BigDecimal unitPriceIncl,
                           long totalAmount, String col1Mark,
                           String customerName, String note, String unit) {

        /** Existing callers and the byte-level golden sample are kg contracts. */
        public SalesRow(int year, int month, int day, String itemName,
                        Long emptyWeightKg, long grossWeightKg, long weightKg,
                        long dustKg, long netWeightKg,
                        Long unitPriceExcl, BigDecimal unitPriceIncl,
                        long totalAmount, String col1Mark,
                        String customerName, String note) {
            this(year, month, day, itemName, emptyWeightKg, grossWeightKg, weightKg,
                    dustKg, netWeightKg, unitPriceExcl, unitPriceIncl, totalAmount,
                    col1Mark, customerName, note, "kg");
        }
    }

    /** 売上記録ヘッダー: 括弧は半角。末尾はフィールド12,13が空のためカンマ2個 */
    static final String SALES_HEADER_LEGACY =
            "日付,品名,空車重量,総重量,重量,ダスト引き,正味重量,単価(税抜き),単価(税込み),金額計,列1,,";
    /**
     * 2026-07・08 月分の Excel 実物の表頭（第 12・13 列に名前が付いた）。第 12 列は客名、第 13 列は<b>車両番号</b>
     * （8 月は 66 行中 43 行に値あり）。生成器の既定はこちら（最新の Excel に揃える・2026-10-10 サンプル核対）。
     * 6 月分の旧表頭 {@link #SALES_HEADER_LEGACY} は回帰サンプルと保存済みの旧版を読むためだけに残す。
     */
    static final String SALES_HEADER =
            "日付,品名,空車重量,総重量,重量,ダスト引き,正味重量,単価(税抜き),単価(税込み),金額計,列1,会社名,車両番号";

    /**
     * 売上記録CSVを生成する。
     *
     * 日付は西暦「YYYY年M月D日」ゼロ埋めなし。重量は「{int} kg」（半角スペース+小文字kg）。
     * ダスト引き・正味重量は「{n}.0 」（小数1桁固定 + 末尾半角スペース1個）。
     * 単価(税抜き)は「{n}.0円」スペースなし・空許容。単価(税込み)は「{n}.{2桁}円」空なし。
     * 金額計は「{n}.0 円」（小数1桁 + スペース + 円）。合計行は存在しない。
     */
    public static byte[] generateSalesCsv(List<SalesRow> rows) {
        return generateSalesCsv(rows, SALES_HEADER);
    }

    public static byte[] generateSalesCsv(List<SalesRow> rows, String header) {
        List<String> lines = new ArrayList<>(rows.size() + 1);
        lines.add(header);
        for (SalesRow r : rows) {
            String unit = normalizeSalesUnit(r.unit());
            boolean legacyKg = "kg".equals(unit);
            lines.add(CsvUtil.joinFields(
                    r.year() + "年" + r.month() + "月" + r.day() + "日",
                    r.itemName(),
                    r.emptyWeightKg() == null ? "" : r.emptyWeightKg() + " " + unit,
                    r.grossWeightKg() + " " + unit,
                    r.weightKg() + " " + unit,
                    r.dustKg() + ".0" + (legacyKg ? " " : " " + unit + " "),
                    r.netWeightKg() + ".0" + (legacyKg ? " " : " " + unit + " "),
                    r.unitPriceExcl() == null ? "" : r.unitPriceExcl() + ".0円",
                    r.unitPriceIncl().setScale(2, RoundingMode.HALF_UP).toPlainString() + "円",
                    r.totalAmount() + ".0 円",
                    r.col1Mark(),
                    r.customerName(),
                    r.note()));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    private static String normalizeSalesUnit(String unit) {
        return unit == null || unit.isBlank() ? "kg" : unit.strip(); // 単位は kg か 本 のみ（呼び出し側が既に決めている。ここは最後の保険）
    }

    // ================================================================
    // 経費一覧
    // ================================================================

    /**
     * 経費一覧の取引行。
     *
     * @param warekiYear 和暦年（8=令和8年）。ゼロ埋めなし
     * @param month      月
     * @param day        日
     * @param summary    摘要。入金行は空、経費行はカテゴリ名
     * @param debit      借方金額（入金）。null = 空フィールド
     * @param credit     貸方金額（経費）。null = 空フィールド
     */
    public record ExpenseRow(int warekiYear, int month, int day,
                             String summary, Long debit, Long credit) {
    }

    /**
     * 経費一覧の Excel 使用範囲アーティファクト。
     *
     * @param stubRows       データ末尾の年のみ入ったスタブ行「8,,,…」の本数
     *                       （回帰フィクスチャ=7 / 本番既定=0）
     * @param fillerRows     その後の完全空行「,,,…」の本数（回帰=672 / 本番=0）
     * @param cellInjections フィラー領域へのセル単位ゴミ混入。
     *                       キー=出力ファイル全体での1始まり行番号、
     *                       値=(1始まりフィールド番号 → セル内容)。
     *                       回帰: 115行目の第10フィールドに全角スペース(U+3000)1個
     */
    public record ExpenseArtifacts(int stubRows, int fillerRows,
                                   Map<Integer, Map<Integer, String>> cellInjections) {
        public static ExpenseArtifacts production() {
            return new ExpenseArtifacts(0, 0, Collections.emptyMap());
        }
    }

    /** 経費一覧ヘッダー: 摘要は仕入記録と同じ「摘」+U+3000×3+「要」、後続9フィールド空 */
    static final String EXPENSE_HEADER = "年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,,,,,,,";
    /** 繰越ラベル: 「繰」U+3000「越」U+3000（末尾の全角スペース込み） */
    static final String EXPENSE_CARRYOVER_LABEL = "繰　越　";
    private static final int EXPENSE_FIELD_COUNT = 16;

    /** 繰越行（2 行目）。生成器と、設定画面のプレビューが同じ文字列を使う */
    public static String carryoverLine(long openingBalance) {
        return CsvUtil.joinFields("", "", "", EXPENSE_CARRYOVER_LABEL, "", "",
                String.valueOf(openingBalance), "", "", "", "", "", "", "", "", "");
    }

    /**
     * 経費一覧CSVを生成する。
     *
     * 行構成: ヘッダー / 繰越行（残高=openingBalance、マイナス許容・スペースなし）/
     *         取引行（時系列昇順・同日内は入力順。入金行=摘要空+借方、経費行=摘要+貸方。
     *         差引残高は全取引行で連算）/ スタブ行 / フィラー行（混入注入可）。
     * 締め行・合計行は存在しない。金額は末尾スペースなしのプレーン整数。
     */
    public static byte[] generateExpenseCsv(long openingBalance, List<ExpenseRow> rows,
                                            ExpenseArtifacts artifacts) {
        List<String> lines = new ArrayList<>(rows.size() + artifacts.stubRows() + artifacts.fillerRows() + 2);
        lines.add(EXPENSE_HEADER);
        lines.add(carryoverLine(openingBalance));
        long balance = openingBalance;
        for (ExpenseRow r : rows) {
            if (r.debit() != null) {
                balance += r.debit();
            }
            if (r.credit() != null) {
                balance -= r.credit();
            }
            lines.add(CsvUtil.joinFields(
                    String.valueOf(r.warekiYear()),
                    String.valueOf(r.month()),
                    String.valueOf(r.day()),
                    r.summary(),
                    r.debit() == null ? "" : String.valueOf(r.debit()),
                    r.credit() == null ? "" : String.valueOf(r.credit()),
                    String.valueOf(balance),
                    "", "", "", "", "", "", "", "", ""));
        }
        for (int i = 0; i < artifacts.stubRows(); i++) {
            lines.add("8" + ",".repeat(EXPENSE_FIELD_COUNT - 1));
        }
        for (int i = 0; i < artifacts.fillerRows(); i++) {
            // 現在の出力行番号（1始まり）: 既に追加済みの行数 + 1
            int lineNo = lines.size() + 1;
            Map<Integer, String> injection = artifacts.cellInjections().get(lineNo);
            if (injection == null || injection.isEmpty()) {
                lines.add(",".repeat(EXPENSE_FIELD_COUNT - 1));
            } else {
                String[] fields = new String[EXPENSE_FIELD_COUNT];
                java.util.Arrays.fill(fields, "");
                injection.forEach((fieldNo, content) -> fields[fieldNo - 1] = content);
                lines.add(String.join(",", fields));
            }
        }
        return CsvUtil.toCsvBytes(lines);
    }
}
