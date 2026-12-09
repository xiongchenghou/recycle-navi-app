package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.core.type.TypeReference;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.TaxReportDTO.*;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.exception.TaxReportDeliveryException;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseTaxEvidenceRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.TransitionalReliefRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.SalesRow;
import com.scrapmetalrecycling.util.CsvUtil;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import com.scrapmetalrecycling.util.TaxExpenseAccountNames;
import com.scrapmetalrecycling.util.UnitRule;
import com.scrapmetalrecycling.util.PriceTaxMode;
import com.scrapmetalrecycling.util.Sha256;
import com.scrapmetalrecycling.util.TaxReportCustomerColumns;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * 税理士月次報告センター（F2）。
 *
 * 毎月税理士へ送付する3つのCSV（仕入記録・売上記録・経費一覧）を
 * 実物フォーマットへバイト忠実に生成し、プリフライト検査・バージョン管理・
 * 修正版・ZIP・メール草稿・履歴を提供する。
 *
 * ==== 本番データマッピングと近似（lossy な箇所は明記） ====
 *
 * 【仕入記録】slips(PURCHASE, 非VOID, 対象月半開区間, 取引日→id昇順) 1伝票=1行。
 *   - 摘要 = customer_name + 半角スペース + slip_items.product_name（line_no順、
 *     重複除去なし）を「、」結合 + 「仕入」直結
 *   - 貸方金額 = total_amount（税込合計）
 *   - フラグ: payment_method='MONTHLY' → 「月締T」（実物は簡体字「结」。2026-10-10 に日本語の「締」へ改めた）、
 *     それ以外で顧客の invoice_registration 非空 → 「T」、その他は空。
 *     ※実物にある「T 」（末尾スペース）等の揺らぎは本番生成では再現しない
 *
 * 【売上記録】shipments(非voided, 対象月半開区間) × shipment_items 1明細=1行。
 *   確定金額口径 = COALESCE(final_*, agreed_*)。
 *   - 空車重量 = tare_weight（無ければ空）/ 総重量 = gross_weight /
 *     重量 = gross - tare（gross欠落時は正味重量で代替 — 近似）
 *   - ダスト引き = 重量 - 正味重量（負になる場合は0 — 近似。実物はダスト実測値）
 *   - 正味重量 = COALESCE(final_weight, net_weight) を整数kgへ丸め（近似:
 *     実物フォーマットが整数のため小数は HALF_UP 丸め）
 *   - 単価(税抜き) = COALESCE(final_unit_price, agreed_unit_price) を整数円へ丸め
 *     （近似: フォーマットが「{n}.0円」のため）
 *   - 単価(税込み) = 上で丸めた税抜単価 × (100 + 税率) / 100 を小数2桁 HALF_UP。
 *     税率は伝票ごと（派生元 SALE 伝票の slips.tax_rate）。NULL = V25 以前の伝票 /
 *     伝票を持たない手動出荷は 10%（SlipTaxCalculator.displayRate と同じ口径）。
 *     3列（税抜単価・税込単価・金額計）が互いに整合するよう、税込単価は
 *     生値ではなくCSVへ出す整数の税抜単価から導く
 *   - 金額計 = 正味重量 × 税込単価 を整数円へ丸め（実物は厳密に整数積）
 *   - 列1 = 空（実物の ￥/\ マークは行単位データであり本番では生成しない）
 *
 * 【経費一覧】期首繰越 = 経費帳の自走残高（データ開始〜前月末の 入金(経費帳対象) − 経費。P0-7）。
 *   金庫の点鈔実盤ではない — 実物の繰越 −8,290 円は経費帳残高でしか説明できない。
 *   入金行 = cash_deposits のうち経費帳対象（OPENING=朝の準備金は仕入用現金補充のため除外）
 *   （摘要空・借方）、経費行 = cash_expenses
 *   （摘要=category_name スナップショット・貸方）。日付昇順・同日内は入力順
 *   （時刻→id）。差引残高は連算。
 *
 * Excel使用範囲アーティファクト（末尾空行等）は本番生成では一切付与しない
 * （回帰テストのみサンプル実測値を使用）。
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class TaxReportService {

    // ステータス機: NOT_STARTED → GENERATED → SENT → CHANGED_AFTER_SENT → CORRECTION_GENERATED
    public static final String ST_NOT_STARTED = "NOT_STARTED";
    public static final String ST_GENERATED = "GENERATED";
    public static final String ST_SENT = "SENT";
    public static final String ST_CHANGED_AFTER_SENT = "CHANGED_AFTER_SENT";
    public static final String ST_CORRECTION_GENERATED = "CORRECTION_GENERATED";

    /** 預検 19: 前の版を作った後に直した売鉄伝票。1 枚でも在れば、送付前でも作成に訂正理由が要る（ファイル名は変えない） */
    public static final String SALE_CORRECTED_AFTER_REPORT = "SALE_CORRECTED_AFTER_REPORT";

    /** 修正版フェーズ（この状態からの再生成は correctionReason 必須 + 修正版ファイル名） */
    private static final Set<String> CORRECTION_PHASE_STATUSES =
            Set.of(ST_SENT, ST_CHANGED_AFTER_SENT, ST_CORRECTION_GENERATED);

    public static final Set<String> FILE_TYPES =
            Set.of("SALES", "PURCHASE", "EXPENSE", "PURCHASE_TAX_BASIS", "TRANSITIONAL_RELIEF", "TRANSFER_FEE",
                    "ZIP", "PENDING_OUTBOUND", "VOIDED_PURCHASE");

    /** メール草稿の添付リスト = ZIPの中身（税理士へ送る4本CSVのみ） */
    private static final Set<String> MAIL_ATTACHMENT_TYPES =
            Set.of("PURCHASE", "SALES", "EXPENSE", "PURCHASE_TAX_BASIS", "TRANSITIONAL_RELIEF", "TRANSFER_FEE");

    /** 出荷の未確定（待確認）ステータス群 */
    private static final Set<String> PENDING_SHIPMENT_STATUSES =
            Set.of("draft", "shipped", "pending_confirm", "adjusting");

    private static final BigDecimal HUNDRED = new BigDecimal("100");
    private static final LocalDate SPECIAL_METAL_EFFECTIVE_DATE = LocalDate.of(2026, 9, 1);

    private final SlipMapper slipMapper;
    private final PurchasePayableMapper purchasePayableMapper;
    private final SlipItemMapper slipItemMapper;
    private final ShipmentMapper shipmentMapper;
    private final ShipmentItemMapper shipmentItemMapper;
    private final CashDepositMapper cashDepositMapper;
    private final CashExpenseMapper cashExpenseMapper;
    private final com.scrapmetalrecycling.mapper.ExpenseLedgerOpeningMapper expenseLedgerOpeningMapper;
    private final DailyCashCountMapper dailyCashCountMapper;
    private final CustomerMapper customerMapper;
    private final CompanySettingsMapper companySettingsMapper;
    private final NotificationSettingsMapper notificationSettingsMapper;
    private final MonthlyTaxReportMapper reportMapper;
    private final MonthlyTaxReportFileMapper fileMapper;
    private final NotificationService notificationService;
    private final ShipmentService shipmentService;
    private final TaxReportFrozenFileReviewService frozenFileReviewService;
    private final ArchiveSchemaRegistry archiveSchemaRegistry;
    /** 便6 E-3: 伝票ごとの<b>凍結された客の控え</b>を引くため（主档ではなく台帳を読む） */
    private final SlipLegalLedgerService legalLedgerService;
    private final ProductMapper productMapper;
    /** 振込手数料一覧（現金外の経費「支払手数料」・裁定 275）の出どころ＝FEE の行 */
    private final com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;

    private final ObjectMapper objectMapper = new ObjectMapper();

    // ================================================================
    // 対象月ソースデータ
    // ================================================================

    record MonthData(int year, int month,
                     List<Slip> purchases,            // PURCHASE 全件（VOID含む、取引日→id昇順）
                     Map<Long, List<SlipItem>> slipItems,
                     List<Shipment> shipments,        // 全件（voided含む、出荷日→id昇順）
                     Map<Long, List<ShipmentItem>> shipmentItems,
                     Map<Long, List<SlipItem>> saleSlipItems,
                     Map<Long, BigDecimal> saleSlipTaxRates,  // 派生元SALE伝票id → tax_rate(%)（NULLは載せない）
                     Map<Long, Slip> saleSlipsById,           // 派生元SALE伝票id → 伝票本体（status と slipNo を引くため）
                     List<CashDeposit> deposits,
                     List<CashExpense> expenses,
                     List<DailyCashCount> closes,
                     DailyCashCount previousClose,
                     List<Slip> futureYearPurchaseAnomalies,
                     List<Shipment> futureYearShipmentAnomalies,
                     List<Slip> salesWithoutShipment,
                     List<PurchasePayable> unpaidPayables,
                     Map<Long, Integer> unpaidSlipNos,
                     Map<Long, Customer> customers,
                     long expenseOpeningBalance,
                     List<Product> taxMaterialUnconfirmed,
                     // 振込手数料として締めた差額（入金日がこの月・裁定 275）。経費一覧には入れず「振込手数料一覧」へ
                     List<com.scrapmetalrecycling.dto.TransferFeeExpenseRow> transferFees) {

        /**
         * 税理士CSV「仕入記録」に載せる伝票。<b>VOID(作廃) と SAVED(下書き) の両方を外す。</b>
         *
         * <p><b>なぜ下書きを外すのか</b>: この業界の実務では
         * 「計量 → 査定 → 伝票を印刷 → その場で現金を渡す」が一組で、
         * <b>印刷した時点で金が出ている</b>（オーナー確認 2026-08-11）。
         * 逆に言えば <b>SAVED は金が一円も動いていない</b> — 取引が成立していない下書きであり、
         * 仕入として税務署に申告してよいものではない（実在しない仕入＝経費の水増しになる）。</p>
         *
         * <p>2026-08-11 の実測でこの穴が見つかった: 本番相当のミラーに下書きが 28 枚あり、
         * うち 1 枚はテストで打った <b>¥314,996,500</b>（タイヤ 89,999kg — 本来「本」単位の品目）。
         * 2026-06 の月次報告(v1〜v4)には下書き ¥22,148 が実際に混入していた。
         * 修正前の口径では 2026-08 の仕入が <b>¥349,403,325</b>（真値 ¥34,406,825 の約 10.2 倍）になる。</p>
         *
         * <p>status が null の旧データは SQL 側の <code>COALESCE(status,'SAVED')</code> と
         * 口径を揃えて <b>SAVED 扱い＝除外</b>する。集計SQL 側の対応は
         * {@code SlipMapper} / {@code SlipItemMapper} の aggregate 系（計13本）。</p>
         */
        List<Slip> settledPurchases() {
            return purchases.stream().filter(s -> {
                String st = s.getStatus() == null ? "SAVED" : s.getStatus();
                return !"VOID".equals(st) && !"SAVED".equals(st);
            }).toList();
        }

        /**
         * 作廃でない仕入伝票 — <b>下書き(SAVED) も含む</b>。
         *
         * <p><b>プリフライト検査はこちらを使う。</b> 検査の仕事は「報告を出す前に異常を見つけること」で、
         * 下書きはまさに見つけられるべき対象だから。特に検査6「未記帳の仕入伝票」は、
         * <b>下書きは定義上かならず未記帳</b>なので、ここで下書きを外すと検査が自分の獲物を見失う。
         * 金額0・顧客名なし・未来日付の検査も同じ理由でこちらを使う。</p>
         *
         * <p>CSV の行源・件数には {@link #settledPurchases()} を使うこと。
         * 2026-08-11、この2つを1つのメソッドで兼ねていたため、下書きを除外したら
         * プリフライト3検査が同時に盲目になった（テストが検出）。<b>「集計から外す」と
         * 「検査で拾う」は別の仕事</b>。</p>
         */
        List<Slip> activePurchases() {
            return purchases.stream().filter(s -> !"VOID".equals(s.getStatus())).toList();
        }

        List<Slip> voidedPurchases() {
            return purchases.stream().filter(s -> "VOID".equals(s.getStatus())).toList();
        }

        List<Shipment> activeShipments() {
            return shipments.stream().filter(s -> !"voided".equals(s.getStatus())).toList();
        }

        /**
         * 税理士CSV「売上記録」に載せる出荷。<b>作廃出荷に加えて、母伝票が下書き(SAVED)のものも外す。</b>
         *
         * <p><b>{@link #settledPurchases()} と対になるメソッド。</b> 仕入側は
         * 「印刷＝金が出た／SAVED は一円も動いていない下書きで、仕入として申告してよいものではない
         * （実在しない仕入＝経費の水増し）」で確定している（大王確認 2026-08-11）。
         * 同じ言葉を売り側へ向ければ<b>実在しない売上＝売上の水増し</b>であり、結論は同じ。</p>
         *
         * <p><b>2026-08-14 に本番で実測</b>: 伝票 90015（SALE・SAVED・東光金属・¥11,519,274）が
         * 保存の瞬間に awaiting_payment の派生出荷を生み、8月の対象出荷 7 件のうち 1 件がこれだった。
         * 2026-08 v1 は 08-11 に生成済みだが <b>sent_at は全月 NULL＝一度も送信されていない</b>ので、
         * 税理士への補正は不要。<b>直してから再生成すればよい。</b></p>
         *
         * <p><b>検査は {@link #activeShipments()} を使い続けること。</b> 下書きはまさに
         * 検査が見つけるべき対象で、ここで外すと検査が自分の獲物を見失う。
         * 仕入側で {@code settledPurchases()} と {@code activePurchases()} を1つに兼ねていて
         * 預検3本が同時に盲目になった事故（2026-08-11）と同じ形。
         * <b>「集計から外す」と「検査で拾う」は別の仕事。</b></p>
         *
         * <p>⚠️ {@code slip_id} が無い出荷（伝票由来でない手動作成）は<b>残す</b>。
         * 母伝票が無いものを下書き扱いにする理由が無い。</p>
         */
        List<Shipment> settledShipments() {
            return activeShipments().stream()
                    .filter(sh -> !isFromUnconfirmedSlip(sh))
                    .toList();
        }

        /**
         * 母伝票がまだ<b>計上されていない</b>か。伝票を持たない出荷は false（＝実在扱い）。
         *
         * <p>V48（2026-08-18）で判定材料が status から {@code sale_confirmed_at} へ移った。
         * 以前は「status が SAVED＝未印刷」を下書きの印にしていたが、印刷と計上を
         * 別々に選べるようにしたので、<b>印刷しただけでまだ計上していない</b>伝票が
         * 存在する。売上に数えてよいのは計上したものだけ
         * （大王:「只有打印成功后，才真正记录到真账里」）。</p>
         */
        boolean isFromUnconfirmedSlip(Shipment sh) {
            Long slipId = sh.getSlipId();
            if (slipId == null) {
                return false;
            }
            Slip parent = saleSlipsById.get(slipId);
            // ⚠️ 母伝票が引けないときは「下書きではない」＝**CSV に載せる**側へ倒す。
            //    間違える方向を選ぶ問題で、二つの誤りは重さが違う:
            //      ・幻の売上を載せる  → 売上の過大計上（払い過ぎ）
            //      ・実在する売上を落とす → **売上の過少計上**
            //    後者の方が重いので、判定できないものは落とさない。
            //    落ちた分は預検 DRAFT_SALE_EXCLUDED が件数と金額で名指しする。
            if (parent == null) {
                return false;
            }
            // V48 の回填で「既に真帳に居た」売り伝票（本番 628 枚）には値が入っている。
            // NULL のまま残るのは下書き・作廃・これから計上するものだけ。
            return parent.getSaleConfirmedAt() == null;
        }

        /** 母伝票が未計上のために売上記録CSVから外れた出荷（預検で名指しするための一覧）。 */
        List<Shipment> draftDerivedShipments() {
            return activeShipments().stream().filter(this::isFromUnconfirmedSlip).toList();
        }

        List<Shipment> pendingShipments() {
            return activeShipments().stream()
                    .filter(s -> s.getStatus() != null && PENDING_SHIPMENT_STATUSES.contains(s.getStatus()))
                    .toList();
        }
    }

    static void validateYearMonth(int year, int month) {
        if (month < 1 || month > 12 || year < 2000 || year > 2100) {
            throw new IllegalArgumentException("対象年月が不正です: " + year + "-" + month);
        }
    }

    static String formatYearMonth(int year, int month) {
        return String.format("%04d-%02d", year, month);
    }

    /** 履歴退避より前の月（凍結月）。public の月次データは空か不完全なので突き合わせも生成もしない */
    private boolean isArchivedMonth(int year, int month) {
        return archiveSchemaRegistry.isArchivedMonth(year, month);
    }

    /**
     * 退避スキーマの照会そのものに失敗して「退避が在るのか分からない」状態。
     * <b>書き込みの判断だけに使う</b>（読みは fail-soft のまま）。
     * 必ず {@link #isArchivedMonth} の<b>後</b>で問う — 照会はそちらが起こす。
     */
    private boolean archiveStateUnknown() {
        return archiveSchemaRegistry.probeFailed();
    }

    MonthData loadMonthData(int year, int month) {
        validateYearMonth(year, month);
        LocalDate first = LocalDate.of(year, month, 1);
        LocalDate last = first.plusMonths(1).minusDays(1);
        LocalDateTime from = first.atStartOfDay();
        LocalDateTime to = first.plusMonths(1).atStartOfDay();

        List<Slip> purchases = nzList(slipMapper.findPurchaseInRangeForTaxReport(from, to));
        List<Long> activeSlipIds = purchases.stream()
                .filter(s -> !"VOID".equals(s.getStatus()))
                .map(Slip::getId).filter(Objects::nonNull).toList();
        Map<Long, List<SlipItem>> slipItems = activeSlipIds.isEmpty()
                ? Map.of()
                : nzList(slipItemMapper.findBySlipIds(activeSlipIds)).stream()
                    .collect(Collectors.groupingBy(SlipItem::getSlipId,
                            LinkedHashMap::new, Collectors.toList()));

        List<Shipment> shipments = nzList(shipmentMapper.findInRangeForTaxReport(from, to));
        List<Long> activeShipmentIds = shipments.stream()
                .filter(s -> !"voided".equals(s.getStatus()))
                .map(Shipment::getId).filter(Objects::nonNull).toList();
        Map<Long, List<ShipmentItem>> shipmentItems = activeShipmentIds.isEmpty()
                ? Map.of()
                : nzList(shipmentItemMapper.findByShipmentIds(activeShipmentIds)).stream()
                    .collect(Collectors.groupingBy(ShipmentItem::getShipmentId,
                            LinkedHashMap::new, Collectors.toList()));

        // 売上CSVの税込単価に使う税率は「その伝票の税率」= 派生元 SALE 伝票の slips.tax_rate。
        // tax_rate が NULL の行は載せない（= 会社既定10%扱い。displayRate と同じ結論になる）
        List<Long> saleSlipIds = shipments.stream()
                .filter(s -> !"voided".equals(s.getStatus()))
                .map(Shipment::getSlipId).filter(Objects::nonNull).distinct().toList();
        // 同じ1回の取得から「税率」と「状態」の2つを作る（DB往復を増やさない）
        List<Slip> saleSlips = saleSlipIds.isEmpty() ? List.of()
                : nzList(slipMapper.selectBatchIds(saleSlipIds));
        Map<Long, BigDecimal> saleSlipTaxRates = saleSlips.stream()
                    .filter(s -> s.getId() != null && s.getTaxRate() != null)
                    .collect(Collectors.toMap(Slip::getId, Slip::getTaxRate, (a, b) -> a));
        // 下書き判定 + 検査サンプルの伝票番号に使う
        Map<Long, Slip> saleSlipsById = saleSlips.stream()
                    .filter(s -> s.getId() != null)
                    .collect(Collectors.toMap(Slip::getId, s -> s, (a, b) -> a));
        Map<Long, List<SlipItem>> saleSlipItems = saleSlipIds.isEmpty()
                ? Map.of()
                : nzList(slipItemMapper.findBySlipIds(saleSlipIds)).stream()
                    .filter(item -> item.getSlipId() != null && saleSlipIds.contains(item.getSlipId()))
                    .collect(Collectors.groupingBy(SlipItem::getSlipId,
                            LinkedHashMap::new, Collectors.toList()));

        List<CashDeposit> deposits = nzList(cashDepositMapper.findByDateRange(first, last));
        List<CashExpense> expenses = nzList(cashExpenseMapper.findByDateRange(first, last));
        List<DailyCashCount> closes = nzList(dailyCashCountMapper.findByDateRange(first, last));
        DailyCashCount previousClose = closes.isEmpty()
                ? null : dailyCashCountMapper.findLatestBefore(closes.get(0).getCountDate());

        // 警告メタデータだけに効く照会も、CSVソースと同じ入力スナップショットへ固定する。
        // runChecks / hash が別々に再照会すると、生成中の警告と保存ハッシュが違う瞬間を
        // 見るため、ここで一度だけ取得する。
        LocalDateTime typoCreationBound = first.plusMonths(2).atStartOfDay();
        List<Slip> futureYearPurchaseAnomalies =
                nzList(slipMapper.findFutureYearAnomalies(year, month)).stream()
                        .filter(s -> isCreatedAroundTargetPeriod(s.getCreatedAt(), typoCreationBound))
                        .toList();
        List<Shipment> futureYearShipmentAnomalies =
                nzList(shipmentMapper.findFutureYearAnomalies(year, month)).stream()
                        .filter(s -> isCreatedAroundTargetPeriod(s.getCreatedAt(), typoCreationBound))
                        .toList();
        List<Slip> salesWithoutShipment =
                nzList(slipMapper.findSaleSlipsWithoutShipment(from, to));
        List<PurchasePayable> unpaidPayables =
                nzList(purchasePayableMapper.findUnpaidInPeriod(from, to));
        List<Long> unpaidSlipIds = unpaidPayables.stream()
                .map(PurchasePayable::getSlipId).filter(Objects::nonNull)
                .distinct().limit(MAX_SAMPLE_SLIP_NOS).toList();
        Map<Long, Integer> unpaidSlipNos = unpaidSlipIds.isEmpty() ? Map.of()
                : nzList(slipMapper.selectBatchIds(unpaidSlipIds)).stream()
                        .filter(s -> s.getId() != null && s.getSlipNo() != null)
                        .collect(Collectors.toMap(Slip::getId, Slip::getSlipNo, (a, b) -> a));

        List<Long> customerIds = purchases.stream()
                .map(Slip::getCustomerId).filter(Objects::nonNull).distinct().toList();
        Map<Long, Customer> customers = customerIds.isEmpty()
                ? Map.of()
                : nzList(customerMapper.findByIdList(customerIds)).stream()
                    .collect(Collectors.toMap(Customer::getId, c -> c, (a, b) -> a));

        return new MonthData(year, month, purchases, slipItems, shipments, shipmentItems, saleSlipItems,
                saleSlipTaxRates, saleSlipsById, deposits, expenses, closes, previousClose,
                futureYearPurchaseAnomalies, futureYearShipmentAnomalies,
                salesWithoutShipment, unpaidPayables, unpaidSlipNos, customers,
                computeExpenseOpeningBalance(year, month),
                // 警告にしか効かない。CSV の入力ではないので SHARE lock の対象へ足さない（カウンターの商品更新を止めない）
                nzList(productMapper.findTaxMaterialUnconfirmed()),
                nzList(paymentAllocationMapper.findTransferFeesByPaymentDate(first, last)));
    }

    private static <T> List<T> nzList(List<T> list) {
        return list != null ? list : List.of();
    }

    // ================================================================
    // 行モデル構築（本番データマッピング — 近似はクラスJavadoc参照）
    // ================================================================

    List<PurchaseRow> buildPurchaseRows(MonthData data) {
        List<PurchaseRow> rows = new ArrayList<>();
        /* 便6 E-3（裁定 11-1）: 客の 7 欄は<b>台帳の凍結値</b>を先に見る。
           ⚠️ 1 回でまとめて引く —— 伝票ごとに問い合わせると月 1,000 行で 1,000 往復になる。
           ⚠️ 引けなかった便（台帳がまだ無い・後端が古い）は空の地図になり、
              純関数側が主档現値へ倒して「主档現値」と明記する。黙って空欄にはしない。 */
        Map<Long, TaxReportCustomerColumns.LedgerSnapshot> ledger = ledgerSnapshots(data);
        for (Slip slip : data.settledPurchases()) {
            LocalDate d = slip.getTransactionDate().toLocalDate();
            // 仕入先は紙の宛名と同じ（屋号の伝票は屋号・V192〔仮番〕）。7 欄の「氏名」は台帳どおり本人
            String name = slip.getPrintedTradeName() != null && !slip.getPrintedTradeName().isBlank()
                    ? slip.getPrintedTradeName() : slip.getCustomerName();
            String supplierPart = (name == null || name.isBlank()) ? "" : name + " ";
            List<String> items = data.slipItems().getOrDefault(slip.getId(), List.of()).stream()
                    .map(it -> it.getProductName() == null ? "" : it.getProductName())
                    .toList();
            long amount = slip.getTotalAmount() == null ? 0L : slip.getTotalAmount().longValue();
            Customer customer = slip.getCustomerId() == null ? null : data.customers().get(slip.getCustomerId());
            TaxReportCustomerColumns.Columns cols = TaxReportCustomerColumns.of(
                    ledger.get(slip.getId()),
                    customer == null ? null : new TaxReportCustomerColumns.MasterValues(
                            customer.getName(), customer.getPostalCode(), customer.getAddress(),
                            customer.getPhone(), customer.getCustomerKind()),
                    new TaxReportCustomerColumns.SlipFacts(
                            slip.getCustomerName(), slip.getCustomerCategory(),
                            slip.getInfoProvisionStatus(), slip.getTransitionalRate()));
            rows.add(new PurchaseRow(
                    TaxReportCsvGenerator.toWarekiYear(d.getYear()), d.getMonthValue(), d.getDayOfMonth(),
                    supplierPart, items, amount, purchaseFlag(slip, data.customers()),
                    customerPaymentTerms(customer), suppressedNote(slip, invoiceStatusForPurchaseCsv(customer)),
                    customer == null ? "" : customer.getInvoiceRegistration(),
                    cols.name(), cols.postalCode(), cols.address(), cols.phone(),
                    cols.occupation(), cols.customerKind(), cols.infoProvision()));
        }
        return rows;
    }

    /** 確定仕入の台帳の控え（1 回でまとめて引く）。引けない便は空の地図＝主档現値へ倒れる。 */
    private Map<Long, TaxReportCustomerColumns.LedgerSnapshot> ledgerSnapshots(MonthData data) {
        return legalLedgerService == null ? Map.of()
                : legalLedgerService.snapshotsForSlips(data.settledPurchases().stream()
                        .map(Slip::getId).filter(Objects::nonNull).toList());
    }

    List<PurchaseTaxEvidenceRow> buildPurchaseTaxEvidenceRows(MonthData data) {
        List<PurchaseTaxEvidenceRow> rows = new ArrayList<>();
        // 住所は仕入記録の 7 欄と同じ口径（台帳の凍結値が先）。主档を後で直しても取引時点の住所が出る
        Map<Long, TaxReportCustomerColumns.LedgerSnapshot> ledger = ledgerSnapshots(data);
        for (Slip slip : data.settledPurchases()) {
            LocalDate transactionDate = slip.getTransactionDate().toLocalDate();
            Customer customer = slip.getCustomerId() == null ? null : data.customers().get(slip.getCustomerId());
            for (SlipItem item : data.slipItems().getOrDefault(slip.getId(), List.of())) {
                String classification = item.getTaxMaterialClassification() == null
                        ? "UNCLASSIFIED" : item.getTaxMaterialClassification();
                rows.add(new PurchaseTaxEvidenceRow(
                        slip.getSlipNo(), transactionDate.toString(), item.getLineNo(),
                        slip.getCustomerName(),
                        TaxReportCustomerColumns.addressOf(ledger.get(slip.getId()),
                                customer == null ? null : customer.getAddress()),
                        slip.getPaymentMethod(), customerPaymentTerms(customer), invoiceStatus(customer),
                        customer == null ? "" : customer.getInvoiceRegistration(),
                        customer == null || customer.getInvoiceRegistrationVerifiedAt() == null
                                ? "" : customer.getInvoiceRegistrationVerifiedAt().toString(),
                        customer == null ? "" : customer.getInvoiceRegistrationVerificationSource(),
                        item.getProductName(), item.getNetWeight(), item.getUnit(), item.getAmount(),
                        classification,
                        item.getTaxMaterialClassificationSource() == null
                                ? "LEGACY_UNCLASSIFIED" : item.getTaxMaterialClassificationSource(),
                        item.getTaxMaterialOriginalClassification(), item.getTaxMaterialOverrideReason(),
                        item.getTaxMaterialOverriddenBy(),
                        item.getTaxMaterialOverriddenAt() == null ? "" : item.getTaxMaterialOverriddenAt().toString(),
                        specialMetalBasis(transactionDate, classification, invoiceStatus(customer))));
            }
        }
        return rows;
    }

    /**
     * 経過措置適用一覧の行（裁定 11-3）。
     *
     * <h2>🔴 載せるのは「実際に差し引いた伝票」だけ</h2>
     * <p>「情報未提供だったが引かなかった」伝票（当店都合＝会社が負担・裁定 44-3）は
     * 経過措置を<b>適用していない</b>ので、この一覧には入らない。
     * ⚠️ 裁定 11-3 の受入条件は「一覧の件数 ＝ CSV の『未提供』行数」と書いてあるが、
     * 44-3 が当店都合を「未提供だが引かない」と定めた時点で<b>この 2 つは一致しない</b>。
     * 一覧はファイル名どおり「適用した分」を載せる（大王へ報告済み・2026-09-17）。</p>
     */
    List<TransitionalReliefRow> buildTransitionalReliefRows(MonthData data) {
        List<TransitionalReliefRow> rows = new ArrayList<>();
        for (Slip slip : data.settledPurchases()) {
            Long cut = slip.getDeductionAmount();
            if (cut == null || cut <= 0) continue;
            BigDecimal adjusted = BigDecimal.valueOf(cut);
            BigDecimal after = slip.getTotalAmount() == null ? BigDecimal.ZERO : slip.getTotalAmount();
            BigDecimal before = after.add(adjusted);
            Integer rate = slip.getTransitionalRate();
            // 控除できない仕入税額 = 課税仕入れ（＝実際に払った額）の消費税 × (1 − 控除割合)。
            // 調整金額とは数円ずれる（引いた後を 5 円の倍数へ落としているため）。両方載せる
            BigDecimal taxAfter = SlipTaxCalculator.internalTax(after);
            BigDecimal nonDeductible = rate == null ? null
                    : taxAfter.multiply(BigDecimal.valueOf(100L - rate))
                            .divide(HUNDRED, 0, RoundingMode.HALF_UP);
            rows.add(new TransitionalReliefRow(
                    slip.getSlipNo(),
                    slip.getTransactionDate() == null ? "" : slip.getTransactionDate().toLocalDate().toString(),
                    slip.getCustomerName(), slip.getPlateNo(),
                    after, before, rate, nonDeductible, adjusted));
        }
        return rows;
    }

    private static String customerPaymentTerms(Customer customer) {
        if (customer == null) return "";
        List<String> parts = new ArrayList<>();
        if (customer.getDefaultPaymentMethod() != null && !customer.getDefaultPaymentMethod().isBlank()) {
            parts.add(customer.getDefaultPaymentMethod());
        }
        if (customer.getClosingDay() != null) parts.add("締日" + customer.getClosingDay());
        if (customer.getPaymentDay() != null) parts.add("支払日" + customer.getPaymentDay());
        if (!parts.isEmpty()) return String.join(" / ", parts);
        return customer.getPaymentTerms() == null ? "" : customer.getPaymentTerms();
    }

    private static String invoiceStatus(Customer customer) {
        return customer == null || customer.getInvoiceRegistrationStatus() == null
                || customer.getInvoiceRegistrationStatus().isBlank()
                ? "UNVERIFIED" : customer.getInvoiceRegistrationStatus();
    }

    /** 仕入記録 CSV の「登録確認状況」に載せる NOT_FOUND の書き方。符号は残し、税理士が読める理由を添える */
    static final String NOT_FOUND_CSV_LABEL = "VERIFIED_NOT_FOUND（国税庁に登録なし・番号照会不可・T なし）";

    /**
     * 仕入記録 CSV（税理士へ送る本体）の「登録確認状況」。
     * 🔴 国税庁で登録なしと確かめた番号は、符号のあとに「番号照会不可・T なし」と書く（大王 2026-10-23）。
     * 番号の列は消さない（Q-07: 客の申告として残す）。判断根拠の補助 CSV は符号のまま（{@link #invoiceStatus}）。
     */
    private static String invoiceStatusForPurchaseCsv(Customer customer) {
        String status = invoiceStatus(customer);
        if (!InvoiceRegistrationNormalizer.STATUS_VERIFIED_NOT_FOUND.equals(status)) return status;
        return customer != null && InvoiceRegistrationNormalizer.KIND_SOLE_PROPRIETOR.equals(customer.getCustomerKind())
                ? SOLE_PROPRIETOR_NOT_FOUND_CSV_LABEL : NOT_FOUND_CSV_LABEL;
    }

    /** 個人事業主の番号は国税庁に無くても客の申告どおり記載して T を付ける（裁定 158〔仮番〕・大王 2026-10-30）。税理士が見分けられるよう書く */
    static final String SOLE_PROPRIETOR_NOT_FOUND_CSV_LABEL = "VERIFIED_NOT_FOUND（個人事業主・国税庁照会なし・申告どおり記載・T あり）";

    private static String specialMetalBasis(LocalDate transactionDate, String classification,
                                            String registrationStatus) {
        if (transactionDate.isBefore(SPECIAL_METAL_EFFECTIVE_DATE)) return "対象外:制度開始前";
        if ("UNCLASSIFIED".equals(classification)) return "要確認:材質未分類";
        if (!"COPPER_BASED".equals(classification)) return "対象外:銅主体分類ではない";
        if ("VERIFIED_REGISTERED".equals(registrationStatus)) return "対象外:登録済仕入先";
        if ("VERIFIED_NOT_FOUND".equals(registrationStatus)) return "要確認:銅主体・登録なし確認済";
        return "要確認:銅主体・登録未確認";
    }

    /**
     * 第8フィールドのフラグ:
     *   payment_method='MONTHLY' → 「月締T」（実物の簡体字「结」U+7ED3 から改めた・大王 2026-10-10）
     *   顧客の invoice_registration 非空 → 「T」 / その他 → 空
     *   🔴 ただし国税庁で登録なしと確かめた番号（VERIFIED_NOT_FOUND）は T を付けない ——
     *      国税庁に無い番号を「適格請求書の相手」として渡さない（大王 2026-10-23）。UNVERIFIED は従来どおり T。
     *      例外: 個人事業主（customer_kind を明示した客だけ）は客の申告どおり T（裁定 158〔仮番〕・大王 2026-10-30）。
     *   この伝票だけ番号を刷らなかった（個人名義・客が iPad で番号違い・V192〔仮番〕）→ 空。
     *   ⚠️ 「月締T」は支払方法（月結）の印で、登録の有無を見ていない（従来どおり・この裁定の対象外）。
     */
    /** 番号を刷らなかった伝票は状況の列に理由を添える（番号の列は Q-07 と同じく残す・V192〔仮番〕） */
    static String suppressedNote(Slip slip, String status) {
        String reason = slip.getInvoiceNumberSuppressed();
        if (!InvoiceRegistrationNormalizer.isSuppressed(reason)) return status;
        String note = InvoiceRegistrationNormalizer.SUPPRESSED_PERSONAL.equals(reason)
                ? "この伝票は個人名義・番号を刷っていない" : "客が番号違いと申告・番号を刷っていない";
        return (status == null || status.isBlank() ? "" : status) + "（" + note + "）";
    }

    private String purchaseFlag(Slip slip, Map<Long, Customer> customers) {
        if ("MONTHLY".equals(slip.getPaymentMethod())) {
            return "月締T";   // 実物は簡体字「结」だったが日本語は「締」（大王 2026-10-10 裁定）
        }
        // この伝票に番号を刷らなかった（個人名義・客が番号違い）なら T を付けない —— 紙と CSV を揃える（V192〔仮番〕）
        if (InvoiceRegistrationNormalizer.isSuppressed(slip.getInvoiceNumberSuppressed())) return "";
        Customer c = slip.getCustomerId() == null ? null : customers.get(slip.getCustomerId());
        if (c != null && c.getInvoiceRegistration() != null && !c.getInvoiceRegistration().isBlank()
                && !InvoiceRegistrationNormalizer.notFoundApplies(c.getInvoiceRegistrationStatus(), c.getCustomerKind())) {
            return "T";
        }
        return "";
    }

    List<SalesRow> buildSalesRows(MonthData data) {
        List<SalesRow> rows = new ArrayList<>();
        // settledShipments() = 作廃出荷に加えて「母伝票が下書き(SAVED)」も外した母数。
        // 下書きは一円も動いていない＝実在しない売上。仕入側 settledPurchases() と対。
        for (Shipment shipment : data.settledShipments()) {
            LocalDate d = shipment.getShipmentDate().toLocalDate();
            String customer = shipment.getCustomerName() == null ? "" : shipment.getCustomerName();
            BigDecimal taxRate = resolveShipmentTaxRate(shipment, data.saleSlipTaxRates());
            boolean legacyInclusive = isLegacyInclusiveDerivedSale(shipment, data.saleSlipsById());
            List<ShipmentItem> shipmentLines = data.shipmentItems().getOrDefault(shipment.getId(), List.of());
            // 旧内税（伝票の税率 NULL）以外は、純税抜・純税込・混在のどれでも同じ分摊で行の金額計を作る。
            // 以前は「税込の行がある出荷」だけがこの経路で、純税抜は 整数kg × 税込単価(2位) の行ごとの丸めだった。
            // それだと小数kgの伝票で行の合計が伝票合計とずれた（33.3kg×¥777 で −¥256 など。2026-10-06 独立検証）。
            // この列の合計が申告売上なので、揃える相手は伝票（＝出荷）の合計。
            boolean modeAware = !legacyInclusive;
            if (modeAware && shipment.getTaxRate() != null) taxRate = SlipTaxCalculator.normalizeRate(shipment.getTaxRate());
            List<BigDecimal> allocated = modeAware ? allocateModeAwareSalesRows(shipmentLines, taxRate) : List.of();
            for (int lineIndex = 0; lineIndex < shipmentLines.size(); lineIndex++) {
                ShipmentItem item = shipmentLines.get(lineIndex);
                long netKg = computeSalesNetKg(item);
                // 🔴 空車重量は<b>元伝票の明細</b>から読む。派生出荷は作成時に tare_weight を 0 固定で写していた
                //    （ShipmentService.insertItemsFromSlip・2026-10-09 審査 G1）ので、出荷側の値を信じると
                //    空車=0・重量=総重量・ダスト引き=総重量−正味 と 3 列が壊れる。既に作られた出荷もこれで直る。
                SlipItem sourceItem = sourceSlipItem(shipment, item, data.saleSlipItems());
                BigDecimal tare = sourceItem != null ? sourceItem.getEmptyWeight() : item.getTareWeight();
                Long ewKg = tare == null ? null : roundLong(tare);
                long gwKg;
                long wKg;
                if (item.getGrossWeight() != null) {
                    gwKg = roundLong(item.getGrossWeight());
                    wKg = ewKg != null ? gwKg - ewKg : gwKg;  // 空車なし → 総重量=重量（実物と同パターン）
                } else {
                    // 近似: 総重量が未記録の明細は正味重量で代替
                    wKg = netKg;
                    gwKg = ewKg != null ? ewKg + wKg : wKg;
                }
                long dustKg = Math.max(0, wKg - netKg);

                BigDecimal rawPrice = coalesce(item.getFinalUnitPrice(), item.getAgreedUnitPrice());
                BigDecimal priceExcl = legacyInclusive ? rawPrice : PriceTaxMode.excluding(rawPrice, item.getPriceTaxMode(), taxRate);
                Long pexcl = priceExcl == null ? null : legacyInclusive
                        ? roundLong(priceExcl.multiply(HUNDRED)
                                .divide(HUNDRED.add(SlipTaxCalculator.DEFAULT_TAX_RATE),
                                        8, RoundingMode.HALF_UP))
                        : roundLong(priceExcl);
                BigDecimal priceIncl = legacyInclusive
                        ? priceExcl.setScale(2, RoundingMode.HALF_UP)
                        : computeSalesPriceIncl(item, taxRate);
                long amount = modeAware ? allocated.get(lineIndex).longValueExact() : computeSalesLineAmount(item, taxRate, legacyInclusive);

                rows.add(new SalesRow(d.getYear(), d.getMonthValue(), d.getDayOfMonth(),
                        item.getProductName() == null ? "" : item.getProductName(),
                        ewKg, gwKg, wKg, dustKg, netKg,
                        pexcl, priceIncl, amount,
                        "",          // 列1: 本番生成では常に空（Excel の円記号の気まぐれは復刻しない）
                        customer,
                        // 第 13 列＝車両番号（2026-07・08 の Excel 実物の表頭「車両番号」・8 月は 66 行中 43 行に値あり）。元伝票の車号
                        salePlateNo(shipment, data.saleSlipsById()),
                        resolveSalesUnit(shipment, item, data.saleSlipItems())));
            }
        }
        return rows;
    }

    /** 売上記録の車両番号: 派生出荷の元伝票の車号（無ければ空）。手動出荷には車号が無い */
    static String salePlateNo(Shipment shipment, Map<Long, Slip> saleSlipsById) {
        if (shipment == null || shipment.getSlipId() == null) return "";
        Slip source = saleSlipsById.get(shipment.getSlipId());
        String plate = source == null ? null : source.getPlateNo();
        return plate == null ? "" : CsvUtil.sanitizeField(plate.strip());   // 車号に読点・改行が混じっても列を壊さない（A 指摘）
    }

    /** 現在の出荷の確定重量・単価を使う。古い元伝票金額で人工訂正を消さない。 */
    static List<BigDecimal> allocateModeAwareSalesRows(List<ShipmentItem> lines, BigDecimal taxRate) {
        return SlipTaxCalculator.allocatedSaleAmounts(lines.stream().map(item -> {
            BigDecimal weight = coalesce(item.getFinalWeight(), item.getNetWeight());
            BigDecimal price = coalesce(item.getFinalUnitPrice(), item.getAgreedUnitPrice());
            BigDecimal amount = (weight == null ? BigDecimal.ZERO : weight)
                    .multiply(price == null ? BigDecimal.ZERO : price).setScale(0, RoundingMode.FLOOR);
            return new SlipTaxCalculator.SaleLine(item.getLineNo(), item.getId(), amount, item.getPriceTaxMode());
        }).toList(), taxRate);
    }

    /**
     * 派生出荷は元SALE伝票の行スナップショットを使う。現在の商品マスタからは推測しない。
     * 手動出荷は既存の shipment 重量契約そのものが kg のため、その契約を維持する。
     */
    static String resolveSalesUnit(Shipment shipment, ShipmentItem item,
                                   Map<Long, List<SlipItem>> saleSlipItems) {
        if (shipment == null || shipment.getSlipId() == null) return "kg";
        SlipItem source = sourceSlipItem(shipment, item, saleSlipItems);
        // 単位は kg か 本 のみ（大王 2026-10-09）。記録が空／元明細が見つからなくても「不明」にせず UnitRule で決める。
        return UnitRule.effective(source == null ? null : source.getUnit(), item.getProductName());
    }

    /** 派生出荷の明細に対応する元伝票の明細（行番号＋商品が合うもの）。無ければ null。 */
    static SlipItem sourceSlipItem(Shipment shipment, ShipmentItem item, Map<Long, List<SlipItem>> saleSlipItems) {
        if (shipment == null || shipment.getSlipId() == null) return null;
        for (SlipItem source : saleSlipItems.getOrDefault(shipment.getSlipId(), List.of())) {
            if (!Objects.equals(source.getLineNo(), item.getLineNo())) continue;
            if (source.getProductId() != null && item.getProductId() != null
                    && !Objects.equals(source.getProductId(), item.getProductId())) continue;
            return source;
        }
        return null;
    }

    /**
     * 経費一覧に載せる入金か（P0-7 / V23 で口径確定）。
     *
     * <p><b>OPENING（朝の準備金）も ADDITIONAL（日中の追加補充）も、どちらも
     * 仕入代金を払うための現金</b>である（オーナー確認 2026-08-02:「追加入金は今日収貨の金」。
     * 現場は帯封のまま束で入れ、入れるたびに1件記録する）。
     * 同じ現金は仕入記録CSV側で既に計上されているので、経費一覧の借方に並べると
     * 月 9,000 万円規模の二重計上になる（実物帳簿の入金は月1件程度）。</p>
     *
     * <p>したがって経費一覧の借方に載るのは、経費のために入れた現金
     * — 種別 EXPENSE_FUND — だけ。旧データ（type 未設定）は仕入用として扱い、載せない。</p>
     */
    static boolean isExpenseLedgerDeposit(CashDeposit dep) {
        return "EXPENSE_FUND".equals(dep.getDepositType());
    }

    /**
     * 経費一覧の期首繰越（P0-7）: 経費帳の自走残高
     * = データ開始〜対象月初日前日までの（経費帳対象の入金合計 − 経費合計）。
     *
     * <p>以前は金庫の点鈔実盤（daily_cash_counts.counted_total）を流用していたが、
     * あれは「伝票の現金支払まで引いた後の金庫残高」であって経費帳の残高ではない。
     * 実物サンプル（202606）の繰越は −8,290 円 — 点鈔実盤は定義上 0 未満になり得ず、
     * 経費帳残高（立替が入金を上回れば負になる）でしか説明できない。
     * 桁も違う（点鈔実盤は日次数百万円級）ため、以降の全行の差引残高が壊れていた。
     * 帳簿の起点はデータの起点（go-live リセットで 0 から）。開始時に経費資金があるなら
     * 初日に ADDITIONAL の入金として1行入れる運用。</p>
     */
    long computeExpenseOpeningBalance(int year, int month) {
        LocalDate first = LocalDate.of(year, month, 1);
        // 起点（Excel 時代の残高など。V142）があれば、それ + 起点から対象月前日までの積み上げ。無ければ従来どおり。
        com.scrapmetalrecycling.entity.ExpenseLedgerOpening anchor = expenseLedgerOpeningMapper.findLatestOnOrBefore(first);
        if (anchor != null && anchor.getAsOfDate() != null && anchor.getAmount() != null) {
            BigDecimal in = cashDepositMapper.sumExpenseLedgerBetween(anchor.getAsOfDate(), first);
            BigDecimal out = cashExpenseMapper.sumBetween(anchor.getAsOfDate(), first);
            return anchor.getAmount()
                    .add(in != null ? in : BigDecimal.ZERO)
                    .subtract(out != null ? out : BigDecimal.ZERO)
                    .longValue();
        }
        BigDecimal deposits = cashDepositMapper.sumExpenseLedgerBeforeDate(first);
        BigDecimal expenses = cashExpenseMapper.sumBeforeDate(first);
        return (deposits != null ? deposits : BigDecimal.ZERO)
                .subtract(expenses != null ? expenses : BigDecimal.ZERO)
                .longValue();
    }

    /** 経費一覧の期首繰越の起点を記録する（ADMIN）。同じ日付は新しい行が勝つ。履歴は残る。 */
    public com.scrapmetalrecycling.entity.ExpenseLedgerOpening setExpenseOpening(
            LocalDate asOfDate, BigDecimal amount, String note, String operatorName) {
        if (asOfDate == null) throw new IllegalArgumentException("起点の日付がありません");
        if (amount == null) throw new IllegalArgumentException("金額がありません");
        if (amount.stripTrailingZeros().scale() > 0) throw new IllegalArgumentException("金額は整数円で入力してください");
        if (amount.abs().compareTo(new BigDecimal("100000000000000")) >= 0) {
            throw new IllegalArgumentException("金額が大きすぎます（1 兆円未満で入力してください）");   // NUMERIC(14,0)。画面と同じ上限
        }
        if (asOfDate.isAfter(JstBusinessDate.now().toLocalDate())) {
            throw new IllegalArgumentException("起点の日付は今日以前にしてください");
        }
        com.scrapmetalrecycling.entity.ExpenseLedgerOpening row = com.scrapmetalrecycling.entity.ExpenseLedgerOpening.builder()
                .asOfDate(asOfDate).amount(amount.setScale(0)).note(note == null || note.isBlank() ? null : note.strip())
                .setBy(operatorName).setAt(JstBusinessDate.now()).build();
        expenseLedgerOpeningMapper.insert(row);
        return row;
    }

    /** 起点の変更履歴（新しい設定が先）。 */
    public java.util.List<com.scrapmetalrecycling.entity.ExpenseLedgerOpening> expenseOpeningHistory() {
        return expenseLedgerOpeningMapper.findAllNewestFirst();
    }

    /** 保存前プレビューの答え。何も書かない。 */
    public record ExpenseOpeningPreview(boolean applies, java.time.LocalDate asOfDate, long startAmount,
                                        long depositsTotal, long depositsCount, long expensesTotal, long expensesCount,
                                        long carryover, String csvLine,
            /** 起点の日に既に在る経費用の入金の件数。残高に含めて入力すると二重に数える（画面で知らせるだけ・止めない） */
            long asOfDayDepositsCount) {}

    /**
     * 「この起点を入れたら対象月の繰越はいくつになるか」。画面の実時間プレビュー用。
     * 起点の日付が対象月の 1 日より後なら、その月には効かない（applies=false。繰越は従来のまま）。
     */
    public ExpenseOpeningPreview previewExpenseOpening(int year, int month, LocalDate asOfDate, BigDecimal amount) {
        validateYearMonth(year, month);
        if (asOfDate == null || amount == null) throw new IllegalArgumentException("日付と金額が必要です");
        if (amount.stripTrailingZeros().scale() > 0) throw new IllegalArgumentException("金額は整数円で入力してください");
        LocalDate first = LocalDate.of(year, month, 1);
        long asOfDayDeposits = cashDepositMapper.countExpenseLedgerBetween(asOfDate, asOfDate.plusDays(1));
        if (asOfDate.isAfter(first)) {
            long current = computeExpenseOpeningBalance(year, month);
            return new ExpenseOpeningPreview(false, asOfDate, amount.longValue(), 0, 0, 0, 0, current, carryoverLine(current), asOfDayDeposits);
        }
        BigDecimal in = cashDepositMapper.sumExpenseLedgerBetween(asOfDate, first);
        BigDecimal out = cashExpenseMapper.sumBetween(asOfDate, first);
        long inTotal = in == null ? 0 : in.longValue();
        long outTotal = out == null ? 0 : out.longValue();
        long carry = amount.longValue() + inTotal - outTotal;
        return new ExpenseOpeningPreview(true, asOfDate, amount.longValue(),
                inTotal, cashDepositMapper.countExpenseLedgerBetween(asOfDate, first),
                outTotal, cashExpenseMapper.countBetween(asOfDate, first), carry, carryoverLine(carry), asOfDayDeposits);
    }

    /** CSV の繰越行そのもの（生成器と同じ文字列）。画面が「実際に出る 2 行目」を見せるため */
    private static String carryoverLine(long carryover) {
        return TaxReportCsvGenerator.carryoverLine(carryover);
    }

    /** いま効いている起点（無ければ null）。 */
    public com.scrapmetalrecycling.entity.ExpenseLedgerOpening currentExpenseOpening() {
        return expenseLedgerOpeningMapper.findLatest();
    }

    List<ExpenseRow> buildExpenseRows(MonthData data) {
        record Entry(LocalDate date, LocalDateTime time, long id, ExpenseRow row) {
        }
        List<Entry> entries = new ArrayList<>();
        for (CashDeposit dep : data.deposits()) {
            if (!isExpenseLedgerDeposit(dep)) {
                continue; // 朝の準備金（仕入用現金補充）は経費帳の借方ではない（P0-7）
            }
            LocalDate d = dep.getDepositDate();
            entries.add(new Entry(d, dep.getDepositTime(), dep.getId() == null ? 0 : dep.getId(),
                    new ExpenseRow(TaxReportCsvGenerator.toWarekiYear(d.getYear()),
                            d.getMonthValue(), d.getDayOfMonth(),
                            "",  // 入金行の摘要は空
                            dep.getAmount() == null ? 0L : dep.getAmount().longValue(), null)));
        }
        for (CashExpense ex : data.expenses()) {
            LocalDate d = ex.getExpenseDate();
            entries.add(new Entry(d, ex.getExpenseTime(), ex.getId() == null ? 0 : ex.getId(),
                    new ExpenseRow(TaxReportCsvGenerator.toWarekiYear(d.getYear()),
                            d.getMonthValue(), d.getDayOfMonth(),
                            TaxExpenseAccountNames.forCsv(ex.getCategoryName()),   // 通行の勘定科目名（確信のあるものだけ）
                            null, ex.getAmount() == null ? 0L : ex.getAmount().longValue())));
        }
        return entries.stream()
                .sorted(Comparator.comparing(Entry::date)
                        .thenComparing(Entry::time, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparingLong(Entry::id))
                .map(Entry::row)
                .toList();
    }

    private static BigDecimal coalesce(BigDecimal a, BigDecimal b) {
        return a != null ? a : b;
    }

    private static long roundLong(BigDecimal v) {
        return v == null ? 0L : v.setScale(0, RoundingMode.HALF_UP).longValue();
    }

    // ---- 売上行の計算経路（CSV生成とプリフライト検査3が同一経路を共有する） ----

    /** 正味重量kg = COALESCE(final_weight, net_weight) を整数へ HALF_UP（欠落は0） */
    static long computeSalesNetKg(ShipmentItem item) {
        return roundLong(coalesce(item.getFinalWeight(), item.getNetWeight()));
    }

    /**
     * その出荷に適用する消費税率(%)。
     *
     * <p>売上は外税 — 単価は税抜で、買い手が税を上乗せして払う。適用税率は
     * <b>その伝票に記録された値</b>（派生元 SALE 伝票の {@code slips.tax_rate}）であって、
     * 会社の現在の既定値ではない。伝票を持たない手動出荷、および tax_rate が NULL の
     * V25 以前の伝票は 10%（{@link SlipTaxCalculator#displayRate}）。
     * 過去の税率を「今の既定」で塗り替えると、提出済みの請求額が遡って動く。</p>
     */
    static BigDecimal resolveShipmentTaxRate(Shipment shipment, Map<Long, BigDecimal> saleSlipTaxRates) {
        Long slipId = shipment == null ? null : shipment.getSlipId();
        BigDecimal stored = slipId == null ? null : saleSlipTaxRates.get(slipId);
        return SlipTaxCalculator.displayRate(stored);
    }

    /**
     * V25 以前の派生 SALE は明細単価がすでに税込である。
     * 手動出荷の税率 NULL は従来どおり会社既定税率なので、親伝票を実際に引けた場合だけ区別する。
     */
    static boolean isLegacyInclusiveDerivedSale(Shipment shipment, Map<Long, Slip> saleSlipsById) {
        if (shipment == null || shipment.getSlipId() == null) return false;
        Slip parent = saleSlipsById.get(shipment.getSlipId());
        return parent != null && SlipTaxCalculator.isSale(parent.getSlipType())
                && parent.getTaxRate() == null;
    }

    /**
     * 税込単価 = 税抜単価 × (100 + 税率) / 100 を小数2桁 HALF_UP。
     *
     * <p>税抜単価は <b>丸めない生値</b>を使う。「単価(税抜き)」列は書式が {@code {整数}.0円} に
     * 固定されている（税理士へ渡している実物と同じ）ため表示上は整数へ丸まるが、
     * その丸めた値を税率の掛け元にしてはならない。単価 12.70円 × 1,000kg の明細で
     * 丸めてから掛けると 金額計 14,300 となり、伝票・請求書の 13,970 と 330 円ずれる。
     * <b>この列の合計が申告売上</b>なので、揃えるべき相手は同じCSVの表示列ではなく
     * 実際に授受した金額の方。V25 以前からこの生値基準で出しており、
     * 税率を可変にしただけでは基準を変えない（過去月の再出力で数字が動く）。</p>
     */
    static BigDecimal computeSalesPriceIncl(ShipmentItem item, BigDecimal taxRatePercent) {
        BigDecimal rate = SlipTaxCalculator.normalizeRate(taxRatePercent);
        BigDecimal priceExcl = coalesce(item.getFinalUnitPrice(), item.getAgreedUnitPrice());
        return PriceTaxMode.including(priceExcl, item.getPriceTaxMode(), rate).setScale(2, RoundingMode.HALF_UP);
    }

    /** 金額計 = 正味重量 × 税込単価 を整数円へ HALF_UP */
    static long computeSalesLineAmount(ShipmentItem item, BigDecimal taxRatePercent) {
        return computeSalesPriceIncl(item, taxRatePercent)
                .multiply(BigDecimal.valueOf(computeSalesNetKg(item)))
                .setScale(0, RoundingMode.HALF_UP).longValue();
    }

    /** 旧内税の派生 SALE は保存済み明細金額を使い、税を二重に加算しない。 */
    static long computeSalesLineAmount(ShipmentItem item, BigDecimal taxRatePercent,
                                       boolean legacyInclusive) {
        if (!legacyInclusive && !PriceTaxMode.inclusive(item.getPriceTaxMode())) return computeSalesLineAmount(item, taxRatePercent);
        if (!legacyInclusive) {
            BigDecimal quantity = coalesce(item.getFinalWeight(), item.getNetWeight());
            BigDecimal price = coalesce(item.getFinalUnitPrice(), item.getAgreedUnitPrice());
            return (quantity == null || price == null ? BigDecimal.ZERO : quantity.multiply(price))
                    .setScale(0, RoundingMode.FLOOR).longValueExact();
        }
        if (item.getLineAmount() != null) return roundLong(item.getLineAmount());
        BigDecimal storedInclusivePrice = coalesce(item.getFinalUnitPrice(), item.getAgreedUnitPrice());
        return (storedInclusivePrice == null ? BigDecimal.ZERO : storedInclusivePrice)
                .multiply(BigDecimal.valueOf(computeSalesNetKg(item)))
                .setScale(0, RoundingMode.HALF_UP).longValue();
    }

    // ================================================================
    // ソーススナップショットハッシュ（送付後の変化検知 — 変更フックなし）
    // ================================================================

    /**
     * 対象月のCSV出力へ影響する全ソースフィールドを決定的にシリアライズし
     * SHA-256 を取る。status エンドポイントが再計算して保存値と比較し、
     * SENT 中の不一致で CHANGED_AFTER_SENT に遷移させる。
     *
     * カバレッジ（CSVを供給するフィールドは全て含める）:
     *   - 仕入: 伝票ヘッダー + customer_name（摘要）+ slip_items
     *     （摘要の品目名・順序、税務材質スナップショット・覆写監査）+
     *     顧客の支払条件・住所・登録確認情報
     *   - 売上: 出荷ヘッダー + customer_name（得意先列）+ shipment_items
     *     （品名・重量群・単価群）
     *   - 経費: 期首繰越（前月末締め counted_total）+ 入金/経費の
     *     金額・カテゴリ名・日付・時刻（時刻は同日内の行順に影響する）
     *   - 警告メタデータ: 日次締め、入金/経費の登録時刻、経費科目分類、
     *     異常年照会、派生出荷のない売鉄、未払買掛とサンプル伝票番号
     *
     * 順序は明示ソート（id / 親id+行番号）で決定化する — SQLの返却順や
     * Map の反復順に依存しない。
     * ※ slips に updated_at 列は無いため、ライフサイクル時刻
     *   （printed_at/ledger_confirmed_at/cancelled_at）と status を代用する。
     */
    String computeSnapshotHash(MonthData data) {
        return sha256Hex(snapshotSource(data, true) + purchaseRowSource(data) + transferFeeSource(data));
    }

    /**
     * 振込手数料一覧（裁定 275）の行を指紋へ入れる分。🔴 <b>手数料の無い月は空文字</b> —— この便より前に生成した版の
     * 指紋と一致させるため（入れると、何も変わっていない送付済みの月が CHANGED_AFTER_SENT へ落ちて送付が止まる）。
     * 手数料が在る月は、生成の後に締めた／取り消した手数料で指紋が変わり、送付済みなら「送付後に変更」になる。
     */
    String transferFeeSource(MonthData data) {
        StringBuilder sb = new StringBuilder();
        buildTransferFeeRows(data).stream().map(Object::toString).sorted()
                .forEach(row -> sb.append("TF|").append(row).append('\n'));
        return sb.toString();
    }

    /** 振込手数料一覧の行（伝票 1 枚 ＝ 1 行・入金日→入金→伝票番号の順は SQL が決める） */
    List<TaxReportCsvGenerator.TransferFeeRow> buildTransferFeeRows(MonthData data) {
        List<com.scrapmetalrecycling.dto.TransferFeeExpenseRow> fees =
                data.transferFees() == null ? List.of() : data.transferFees();
        return fees.stream().map(f -> new TaxReportCsvGenerator.TransferFeeRow(
                f.getPaymentDate() == null ? null : f.getPaymentDate().toString(),
                f.getBuyerName(), f.getSlipNo(), f.getAmount())).toList();
    }

    /**
     * 仕入記録 CSV の行そのものを指紋へ入れる分。客の 7 欄（台帳と主档の 2 か所から来る）と屋号は
     * {@link #snapshotSource} に無く、中身が変わっても「内容が変わった」が響かなかった。
     * 欄を 1 つずつ書き写すと足し忘れるので、CSV へ渡す行をそのまま文字列にする。
     * 行の順序に依存しないよう並べ替える。
     */
    String purchaseRowSource(MonthData data) {
        StringBuilder sb = new StringBuilder();
        buildPurchaseRows(data).stream().map(Object::toString).sorted()
                .forEach(row -> sb.append("PR|").append(row).append('\n'));
        return sb.toString();
    }

    /**
     * 仕入記録の行を指紋へ入れる前に生成した版の指紋。
     * 🔴 その版を新しい式で比べると、何も変わっていないのに「内容が変わった」になり、
     * 送付済みの月が CHANGED_AFTER_SENT へ落ちて送付も止まる。だから古い版は古い式のまま比べる。
     * 新しい版の保存値はこの式の値と一致しないので、新しい版の検知は弱くならない。
     */
    String computePreRowSnapshotHash(MonthData data) {
        return computeSnapshotHash(data, true);
    }

    String computeLegacySnapshotHash(MonthData data) {
        return computeSnapshotHash(data, false);
    }

    private String computeSnapshotHash(MonthData data, boolean includeTaxEvidence) {
        return sha256Hex(snapshotSource(data, includeTaxEvidence));
    }

    /** 指紋の元になる文字列（SHA-256 の前）。テストが「どの行が入っているか」を直接見るために切り出してある。 */
    String snapshotSource(MonthData data, boolean includeTaxEvidence) {
        Comparator<Long> nullsFirstLong = Comparator.nullsFirst(Comparator.naturalOrder());
        Comparator<Integer> nullsFirstInt = Comparator.nullsFirst(Comparator.naturalOrder());

        StringBuilder sb = new StringBuilder();
        sb.append("P=").append(data.purchases().size())
                .append(";S=").append(data.shipments().size())
                .append(";E=").append(data.expenses().size())
                .append(";D=").append(data.deposits().stream()
                        .filter(TaxReportService::isExpenseLedgerDeposit).count())
                .append(";B=").append(data.expenseOpeningBalance())
                .append('\n');
        data.purchases().stream()
                .sorted(Comparator.comparing(Slip::getId, nullsFirstLong))
                .forEach(s -> sb.append("P|").append(s.getId()).append('|').append(s.getSlipNo())
                        .append('|').append(s.getStatus()).append('|').append(s.getTotalAmount())
                        .append('|').append(s.getTransactionDate()).append('|').append(s.getPaymentMethod())
                        .append('|').append(s.getCustomerId()).append('|').append(s.getCustomerName())
                        .append('|').append(s.getPrintedAt()).append('|').append(s.getLedgerConfirmedAt())
                        .append('|').append(s.getCancelledAt()).append('\n'));
        data.slipItems().values().stream().flatMap(List::stream)
                .sorted(Comparator.comparing(SlipItem::getSlipId, nullsFirstLong)
                        .thenComparing(SlipItem::getLineNo, nullsFirstInt))
                .forEach(it -> {
                    sb.append("PI|").append(it.getSlipId()).append('|').append(it.getLineNo())
                            .append('|').append(it.getProductName()).append('|').append(it.getNetWeight())
                            .append('|').append(it.getUnitPrice()).append('|').append(it.getAmount());
                    if (includeTaxEvidence) {
                        sb.append('|').append(it.getUnit())
                                .append('|').append(it.getTaxMaterialClassification())
                                .append('|').append(it.getTaxMaterialClassificationSource())
                                .append('|').append(it.getTaxMaterialOriginalClassification())
                                .append('|').append(it.getTaxMaterialOverrideReason())
                                .append('|').append(it.getTaxMaterialOverriddenBy())
                                .append('|').append(it.getTaxMaterialOverriddenAt());
                    }
                    sb.append('\n');
                });
        data.customers().values().stream()
                .sorted(Comparator.comparing(Customer::getId, nullsFirstLong))
                .forEach(c -> {
                    sb.append("C|").append(c.getId());
                    if (includeTaxEvidence) {
                        sb.append('|').append(c.getAddress())
                                .append('|').append(c.getPaymentTerms())
                                .append('|').append(c.getDefaultPaymentMethod())
                                .append('|').append(c.getClosingDay())
                                .append('|').append(c.getPaymentDay());
                    }
                    sb.append('|').append(c.getInvoiceRegistration());
                    if (includeTaxEvidence) {
                        sb.append('|').append(c.getInvoiceRegistrationStatus())
                                .append('|').append(c.getInvoiceRegistrationVerifiedAt())
                                .append('|').append(c.getInvoiceRegistrationVerificationSource());
                    }
                    sb.append('\n');
                });
        data.shipments().stream()
                .sorted(Comparator.comparing(Shipment::getId, nullsFirstLong))
                .forEach(s -> sb.append("S|").append(s.getId()).append('|').append(s.getStatus())
                        .append('|').append(s.getTotalInclTax()).append('|').append(s.getFinalAmount())
                        .append('|').append(s.getShipmentDate()).append('|').append(s.getCustomerName())
                        .append('|').append(s.getUpdatedAt()).append('|').append(s.getSlipId()).append('\n'));
        data.saleSlipsById().values().stream()
                .sorted(Comparator.comparing(Slip::getId, nullsFirstLong))
                .forEach(s -> sb.append("SP|").append(s.getId()).append('|').append(s.getSlipNo())
                        .append('|').append(s.getStatus()).append('|').append(s.getSaleConfirmedAt())
                        .append('|').append(s.getTaxRate()).append('\n'));
        data.shipmentItems().values().stream().flatMap(List::stream)
                .sorted(Comparator.comparing(ShipmentItem::getShipmentId, nullsFirstLong)
                        .thenComparing(ShipmentItem::getLineNo, nullsFirstInt))
                .forEach(it -> sb.append("SI|").append(it.getShipmentId()).append('|').append(it.getLineNo())
                        .append('|').append(it.getProductName()).append('|').append(it.getTareWeight())
                        .append('|').append(it.getGrossWeight()).append('|').append(it.getNetWeight())
                        .append('|').append(it.getFinalWeight()).append('|').append(it.getAgreedUnitPrice())
                        .append('|').append(it.getFinalUnitPrice()).append('\n'));
        data.shipments().stream().filter(sh -> data.shipmentItems().getOrDefault(sh.getId(), List.of())
                        .stream().anyMatch(it -> PriceTaxMode.inclusive(it.getPriceTaxMode())))
                .sorted(Comparator.comparing(Shipment::getId, nullsFirstLong))
                .forEach(sh -> sb.append("SITR|").append(sh.getId()).append('|').append(sh.getTaxRate()).append('\n'));
        data.shipmentItems().values().stream().flatMap(List::stream)
                .filter(it -> PriceTaxMode.inclusive(it.getPriceTaxMode()))
                .sorted(Comparator.comparing(ShipmentItem::getShipmentId, nullsFirstLong)
                        .thenComparing(ShipmentItem::getLineNo, nullsFirstInt))
                .forEach(it -> sb.append("SIT|").append(it.getShipmentId()).append('|')
                        .append(it.getLineNo()).append("|INCL\n"));
        // kg は従来のCSVバイトと同じなのでハッシュ文字列も変えない。非kg/不明だけを加え、
        // 新しい出力が実際に変わる月だけ既存レポートを stale と判定する。
        data.shipments().stream().filter(s -> !"voided".equals(s.getStatus())).forEach(sh ->
                data.shipmentItems().getOrDefault(sh.getId(), List.of()).stream()
                        .sorted(Comparator.comparing(ShipmentItem::getLineNo, nullsFirstInt))
                        .forEach(it -> {
                            String unit = resolveSalesUnit(sh, it, data.saleSlipItems());
                            if (!"kg".equals(unit)) {
                                sb.append("SIU|").append(sh.getId()).append('|').append(it.getLineNo())
                                        .append('|').append(unit).append('\n');
                            }
                        }));
        // 売上記録の第 13 列（車両番号）と空車重量は<b>元伝票</b>から読む。元伝票の車号・空車を後から直すと CSV が変わるのに、
        // 出荷側の値だけ見ていたのでは「内容が変わった」が響かない（A 指摘 2026-10-10）。空・差が無いときは行を足さない＝
        // 出力が変わらない月の既存レポートを stale にしない。旧 3 ファイル版（includeTaxEvidence=false）は触らない。
        if (includeTaxEvidence) {
            // 証跡 CSV の住所は台帳の凍結値が先。主档と違う伝票だけ行を足す（出力が変わらない月の既存レポートを stale にしない）
            Map<Long, TaxReportCustomerColumns.LedgerSnapshot> ledger = ledgerSnapshots(data);
            data.settledPurchases().stream()
                    .sorted(Comparator.comparing(Slip::getId, nullsFirstLong))
                    .forEach(s -> {
                        Customer c = s.getCustomerId() == null ? null : data.customers().get(s.getCustomerId());
                        String master = TaxReportCustomerColumns.addressOf(null, c == null ? null : c.getAddress());
                        String printed = TaxReportCustomerColumns.addressOf(ledger.get(s.getId()), master);
                        if (!printed.equals(master)) sb.append("LA|").append(s.getId()).append('|').append(printed).append('\n');
                    });
            data.shipments().stream().filter(s -> !"voided".equals(s.getStatus()))
                    .sorted(Comparator.comparing(Shipment::getId, nullsFirstLong))
                    .forEach(sh -> {
                        String plate = salePlateNo(sh, data.saleSlipsById());
                        if (!plate.isEmpty()) sb.append("SPL|").append(sh.getId()).append('|').append(plate).append('\n');
                        data.shipmentItems().getOrDefault(sh.getId(), List.of()).stream()
                                .sorted(Comparator.comparing(ShipmentItem::getLineNo, nullsFirstInt))
                                .forEach(it -> {
                                    SlipItem src = sourceSlipItem(sh, it, data.saleSlipItems());
                                    if (src != null && src.getEmptyWeight() != null
                                            && (it.getTareWeight() == null || src.getEmptyWeight().compareTo(it.getTareWeight()) != 0)) {
                                        sb.append("SET|").append(sh.getId()).append('|').append(it.getLineNo())
                                                .append('|').append(src.getEmptyWeight().stripTrailingZeros().toPlainString()).append('\n');
                                    }
                                });
                    });
        }
        data.expenses().stream()
                .sorted(Comparator.comparing(CashExpense::getId, nullsFirstLong))
                .forEach(e -> sb.append("E|").append(e.getId()).append('|').append(e.getAmount())
                        .append('|').append(e.getCategoryName()).append('|').append(e.getExpenseDate())
                        .append('|').append(e.getExpenseTime()).append('|').append(e.getCreatedAt())
                        .append('|').append(e.getAccountId()).append('\n'));
        // EXPENSE_FUND は経費CSVの全フィールドを固定する。
        data.deposits().stream()
                .filter(TaxReportService::isExpenseLedgerDeposit)
                .sorted(Comparator.comparing(CashDeposit::getId, nullsFirstLong))
                .forEach(d -> sb.append("D|").append(d.getId()).append('|').append(d.getAmount())
                        .append('|').append(d.getDepositDate()).append('|').append(d.getDepositTime())
                        .append('|').append(d.getDepositType()).append('|').append(d.getCreatedAt())
                        .append('\n'));
        // 仕入用補充は経費CSVには載らないが、登録日/時刻が検査8/9の警告へ影響する。
        // 金額・入力時刻は警告へ影響しないため含めず、従来のCSV口径も変えない。
        data.deposits().stream()
                .filter(d -> !isExpenseLedgerDeposit(d))
                .sorted(Comparator.comparing(CashDeposit::getId, nullsFirstLong))
                .forEach(d -> sb.append("DW|").append(d.getId())
                        .append('|').append(d.getDepositDate())
                        .append('|').append(d.getDepositType())
                        .append('|').append(d.getCreatedAt()).append('\n'));
        data.closes().stream()
                .sorted(Comparator.comparing(DailyCashCount::getCountDate,
                                Comparator.nullsFirst(Comparator.naturalOrder()))
                        .thenComparing(DailyCashCount::getId, nullsFirstLong))
                .forEach(c -> appendDailyClose(sb, "DC", c));
        appendDailyClose(sb, "PDC", data.previousClose());
        data.futureYearPurchaseAnomalies().stream()
                .sorted(Comparator.comparing(Slip::getId, nullsFirstLong))
                .forEach(s -> sb.append("AP|").append(s.getId()).append('|').append(s.getSlipNo())
                        .append('|').append(s.getTransactionDate()).append('|').append(s.getCreatedAt())
                        .append('|').append(s.getStatus()).append('\n'));
        data.futureYearShipmentAnomalies().stream()
                .sorted(Comparator.comparing(Shipment::getId, nullsFirstLong))
                .forEach(s -> sb.append("AS|").append(s.getId()).append('|').append(s.getShipmentDate())
                        .append('|').append(s.getCreatedAt()).append('|').append(s.getStatus()).append('\n'));
        data.salesWithoutShipment().stream()
                .sorted(Comparator.comparing(Slip::getId, nullsFirstLong))
                .forEach(s -> sb.append("SW|").append(s.getId()).append('|').append(s.getSlipNo())
                        .append('|').append(s.getTransactionDate()).append('|').append(s.getTotalAmount())
                        .append('|').append(s.getStatus()).append('\n'));
        data.unpaidPayables().stream()
                .sorted(Comparator.comparing(PurchasePayable::getId, nullsFirstLong))
                .forEach(p -> sb.append("UP|").append(p.getId()).append('|').append(p.getSlipId())
                        .append('|').append(p.getAmount()).append('|').append(p.getPaidAmount())
                        .append('|').append(p.getStatus()).append('|')
                        .append(data.unpaidSlipNos().get(p.getSlipId())).append('\n'));
        return sb.toString();
    }

    private static void appendDailyClose(StringBuilder out, String prefix, DailyCashCount close) {
        if (close == null) {
            out.append(prefix).append("|null\n");
            return;
        }
        out.append(prefix).append('|').append(close.getId()).append('|').append(close.getCountDate())
                .append('|').append(close.getOpeningBalance()).append('|').append(close.getCountedTotal())
                .append('|').append(close.getClosedAt()).append('\n');
    }

    private static String sha256Hex(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 が利用できません", e);
        }
    }

    // ================================================================
    // プリフライト（16検査）
    // ================================================================

    /**
     * ドキュメント化された10検査に、CSV区切り文字安全性（11）、
     * 売上取りこぼし（12）、下書き売上除外（13）、未払買掛（14）、対象月が空（15）、
     * 仕入先の住所が空（16）、銅を含む仕入で住所が空（17）を加え、
     * 本スキーマへ忠実にマッピングして実行する。
     * 重大データ異常（2,3,4,5,11,15）= ERROR（生成ブロック）、
     * プロセス/整合性（1,6,7,8,9,10,12,13,14,16,17）= WARNING（force で生成可）。
     * 🔴 <b>16・17 は絶対に ERROR にしない</b> —— 住所が空であること自体は違法ではなく
     *（経過措置で差し引けば筋は通る）、ここで止めると「月次が出せない」という別の事故になる。
     */
    List<CheckItem> runChecks(MonthData data) {
        LocalDateTime from = LocalDate.of(data.year(), data.month(), 1).atStartOfDay();
        LocalDateTime to = from.plusMonths(1);
        LocalDateTime now = JstBusinessDate.now();
        List<CheckItem> checks = new ArrayList<>();

        // 明細由来の検出（検査5/11）を親伝票の番号へ解決するための索引
        Map<Long, Integer> slipNoById = new HashMap<>();
        for (Slip s : data.purchases()) {
            if (s.getId() != null && s.getSlipNo() != null) {
                slipNoById.put(s.getId(), s.getSlipNo());
            }
        }

        // 1. 売上日付が対象月内か（WARNING）
        //    マッピング: shipments.shipment_date ∈ [月初, 翌月初)。DB取得が半開区間の
        //    ため通常0件だが、エクスポート行集合そのものを最終検証する安全網
        long c1 = data.activeShipments().stream()
                .filter(s -> s.getShipmentDate().isBefore(from) || !s.getShipmentDate().isBefore(to))
                .count();
        checks.add(check("SALE_DATE_SCOPE", "WARNING",
                "売上（出荷）日付が対象月の範囲外の行", c1));

        // 2. 異常年・未来日付（ERROR — 実物サンプルの 2027年6月2日 型を検出）
        //    マッピング: 対象月と同じ月で年が未来の伝票/出荷のうち、対象期間の
        //    周辺（対象月初から2ヶ月未満）に作成された行（=年の誤入力typo）＋
        //    現在時刻より未来の対象月内行。
        //    対象期間の締め後に作成された行は翌年の正当な業務データであり
        //    異常ではない（SQL側で除外済み。ここでは同じ境界を防御的に再判定する。
        //    created_at 不明(null)は安全側=異常扱い）
        List<Slip> typoSlips = data.futureYearPurchaseAnomalies();
        long anomalies = typoSlips.size()
                + data.futureYearShipmentAnomalies().size();
        List<Slip> futureSlips = data.activePurchases().stream()
                .filter(s -> s.getTransactionDate().isAfter(now)).toList();
        long futureInMonth = futureSlips.size()
                + data.activeShipments().stream()
                .filter(s -> s.getShipmentDate().isAfter(now)).count();
        checks.add(check("ANOMALOUS_DATE", "ERROR",
                "異常年（対象月と同月・未来年）または未来日付のデータ", anomalies + futureInMonth,
                slipNoSamples(typoSlips, futureSlips)));

        // 3. 金額ゼロ/NULL（ERROR）
        //    マッピング: 仕入=slips.total_amount、売上=明細単価 COALESCE(final,agreed)
        //    に加え、生成器と同一計算経路の正味重量・金額計（重量未確定の出荷が
        //    「0.0 円」行として通過するのを防ぐ）、経費/入金=amount
        // 🔴 CSV に載る仕入（印刷済み＝settled）だけを見る。下書き(SAVED)は CSV に入らないのに、金額0・客名なし・品名なしが
        //    普通なので、ここで数えると月内に下書きが 1 枚残っただけで ERROR になり、月次が生成できない（2026-10-09 審査）。
        //    下書きは検査6「未記帳」が名指しする。金額NULLは壊れたデータなので ERROR のまま。
        //    金額が 0 以下の<b>印刷済み</b>伝票は WARNING（大王 2026-10-09: 警告して通す。CSV は負数も表せる）。
        List<Slip> settledPurchases = data.settledPurchases();
        List<Slip> zeroAmountSlips = settledPurchases.stream()
                .filter(s -> s.getTotalAmount() == null).toList();
        List<Slip> nonPositiveSlips = settledPurchases.stream()
                .filter(s -> s.getTotalAmount() != null && s.getTotalAmount().compareTo(BigDecimal.ZERO) <= 0).toList();
        long c3 = zeroAmountSlips.size();
        for (Shipment s : data.activeShipments()) {
            BigDecimal rate = resolveShipmentTaxRate(s, data.saleSlipTaxRates());
            boolean legacyInclusive = isLegacyInclusiveDerivedSale(s, data.saleSlipsById());
            c3 += data.shipmentItems().getOrDefault(s.getId(), List.of()).stream()
                    .filter(it -> {
                        BigDecimal p = coalesce(it.getFinalUnitPrice(), it.getAgreedUnitPrice());
                        return p == null || p.compareTo(BigDecimal.ZERO) <= 0
                                || computeSalesNetKg(it) <= 0
                                || computeSalesLineAmount(it, rate, legacyInclusive) <= 0;
                    }).count();
        }
        c3 += data.expenses().stream()
                .filter(e -> e.getAmount() == null || e.getAmount().compareTo(BigDecimal.ZERO) <= 0).count();
        c3 += data.deposits().stream()
                .filter(TaxReportService::isExpenseLedgerDeposit)
                .filter(d -> d.getAmount() == null || d.getAmount().compareTo(BigDecimal.ZERO) <= 0).count();
        checks.add(check("ZERO_AMOUNT", "ERROR", "金額がゼロまたは未設定のデータ", c3,
                slipNoSamples(zeroAmountSlips)));
        checks.add(check("NONPOSITIVE_PURCHASE", "WARNING",
                "印刷済みで金額が 0 円以下の仕入伝票（そのまま出力します）", nonPositiveSlips.size(),
                slipNoSamples(nonPositiveSlips)));

        // 4. 顧客名空（ERROR）: 仕入伝票・出荷の customer_name
        List<Slip> noCustomerSlips = settledPurchases.stream()
                .filter(s -> s.getCustomerName() == null || s.getCustomerName().isBlank()).toList();
        long c4 = noCustomerSlips.size()
                + data.activeShipments().stream()
                .filter(s -> s.getCustomerName() == null || s.getCustomerName().isBlank()).count();
        checks.add(check("EMPTY_CUSTOMER", "ERROR", "顧客名（仕入先/得意先）が空のデータ", c4,
                slipNoSamples(noCustomerSlips)));

        // 5. 品目名空（ERROR）: slip_items / shipment_items の product_name
        Set<Long> settledPurchaseIds = new HashSet<>();
        settledPurchases.forEach(sp -> { if (sp.getId() != null) settledPurchaseIds.add(sp.getId()); });
        List<SlipItem> noProductItems = data.slipItems().values().stream().flatMap(List::stream)
                .filter(it -> settledPurchaseIds.contains(it.getSlipId()))
                .filter(it -> it.getProductName() == null || it.getProductName().isBlank()).toList();
        long c5 = noProductItems.size()
                + data.shipmentItems().values().stream().flatMap(List::stream)
                .filter(it -> it.getProductName() == null || it.getProductName().isBlank()).count();
        Set<Integer> samples5 = new LinkedHashSet<>();
        noProductItems.forEach(it -> addSlipNoSample(samples5, slipNoById.get(it.getSlipId())));
        checks.add(check("EMPTY_PRODUCT", "ERROR", "品目名が空の明細", c5, samples5));

        // 6. 出納帳連続性（WARNING）: 対象月のPURCHASE伝票で未記帳（LEDGER_CONFIRMED以外）
        List<Slip> unconfirmedSlips = data.activePurchases().stream()
                .filter(s -> !"LEDGER_CONFIRMED".equals(s.getStatus())).toList();
        checks.add(check("LEDGER_UNCONFIRMED", "WARNING",
                "出納帳へ未記入の仕入伝票", unconfirmedSlips.size(),
                slipNoSamples(unconfirmedSlips)));

        // 7. 小口現金残高の継続性（WARNING）:
        //    各日次締めの opening_balance = 直前の締めの counted_total と一致するか
        long c7 = 0;
        List<DailyCashCount> closes = data.closes();
        for (int i = 0; i < closes.size(); i++) {
            DailyCashCount cur = closes.get(i);
            BigDecimal expected;
            if (i == 0) {
                DailyCashCount prev = data.previousClose();
                expected = (prev == null || prev.getCountedTotal() == null)
                        ? BigDecimal.ZERO : prev.getCountedTotal();
            } else {
                DailyCashCount prev = closes.get(i - 1);
                expected = prev.getCountedTotal() == null ? BigDecimal.ZERO : prev.getCountedTotal();
            }
            BigDecimal opening = cur.getOpeningBalance() == null ? BigDecimal.ZERO : cur.getOpeningBalance();
            if (opening.compareTo(expected) != 0) {
                c7++;
            }
        }
        checks.add(check("CASH_CONTINUITY", "WARNING",
                "日次締めの前日繰越が直前の締め残高と不一致", c7));

        // 8. 締め後のデータ変更（WARNING）:
        //    slips には updated_at が無いため、ライフサイクル時刻
        //    （printed_at/ledger_confirmed_at/cancelled_at）と
        //    入金/経費の created_at を、その日の締め closed_at と比較する
        Map<LocalDate, LocalDateTime> closedAt = new HashMap<>();
        for (DailyCashCount c : closes) {
            if (c.getClosedAt() != null) {
                closedAt.put(c.getCountDate(), c.getClosedAt());
            }
        }
        long c8 = 0;
        Set<Integer> samples8 = new LinkedHashSet<>();
        for (Slip s : data.purchases()) {
            LocalDateTime closed = closedAt.get(s.getTransactionDate().toLocalDate());
            if (closed == null) {
                continue;
            }
            LocalDateTime latest = maxOf(s.getPrintedAt(), s.getLedgerConfirmedAt(), s.getCancelledAt());
            if (latest != null && latest.isAfter(closed)) {
                c8++;
                addSlipNoSample(samples8, s.getSlipNo());
            }
        }
        for (CashDeposit d : data.deposits()) {
            LocalDateTime closed = closedAt.get(d.getDepositDate());
            if (closed != null && d.getCreatedAt() != null && d.getCreatedAt().isAfter(closed)) {
                c8++;
            }
        }
        for (CashExpense e : data.expenses()) {
            LocalDateTime closed = closedAt.get(e.getExpenseDate());
            if (closed != null && e.getCreatedAt() != null && e.getCreatedAt().isAfter(closed)) {
                c8++;
            }
        }
        checks.add(check("MODIFIED_AFTER_CLOSE", "WARNING",
                "日次締め後に変更されたデータ（伝票印刷/出納帳記入/作廃・入金/経費登録）", c8, samples8));

        // 9. 未締め営業日（WARNING）: 仕入/入金/経費が存在する日で日次締めが無い日
        checks.add(check("MISSING_DAILY_CLOSE", "WARNING",
                "取引があるのに日次締めが無い営業日", countDaysWithoutClose(data)));

        // 10. 未分類経費（WARNING）: 受控科目（account_id）が未設定
        //     V11/F4 で口径を変更。旧口径は自由記述の category_id/category_name の
        //     有無を見ていたが、それは「何か書いてあるか」でしかなく、税理士側の
        //     名寄せ作業を一切減らさなかった。受控科目に落ちているかどうかが
        //     本当の未分類判定なので、そちらへ寄せる。
        //     ※ WARNING のまま（未分類でも提出は止めない）。
        //     ※ CSV出力には影響しない — 摘要は従来どおり原文をそのまま出力する。
        long c10 = data.expenses().stream()
                .filter(e -> e.getAccountId() == null).count();
        checks.add(check("UNCLASSIFIED_EXPENSE", "WARNING", "受控科目が未分類の経費", c10));

        // 10b. 科目名を通行の勘定科目名に直して出す件数（WARNING・止めない）。報告ページで「どう変わったか」が見える
        Map<String, Long> renamed = data.expenses().stream()
                .filter(e -> TaxExpenseAccountNames.isRenamed(e.getCategoryName()))
                .collect(Collectors.groupingBy(e -> e.getCategoryName().strip() + "→"
                        + TaxExpenseAccountNames.forCsv(e.getCategoryName()), LinkedHashMap::new, Collectors.counting()));
        checks.add(check("EXPENSE_NAME_MAPPED", "WARNING",
                renamed.isEmpty() ? "経費の科目名を通行の勘定科目名に直して出力した件数"
                        : "経費の科目名を通行の勘定科目名に直して出力: "
                          + renamed.entrySet().stream().map(en -> en.getKey() + " " + en.getValue() + "件")
                                .collect(Collectors.joining("、")),
                renamed.values().stream().mapToLong(Long::longValue).sum()));

        // 11. CSV区切り文字安全性（ERROR）: 3本の提出CSVはクォートなし（実物
        //     フォーマット）のため、出力される自由記述フィールド
        //     （仕入先/得意先名・品目名・経費カテゴリ名）にカンマ・改行・
        //     引用符が混入すると列ずれ/行分裂が黙って起きる。該当行は生成をブロックする
        checks.add(delimiterSafetyCheck(data, slipNoById));

        // 12. 売上の取りこぼし（ERROR）: 対象月に売鉄伝票があるのに派生出荷が無い行
        //     売上記録CSVの行ソースは shipments × shipment_items だけで slips への
        //     フォールバックが無い。派生出荷を持たない売鉄は、伝票が存在していても
        //     申告売上のどこにも現れず、しかも今まで何の警告も出なかった。
        //     実際、本番で生成済みの8レポートは売上記録CSVがヘッダのみ(0行)で、
        //     誰も気づかないまま通っていた（AR チェーン投入前の売鉄 619 枚）。
        //
        //     Web / Excel の入力経路を問わず、申告対象の売上が欠けた報告は生成させない。
        List<Slip> saleWithoutShipment = data.salesWithoutShipment();
        BigDecimal missingSales = saleWithoutShipment.stream()
                .map(Slip::getTotalAmount).filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        checks.add(check("SALE_NOT_IN_REPORT", "ERROR",
                "売鉄伝票があるのに派生出荷が無く、売上記録CSVに載らない行"
                        + "（合計 " + missingSales.setScale(0, RoundingMode.HALF_UP).toPlainString() + " 円）",
                saleWithoutShipment.size(), slipNoSamples(saleWithoutShipment)));

        // 13. 下書きの売鉄が売上記録CSVから外れている（WARNING）
        //      検査12 は「派生出荷が**無い**売鉄」を見るので、「派生出荷は**ある**が
        //      母伝票が下書き」は拾えない。settledShipments() で CSV から外した分が
        //      **誰にも知らされずに消える**のを防ぐのがこの検査の仕事。
        //
        //      2026-08-14 実測: 伝票 90015（SALE・SAVED・東光金属・¥11,519,274）が
        //      保存の瞬間に awaiting_payment の派生出荷を生み、8月の対象出荷 7 件の
        //      1 件として売上記録CSVに載っていた。金額として月の売上を大きく歪める。
        //
        //      WARNING に留めるのは、下書きのまま月をまたぐ運用が有り得るため。
        //      「消えた」ではなく「まだ確定していないので載せていない」が正しい読み方で、
        //      伝票を印刷（＝取引成立）すれば次の生成から自動で載る。
        List<Shipment> draftSales = data.draftDerivedShipments();
        BigDecimal draftSalesTotal = draftSales.stream()
                .map(Shipment::getFinalAmount).filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        checks.add(check("DRAFT_SALE_EXCLUDED", "WARNING",
                "母伝票が未計上のため売上記録CSVに載せていない出荷"
                        + "（合計 " + draftSalesTotal.setScale(0, RoundingMode.HALF_UP).toPlainString() + " 円）"
                        + " — 確定させるなら伝票を売鉄記録へ記入してから再生成を",
                draftSales.size(),
                slipNoSamples(draftSales.stream()
                        .map(sh -> data.saleSlipsById().get(sh.getSlipId()))
                        .filter(Objects::nonNull).toList())));

        // 14. 未払の買掛金（大王の指摘 2026-08-08）
        //     「仕入報告を生成するとき、未払の注文があったら必ず見つけて知らせてほしい」。
        //     運用としては全部決済してから生成しているので何年も起きていないが、
        //     **起きた回に誰も思い出さない**種類の事故なので、生成の直前に機械が数える。
        //     WARNING に留めるのは、月末締めの直後など「まだ払っていなくて当然」の
        //     タイミングでも生成したい場面があるため（force で通せる）。
        List<PurchasePayable> unpaid = data.unpaidPayables();
        BigDecimal unpaidTotal = unpaid.stream()
                .map(p -> {
                    BigDecimal amt = p.getAmount() == null ? BigDecimal.ZERO : p.getAmount();
                    BigDecimal paid = p.getPaidAmount() == null ? BigDecimal.ZERO : p.getPaidAmount();
                    return amt.subtract(paid);
                })
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        checks.add(check("UNPAID_PAYABLE", "WARNING",
                "支払が済んでいない月結・振込の仕入伝票"
                        + "（残額 " + unpaidTotal.setScale(0, RoundingMode.HALF_UP).toPlainString() + " 円）"
                        + " — 全部払ってから生成する運用なら、先に買掛金で消込を",
                unpaid.size(), unpaidSlipNoSamples(data)));

        // 15. 対象月のデータが1件も無い（ERROR）
        //     検査 1〜14 はすべて「異常の<b>件数</b>」を数える設計なので、ソースが空だと
        //     全部 0 件 ＝ 14/14 緑 ＝ canGenerate=true になる。そこで生成すると
        //     <b>見出し行だけの CSV が「問題なし」の顔で出来上がり、そのまま税理士へ送れる</b>。
        //     2026-09-01 に取引履歴を archive スキーマへ退避した後、税理士報告の画面が
        //     既定で開く「前月」がまさにこの状態になることを本番実測で確認した
        //     （8月: 伝票 2,204 枚・4.99 億円が archive 側にあり public は空）。
        //     「異常が無い」と「数える対象がそもそも無い」は別物なので、ここで明示的に落とす。
        //     本当に取引ゼロの月（開業前など）は force で通せる。
        long activeCount = data.activePurchases().size()
                + data.activeShipments().size()
                + data.expenses().size()
                + data.deposits().size();
        checks.add(check("EMPTY_MONTH", "ERROR",
                "対象月のデータが1件もありません（仕入・売上・経費・入金がすべて0件）"
                        + " — 履歴をアーカイブへ移した月を開いていないか確認してください。"
                        + "このまま生成すると、中身が見出し行だけの CSV になります",
                activeCount == 0 ? 1 : 0));

        // 16. 仕入先の住所が空（WARNING・裁定 11-2）
        //     帳簿要件（問110）は氏名<b>と</b>住所。住所が空のまま出すと、税務調査で
        //     その 1 枚ずつを説明することになる。🔴 <b>絶対に ERROR にしない</b> ——
        //     住所が無いこと自体は違法ではなく（経過措置で差し引けば筋は通る）、
        //     ここで生成を止めると「月次が出せない」という別の事故になる（裁定 §0.0）。
        //     住所の有無は証跡 CSV と同じ口径（台帳の凍結値が先・空なら主档）で見る
        Map<Long, TaxReportCustomerColumns.LedgerSnapshot> addressLedger = ledgerSnapshots(data);
        List<Integer> missingAddressSamples = new ArrayList<>();
        long missingAddress = 0;
        for (Slip slip : data.settledPurchases()) {
            Customer c = slip.getCustomerId() == null ? null : data.customers().get(slip.getCustomerId());
            if (!TaxReportCustomerColumns.addressOf(addressLedger.get(slip.getId()),
                    c == null ? null : c.getAddress()).isEmpty()) continue;
            missingAddress++;
            if (slip.getSlipNo() != null) missingAddressSamples.add(slip.getSlipNo());
        }
        checks.add(check("SUPPLIER_ADDRESS_MISSING", "WARNING",
                "仕入先の住所が空の伝票 — 帳簿要件は氏名と住所の両方です"
                        + "（経過措置で差し引いた分は「経過措置適用一覧」に載っています）",
                missingAddress, missingAddressSamples));

        // 17. 銅を含む仕入で相手方の住所が空（WARNING・裁定 11-2）
        //     金属盗対策法（2026-09-01 施行）の本人確認は<b>銅で特に厳しい</b>。
        //     16 の部分集合だが、こちらは「法律が名指ししている取引」なので単独で数える
        //     —— 全体の件数に紛れると、いちばん説明の要る分がどれか分からなくなる。
        //     登録番号を持つ相手は事業者として素性が分かっているので外す。
        List<Integer> copperSamples = new ArrayList<>();
        long copperMissingAddress = 0;
        for (Slip slip : data.settledPurchases()) {
            if (slip.getTransactionDate() == null) continue;
            LocalDate day = slip.getTransactionDate().toLocalDate();
            if (day.isBefore(SPECIAL_METAL_EFFECTIVE_DATE)) continue;
            Customer c = slip.getCustomerId() == null ? null : data.customers().get(slip.getCustomerId());
            if (c != null && c.getInvoiceRegistration() != null && !c.getInvoiceRegistration().isBlank()) continue;
            if (!TaxReportCustomerColumns.addressOf(addressLedger.get(slip.getId()),
                    c == null ? null : c.getAddress()).isEmpty()) continue;
            boolean copper = data.slipItems().getOrDefault(slip.getId(), List.of()).stream()
                    .anyMatch(it -> "COPPER_BASED".equals(it.getTaxMaterialClassification()));
            if (!copper) continue;
            copperMissingAddress++;
            if (slip.getSlipNo() != null) copperSamples.add(slip.getSlipNo());
        }
        checks.add(check("COPPER_SUPPLIER_ADDRESS_MISSING", "WARNING",
                "銅を含む仕入で相手方の住所が空の伝票（2026-09-01 以降・登録番号なし）"
                        + " — 金属盗対策法の本人確認が特に厳しい取引です",
                copperMissingAddress, copperSamples));

        // 18. 税務材質区分が未確認の品名（WARNING・裁定 207）。生成も開単も止めない。
        //     伝票の快照ではなく品目マスタを数える: 快照は後から変わらないので、確認しても 0 に届かなくなる。
        List<Product> unconfirmed = data.taxMaterialUnconfirmed();
        checks.add(check("TAX_MATERIAL_UNCONFIRMED", "WARNING",
                taxMaterialUnconfirmedMessage(unconfirmed), unconfirmed.size()));

        // 19. 前の版を作った後に直した売鉄伝票（WARNING・裁定 261・売鉄記録 第 3 便 B）。
        //     止めない: 直すのは正しい仕事で、ここは「前に渡した数字と変わっている」を言い、作成のとき訂正理由を書いてもらうだけ。
        //     まだ 1 度も作っていない月は 0（比べる版が無い）。
        MonthlyTaxReport previous = reportMapper.findLatestByYearMonth(formatYearMonth(data.year(), data.month()));
        List<Integer> correctedSales = previous == null || previous.getGeneratedAt() == null ? List.of()
                : Objects.requireNonNullElse(
                        reportMapper.findSaleSlipNosChangedAfter(from, to, previous.getGeneratedAt()), List.<Integer>of());
        checks.add(check(SALE_CORRECTED_AFTER_REPORT, "WARNING",
                correctedSales.isEmpty() ? "前の版を作った後に直した売鉄伝票"
                        : "第 " + previous.getVersion() + " 版を作った後に直した売鉄伝票（作成するとき訂正理由を書きます）",
                correctedSales.size(), correctedSales));

        return checks;
    }

    private static String taxMaterialUnconfirmedMessage(List<Product> unconfirmed) {
        String base = "税務材質区分が未確認の品名（品目の既定が未分類）";
        if (unconfirmed.isEmpty()) {
            return base;
        }
        String names = unconfirmed.stream().limit(MAX_UNCONFIRMED_NAMES_IN_MESSAGE)
                .map(Product::getName).collect(Collectors.joining("、"));
        int rest = unconfirmed.size() - MAX_UNCONFIRMED_NAMES_IN_MESSAGE;
        return base + ": " + names + (rest > 0 ? " ほか " + rest + " 件" : "");
    }

    // ====================================================================
    //  預検12の実行体: 派生出荷の補完（ADMIN 画面のボタンから呼ばれる）
    // ====================================================================

    /** 作廃済み派生出荷を持つ伝票に立てる印。ここに出荷番号は入らない（作れていないので） */
    static final String BACKFILL_BLOCKED_LABEL = "作廃済み出荷あり・要手動対応";

    /**
     * 補完対象/結果の 1 行。result は dryRun 時「対象」、実行時は作成した出荷番号。
     * blocked=true の行は<b>補完できていない</b>（result に理由が入る）— 件数にも金額にも数えない。
     */
    public record BackfillShipmentRow(Long slipId, Integer slipNo, String transactionDate,
                                      String customerName, BigDecimal totalAmount,
                                      String paymentMethod, String result, boolean blocked) {}

    /**
     * count / totalAmount は<b>補完できた（できる）分だけ</b>。
     * blockedCount / blockedAmount は人手が要る分で、両者は排他（合計が rows.size()）。
     */
    public record BackfillShipmentsResult(boolean dryRun, int count, BigDecimal totalAmount,
                                          int blockedCount, BigDecimal blockedAmount,
                                          List<BackfillShipmentRow> rows) {}

    /**
     * 対象月の「派生出荷を持たない SALE 伝票」（預検12 SALE_NOT_IN_REPORT と同じ口径 =
     * {@link SlipMapper#findSaleSlipsWithoutShipment}）へ
     * {@link ShipmentService#createFromSaleSlip} を冪等に適用する。
     *
     * <p>dryRun=true は列挙のみ（書き込みゼロ）— 画面の確認ダイアログがこの結果を出し、
     * 人が支払方法まで見てから実行する二段構え。</p>
     *
     * <p>作られる出荷は通常経路（伝票保存時）と同語義の awaiting_payment。
     * 現金で受領済みの売りは補完後に売掛金画面での消込が必要になる —
     * それを判断できるよう rows に paymentMethod を載せている。
     * 在庫 OUTBOUND はここでは作らない（本番在庫は休眠 0 行、売上記録CSVにも不要）。</p>
     *
     * <p>createFromSaleSlip は savepoint（NESTED）なので 1 件ずつ独立に巻き戻る —
     * 途中で失敗した 1 件は「作成失敗」として返し、成功済みの分は残る。再実行は冪等に続きだけを埋める。
     * （2026-09-25 までは REQUIRES_NEW で 1 件ずつ別コミットだった。今は全件が 1 回のコミットで確定する）</p>
     *
     * <h2>作廃済み派生出荷は「補完できた」と数えない</h2>
     * <p>検出側の NOT EXISTS は {@code status='voided'} の出荷を「無い」と数えるので、
     * 作廃済み派生出荷しか持たない伝票がここに現れる。ところが
     * {@code createFromSaleSlip} の冪等チェックは status を見ずに作廃行を「既存」として返し、
     * 部分ユニーク索引 {@code uk_shipment_slip_derived}（V6・status 条件なし）も再作成を拒む。
     * 放っておくと「N件補完しました」と出るのに売上記録CSVも預検12も変わらない —
     * 何度押しても同じ、直せているのか判らない偽成功になる。
     * そういう行は {@link #BACKFILL_BLOCKED_LABEL} を立てて件数から外し、人へ返す。</p>
     *
     * @param expectedSlipIds 画面が dryRun で人に見せた伝票 ID 集合。
     *        非 null かつ実行（dryRun=false）のとき、現在の対象集合と<b>完全一致</b>しなければ
     *        1 件も書かずに {@link IllegalStateException}（=409）で返す。
     *        後端は実行時に集合を引き直すので、別窓の作業や月の取り違えで
     *        「誰も一覧を見ていない伝票」がまとめて売掛金台帳に載るのを防ぐ。
     *        null は確認省略（画面以外の直接呼び出し・従来動作）。
     */
    public BackfillShipmentsResult backfillMissingShipments(int year, int month, boolean dryRun,
                                                           List<Long> expectedSlipIds) {
        validateYearMonth(year, month);
        LocalDate first = LocalDate.of(year, month, 1);
        LocalDateTime from = first.atStartOfDay();
        LocalDateTime to = first.plusMonths(1).atStartOfDay();

        List<Slip> targets = nzList(slipMapper.findSaleSlipsWithoutShipment(from, to));

        if (!dryRun && expectedSlipIds != null) {
            Set<Long> confirmed = new HashSet<>(expectedSlipIds);
            Set<Long> actual = targets.stream().map(Slip::getId)
                    .filter(Objects::nonNull).collect(Collectors.toCollection(HashSet::new));
            if (!confirmed.equals(actual)) {
                throw new IllegalStateException(String.format(
                        "補完対象が確認時から変わりました（確認 %d 件 → 現在 %d 件）。"
                                + "一覧を取り直して内容を確認してから実行してください。",
                        confirmed.size(), actual.size()));
            }
        }

        List<BackfillShipmentRow> rows = new ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;
        BigDecimal blockedTotal = BigDecimal.ZERO;
        int blocked = 0;
        for (Slip s : targets) {
            BigDecimal amount = s.getTotalAmount() != null ? s.getTotalAmount() : BigDecimal.ZERO;
            String result;
            boolean rowBlocked;

            Shipment existing = shipmentService.findDerivedBySlipId(s.getId());
            if (isVoidedShipment(existing)) {
                result = BACKFILL_BLOCKED_LABEL;
                rowBlocked = true;
            } else if (dryRun) {
                result = "対象";
                rowBlocked = false;
            } else {
                // 1 件ずつ savepoint（createFromSaleSlip は NESTED）。失敗はその 1 件だけ巻き戻し、
                // ここで握って「作成失敗」として人へ返す —— 握らずに投げると外側の取引が丸ごと
                // 巻き戻り、成功済みの分まで消える（REQUIRES_NEW だった頃は逐件コミットだった）。
                Shipment created;
                try {
                    created = shipmentService.createFromSaleSlip(s);
                } catch (RuntimeException e) {
                    log.error("派生出荷の補完に失敗: 伝票 No.{} (id={}) — 手動対応へ回します: {}",
                            s.getSlipNo(), s.getId(), e.toString(), e);
                    created = null;
                }
                if (isVoidedShipment(created)) {
                    // 直前の確認をすり抜けた（同時に作廃された等）— 作れていないので成功に数えない
                    result = BACKFILL_BLOCKED_LABEL;
                    rowBlocked = true;
                } else if (created == null || created.getShipmentNo() == null) {
                    result = "作成失敗";
                    rowBlocked = true;
                } else {
                    result = created.getShipmentNo();
                    rowBlocked = false;
                }
            }

            if (rowBlocked) {
                blocked++;
                blockedTotal = blockedTotal.add(amount);
            } else {
                total = total.add(amount);
            }
            rows.add(new BackfillShipmentRow(s.getId(), s.getSlipNo(),
                    s.getTransactionDate() != null ? s.getTransactionDate().toLocalDate().toString() : null,
                    s.getCustomerName(), s.getTotalAmount(), s.getPaymentMethod(), result, rowBlocked));
        }
        if (!dryRun) {
            log.info("派生出荷の補完({}): {} 件 / 合計 {} 円 補完、{} 件 / {} 円 は手動対応 — 預検12の実行体",
                    formatYearMonth(year, month), rows.size() - blocked, total, blocked, blockedTotal);
        }
        return new BackfillShipmentsResult(dryRun, rows.size() - blocked, total, blocked, blockedTotal, rows);
    }

    private static boolean isVoidedShipment(Shipment s) {
        return s != null && "voided".equalsIgnoreCase(s.getStatus());
    }

    /** 検査11: 3本CSVへ出力するフィールドの区切り文字混入検査（検出種別を message に列挙） */
    private static CheckItem delimiterSafetyCheck(MonthData data, Map<Long, Integer> slipNoById) {
        Set<String> kinds = new TreeSet<>();
        Set<Integer> samples = new LinkedHashSet<>();
        long c11 = 0;
        for (Slip s : data.settledPurchases()) {           // 仕入: 摘要の仕入先名
            if (collectUnsafeChars(s.getCustomerName(), kinds)) {
                c11++;
                addSlipNoSample(samples, s.getSlipNo());
            }
        }
        for (List<SlipItem> items : data.slipItems().values()) {   // 仕入: 摘要の品目名
            for (SlipItem it : items) {
                if (collectUnsafeChars(it.getProductName(), kinds)) {
                    c11++;
                    addSlipNoSample(samples, slipNoById.get(it.getSlipId()));
                }
            }
        }
        for (Shipment s : data.activeShipments()) {       // 売上: 得意先名
            if (collectUnsafeChars(s.getCustomerName(), kinds)) {
                c11++;
            }
        }
        for (List<ShipmentItem> items : data.shipmentItems().values()) {  // 売上: 品名
            for (ShipmentItem it : items) {
                if (collectUnsafeChars(it.getProductName(), kinds)) {
                    c11++;
                }
            }
        }
        for (CashExpense e : data.expenses()) {           // 経費: 摘要のカテゴリ名
            if (collectUnsafeChars(e.getCategoryName(), kinds)) {
                c11++;
            }
        }
        String message = "CSV構造を壊す文字を含むデータ（仕入先/得意先名・品目名・経費カテゴリ名）";
        if (!kinds.isEmpty()) {
            message += " 検出: " + String.join("・", kinds);
        }
        return check("DELIMITER_SAFETY", "ERROR", message, c11, samples);
    }

    /** カンマ/改行(CR/LF)/引用符の混入を検査し、検出した種別名を kinds へ追加する */
    private static boolean collectUnsafeChars(String value, Set<String> kinds) {
        if (value == null) {
            return false;
        }
        boolean found = false;
        if (value.indexOf(',') >= 0) {
            kinds.add("カンマ");
            found = true;
        }
        if (value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
            kinds.add("改行");
            found = true;
        }
        if (value.indexOf('"') >= 0) {
            kinds.add("引用符");
            found = true;
        }
        return found;
    }

    /**
     * 検査2の typo 判定境界: 対象月初から2ヶ月未満に作成された行のみ年typo候補。
     * created_at 不明(null)は安全側（候補=true）に倒す。
     */
    private static boolean isCreatedAroundTargetPeriod(LocalDateTime createdAt, LocalDateTime bound) {
        return createdAt == null || createdAt.isBefore(bound);
    }

    int countDaysWithoutClose(MonthData data) {
        Set<LocalDate> businessDays = new TreeSet<>();
        data.activePurchases().forEach(s -> businessDays.add(s.getTransactionDate().toLocalDate()));
        data.deposits().forEach(d -> businessDays.add(d.getDepositDate()));
        data.expenses().forEach(e -> businessDays.add(e.getExpenseDate()));
        Set<LocalDate> closedDays = data.closes().stream()
                .map(DailyCashCount::getCountDate).collect(Collectors.toSet());
        businessDays.removeAll(closedDays);
        return businessDays.size();
    }

    private static LocalDateTime maxOf(LocalDateTime... values) {
        LocalDateTime max = null;
        for (LocalDateTime v : values) {
            if (v != null && (max == null || v.isAfter(max))) {
                max = v;
            }
        }
        return max;
    }

    /** sampleSlipNos の上限（レスポンス肥大の防止 — count は全量のまま） */
    static final int MAX_SAMPLE_SLIP_NOS = 20;
    private static final int MAX_UNCONFIRMED_NAMES_IN_MESSAGE = 5;

    /** 検出した仕入伝票の番号群を遭遇順・重複除去で集める（番号なしはスキップ） */
    @SafeVarargs
    private static Set<Integer> slipNoSamples(List<Slip>... groups) {
        Set<Integer> samples = new LinkedHashSet<>();
        for (List<Slip> group : groups) {
            for (Slip s : group) {
                addSlipNoSample(samples, s.getSlipNo());
            }
        }
        return samples;
    }

    /**
     * 預検14 のサンプル伝票番号。買掛金は伝票 id しか持たないので、入力スナップショットで
     * 固定した id → 伝票番号を使う。
     *
     * <p>空リストのまま {@code selectBatchIds} を呼ぶと {@code IN ()} という壊れた SQL になるので、
     * 先に弾く。件数 0 のときにサンプルが要らないのは自明だが、SQL は自明に落ちる。</p>
     */
    private Set<Integer> unpaidSlipNoSamples(MonthData data) {
        return data.unpaidPayables().stream()
                .map(PurchasePayable::getSlipId)
                .map(data.unpaidSlipNos()::get)
                .filter(Objects::nonNull)
                .limit(MAX_SAMPLE_SLIP_NOS)
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    private static void addSlipNoSample(Set<Integer> samples, Integer slipNo) {
        if (slipNo != null) {
            samples.add(slipNo);
        }
    }

    private static CheckItem check(String code, String severity, String message, long count) {
        return check(code, severity, message, count, Set.of());
    }

    private static CheckItem check(String code, String severity, String message, long count,
                                   Collection<Integer> sampleSlipNos) {
        return CheckItem.builder().code(code).severity(severity)
                .message(message).count((int) count)
                .sampleSlipNos(sampleSlipNos.stream().limit(MAX_SAMPLE_SLIP_NOS).toList())
                .build();
    }

    private static boolean hasBlockingErrors(List<CheckItem> checks) {
        return checks.stream().anyMatch(c -> "ERROR".equals(c.getSeverity()) && c.getCount() > 0);
    }

    private static boolean hasWarnings(List<CheckItem> checks) {
        return checks.stream().anyMatch(c -> "WARNING".equals(c.getSeverity()) && c.getCount() > 0);
    }

    /** 売上欠落だけは force でも通さない。ほかの確認事項は従来どおりレビューへ残す。 */
    private static void requireEverySaleInReport(MonthData data) {
        List<Slip> missing = data.salesWithoutShipment();
        if (missing.isEmpty()) {
            return;
        }
        String samples = slipNoSamples(missing).stream()
                .map(String::valueOf)
                .collect(Collectors.joining(", "));
        throw new IllegalStateException(
                "売上記録CSVに載らない販売伝票が " + missing.size() + " 件あります"
                        + (samples.isBlank() ? "" : "（伝票 No." + samples + "）")
                        + "。派生出荷を補完してから再実行してください");
    }

    private static String codesWithCount(List<CheckItem> checks, String severity) {
        return checks.stream()
                .filter(c -> severity.equals(c.getSeverity()) && c.getCount() > 0)
                .map(c -> c.getCode() + "(" + c.getCount() + ")")
                .collect(Collectors.joining(", "));
    }

    // ================================================================
    // 公開API
    // ================================================================

    @Transactional(readOnly = true)
    public PreflightResponse preflight(int year, int month) {
        // 凍結月の門より先に年月を検める（isArchivedMonth の YearMonth.of は
        // 月 13 で DateTimeException を投げ、400 ではなく 500 になる）
        validateYearMonth(year, month);
        if (isArchivedMonth(year, month)) {
            return PreflightResponse.builder()
                    .checks(List.of(check("ARCHIVED_MONTH", "ERROR",
                            "この月の取引は履歴退避済みです（退避スキーマ側に在ります）。"
                                    + "Web からは生成できません — 保存済みの版を確認して送付してください", 1)))
                    .canGenerate(false)
                    .build();
        }
        MonthData data = loadMonthData(year, month);
        List<CheckItem> checks = runChecks(data);
        return PreflightResponse.builder()
                .checks(checks)
                .canGenerate(!hasBlockingErrors(checks))
                .build();
    }

    public StatusResponse getStatus(int year, int month) {
        // 凍結月の判定より先に年月を検める（理由は preflight と同じ）
        validateYearMonth(year, month);
        boolean archivedMonth = isArchivedMonth(year, month);
        // ⚠️ isArchivedMonth の**後**に問う（照会はあちらが起こす）。
        // 退避の有無を確かめられなかったときは「退避なし」と区別がつかず、
        // 下の CHANGED_AFTER_SENT の書き込みが一過性の失敗で走ってしまう。
        // 一度書くと凍結分岐が generate を塞ぐので、画面からは二度と戻せない。
        boolean archiveUnknown = archiveStateUnknown();
        MonthData data = loadMonthData(year, month);
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport latest = reportMapper.findLatestByYearMonth(yearMonth);

        String status = latest == null ? ST_NOT_STARTED : latest.getStatus();
        boolean contentStale = !archivedMonth && latest != null && !snapshotMatches(latest, data);
        // 送付後の変化検知: SENT のままソースハッシュが変わっていれば CHANGED_AFTER_SENT へ。
        // 凍結月は見ない（public 側が空なので必ず食い違い、永久に CHANGED_AFTER_SENT になる）。
        // 退避の有無が不明のときも書かない（読みの contentStale は従来どおり返す — 画面には出るが固定しない）
        if (!archivedMonth && !archiveUnknown && latest != null && ST_SENT.equals(latest.getStatus())) {
            if (contentStale) {
                latest.setStatus(ST_CHANGED_AFTER_SENT);
                reportMapper.updateById(latest);
                status = ST_CHANGED_AFTER_SENT;
                log.info("税理士月次レポート: 送付後のソースデータ変化を検知 ym={} v{}",
                        yearMonth, latest.getVersion());
            }
        }

        List<FileInfo> files = latest == null ? List.of()
                : nzList(fileMapper.findMetaByReportId(latest.getId())).stream()
                        .map(f -> FileInfo.builder()
                                .fileType(f.getFileType()).fileName(f.getFileName())
                                .byteSize(f.getByteSize()).rowCount(f.getRowCount())
                                .build())
                        .toList();
        MonthlyTaxReportFile zip = latest == null ? null
                : fileMapper.findByReportIdAndType(latest.getId(), "ZIP");
        String currentZipSha256 = zip == null || zip.getContent() == null
                ? null : Sha256.hex(zip.getContent());
        boolean reviewMatches = latest != null
                && latest.getReviewedAt() != null
                && Objects.equals(latest.getReviewedZipSha256(), currentZipSha256);
        boolean reviewedBundleValid = reviewMatches && isReviewedBundleValid(latest);
        boolean canSend = reviewedBundleValid && !contentStale
                && (ST_GENERATED.equals(status) || ST_CORRECTION_GENERATED.equals(status));
        return StatusResponse.builder()
                .yearMonth(yearMonth)
                .status(status)
                .version(latest == null ? 0 : latest.getVersion())
                .generatedAt(latest == null ? null : latest.getGeneratedAt())
                .sentAt(latest == null ? null : latest.getSentAt())
                .reviewedAt(latest == null ? null : latest.getReviewedAt())
                .reviewedBy(latest == null ? null : latest.getReviewedBy())
                .contentStale(contentStale)
                .canSend(canSend)
                .correctionRequired(ST_CHANGED_AFTER_SENT.equals(status))
                .archivedMonth(archivedMonth)
                // 退避が無い環境・照会に失敗した環境では null（前端は表示月からの代用へ倒れる）
                .archiveCutoffDate(archiveSchemaRegistry.cutoffDate().orElse(null))
                .files(files)
                .dataStatus(DataStatus.builder()
                        .purchaseCount(data.settledPurchases().size())
                        .saleCount(data.settledShipments().size())
                        .expenseCount(data.expenses().size())
                        // 経費一覧に実際に載る入金だけを数える（P0-7 と同口径）。
                        // 朝入金を含めると「入金 27件」表示に対し CSV 借方 1 行になり、
                        // 生成器が行を落としたように見える
                        .depositCount((int) data.deposits().stream()
                                .filter(TaxReportService::isExpenseLedgerDeposit).count())
                        .pendingShipmentCount(data.pendingShipments().size())
                        .voidedPurchaseCount(data.voidedPurchases().size())
                        .daysWithoutClose(countDaysWithoutClose(data))
                        .build())
                .build();
    }

    private boolean isReviewedBundleValid(MonthlyTaxReport report) {
        try {
            loadValidatedReviewedBundle(report);
            return true;
        } catch (RuntimeException invalidBundle) {
            log.warn("税理士レビュー済みファイル束が送信不可: reportId={} reason={}",
                    report.getId(), invalidBundle.getMessage());
            return false;
        }
    }

    /**
     * 月次CSV一式を生成する（プリフライトを内部実行）。
     *   - SALE_NOT_IN_REPORT は常にブロック。その他の確認事項はレビューへ残す
     *   - 既存月の再生成はバージョンを +1
     *   - 直前ステータスが SENT/CHANGED_AFTER_SENT/CORRECTION_GENERATED（修正版
     *     フェーズ）の場合は correctionReason 必須（400）+ ファイル名に 修正版v{n}
     */
    public GenerateResponse generate(int year, int month, boolean force,
                                     String correctionReason, String operatorName) {
        validateYearMonth(year, month);
        if (isArchivedMonth(year, month)) {
            throw new IllegalStateException("この月（" + formatYearMonth(year, month)
                    + "）の取引は履歴退避済みです。Web からは生成できません — 保存済みの版を確認して送付してください");
        }
        String yearMonth = formatYearMonth(year, month);
        reportMapper.lockYearMonth(yearMonth);
        // 固定順序: 同月 advisory lock → CSV・警告ソース SHARE lock。
        // 最初のソース読取からレポート/ファイル永続化まで同一事務で保持する。
        reportMapper.lockTaxReportSourceTables();
        MonthData data = loadMonthData(year, month);

        List<CheckItem> checks = runChecks(data);
        requireEverySaleInReport(data);
        // SALE_NOT_IN_REPORT 以外の ERROR/WARNING は従来どおりレビュー画面に保存して示す。
        // 税理士へ送る正式 ZIP は既存3 CSVと仕入税額根拠CSVの4本に固定する。

        MonthlyTaxReport latest = reportMapper.findLatestByYearMonth(yearMonth);
        boolean correctionPhase = latest != null
                && CORRECTION_PHASE_STATUSES.contains(latest.getStatus());
        if (correctionPhase && (correctionReason == null || correctionReason.isBlank())) {
            throw new IllegalArgumentException(
                    "送付済みレポートの修正版生成には修正理由（correctionReason）が必要です");
        }
        // 送付の印が無くても、前の版の後に売鉄伝票を直していれば理由を残す（本番は「作成」止まりで渡している・裁定 261）。
        // 状態とファイル名は変えない（「修正版」の名前は送付済みの月だけ・メールの本文と添付の名前を食い違わせない）
        int correctedSales = checks.stream().filter(c -> SALE_CORRECTED_AFTER_REPORT.equals(c.getCode()))
                .mapToInt(CheckItem::getCount).sum();
        boolean reasonRequired = correctionPhase || correctedSales > 0;
        if (reasonRequired && (correctionReason == null || correctionReason.isBlank())) {
            throw new IllegalArgumentException("前の版を作った後に直した売鉄伝票が " + correctedSales
                    + " 枚あります。訂正理由（correctionReason）を書いてから作成してください");
        }
        int version = latest == null ? 1 : latest.getVersion() + 1;

        String company = resolveCompanyName();
        String base = String.format("%04d%02d_%s", year, month, company);
        String marker = correctionPhase ? "_修正版v" + version : "";

        String purchaseName = base + "_仕入記録" + marker + ".csv";
        String salesName = base + "_売上記録" + marker + ".csv";
        String expenseName = base + "_経費一覧" + marker + ".csv";
        String purchaseTaxEvidenceName = base + "_仕入税額根拠" + marker + ".csv";
        String transitionalReliefName = base + "_経過措置適用一覧" + marker + ".csv";
        String zipName = base + "_税理士提出" + marker + ".zip";
        String pendingName = base + "_待確認出荷一覧" + marker + ".csv";
        String voidedName = base + "_作廃仕入一覧" + marker + ".csv";
        String transferFeeName = base + "_振込手数料一覧" + marker + ".csv";

        // 本番生成: Excel使用範囲アーティファクトなし（末尾空行0・スタブ0・混入なし）
        byte[] purchaseCsv = TaxReportCsvGenerator.generateExtendedPurchaseCsv(buildPurchaseRows(data));
        byte[] salesCsv = TaxReportCsvGenerator.generateSalesCsv(buildSalesRows(data));
        byte[] expenseCsv = TaxReportCsvGenerator.generateExpenseCsv(
                data.expenseOpeningBalance(), buildExpenseRows(data),
                ExpenseArtifacts.production());
        byte[] purchaseTaxEvidenceCsv = TaxReportCsvGenerator.generatePurchaseTaxEvidenceCsv(
                buildPurchaseTaxEvidenceRows(data));
        byte[] transitionalReliefCsv = TaxReportCsvGenerator.generateTransitionalReliefCsv(
                buildTransitionalReliefRows(data));
        byte[] pendingCsv = buildPendingShipmentCsv(data);
        byte[] voidedCsv = buildVoidedPurchaseCsv(data);
        // 振込手数料一覧（裁定 275）は<b>手数料が在る月だけ</b>作る。無い月の ZIP・メール・指紋はこの便の前と 1 バイトも変わらない
        List<TaxReportCsvGenerator.TransferFeeRow> transferFeeRows = buildTransferFeeRows(data);
        byte[] transferFeeCsv = transferFeeRows.isEmpty() ? null
                : TaxReportCsvGenerator.generateTransferFeeCsv(transferFeeRows);
        // ZIP エントリ名は日本語（DB のファイル名・メール本文と完全一致させる）。
        // 2026-07-31 に一度ローマ字化した（CLI の unzip が日本語エントリで空フォルダになる障害）が、
        // 2026-08-03 業主決定で日本語に戻した — メールに書いてある名前と解凍後の名前が
        // 食い違う方が実害が大きい。ZipOutputStream は UTF-8 で EFS フラグを立てるので、
        // macOS の標準解凍（ダブルクリック/Archive Utility/ditto）と Windows 10+ は正しく扱える。
        // CLI の unzip だけは化けるが、その場合は `ditto -x -k` を使う（確認済み）。
        Map<String, byte[]> zipEntries = new LinkedHashMap<>();
        zipEntries.put(purchaseName, purchaseCsv);
        zipEntries.put(salesName, salesCsv);
        zipEntries.put(expenseName, expenseCsv);
        zipEntries.put(purchaseTaxEvidenceName, purchaseTaxEvidenceCsv);
        zipEntries.put(transitionalReliefName, transitionalReliefCsv);
        if (transferFeeCsv != null) {
            zipEntries.put(transferFeeName, transferFeeCsv);
        }
        byte[] zip = buildZip(zipEntries);

        LocalDateTime now = LocalDateTime.now();
        MonthlyTaxReport report = MonthlyTaxReport.builder()
                .yearMonth(yearMonth)
                .version(version)
                .status(correctionPhase ? ST_CORRECTION_GENERATED : ST_GENERATED)
                .generatedAt(now)
                .operatorName(operatorName)
                .correctionReason(reasonRequired ? correctionReason : null)
                .checkResultJson(toJson(new PersistedReviewMetadata(
                        checks, data.settledShipments().size())))
                .sourceSnapshotHash(computeSnapshotHash(data))
                .createdAt(now)
                .build();
        try {
            reportMapper.insert(report);
        } catch (DuplicateKeyException e) {
            // 同時生成の競合: UNIQUE(year_month, version) 衝突。
            // IllegalState → GlobalExceptionHandler が 409 Conflict に写像し、
            // @Transactional によりファイル行はロールバックされる（そもそも未挿入）
            throw new IllegalStateException(
                    "同月のレポートが同時に生成されました。再度お試しください。", e);
        }

        List<FileInfo> files = new ArrayList<>();
        files.add(persistFile(report.getId(), "PURCHASE", purchaseName, purchaseCsv, now));
        files.add(persistFile(report.getId(), "SALES", salesName, salesCsv, now));
        files.add(persistFile(report.getId(), "EXPENSE", expenseName, expenseCsv, now));
        files.add(persistFile(report.getId(), "PURCHASE_TAX_BASIS",
                purchaseTaxEvidenceName, purchaseTaxEvidenceCsv, now));
        files.add(persistFile(report.getId(), "TRANSITIONAL_RELIEF",
                transitionalReliefName, transitionalReliefCsv, now));
        if (transferFeeCsv != null) {
            files.add(persistFile(report.getId(), "TRANSFER_FEE", transferFeeName, transferFeeCsv, now));
        }
        files.add(persistFile(report.getId(), "ZIP", zipName, zip, now));
        files.add(persistFile(report.getId(), "PENDING_OUTBOUND", pendingName, pendingCsv, now));
        files.add(persistFile(report.getId(), "VOIDED_PURCHASE", voidedName, voidedCsv, now));

        log.info("税理士月次レポート生成: ym={} version={} status={} operator={} 仕入{}行/売上{}行/経費{}行",
                yearMonth, version, report.getStatus(), operatorName,
                data.settledPurchases().size(), data.settledShipments().size(),
                data.expenses().size() + data.deposits().size());

        return GenerateResponse.builder()
                .reportId(report.getId())
                .version(version)
                .status(report.getStatus())
                .files(files)
                .checks(checks)
                .build();
    }

    private FileInfo persistFile(Long reportId, String fileType, String fileName,
                                 byte[] content, LocalDateTime now) {
        fileMapper.insert(MonthlyTaxReportFile.builder()
                .reportId(reportId)
                .fileType(fileType)
                .fileName(fileName)
                .content(content)
                .createdAt(now)
                .build());
        return FileInfo.builder().fileType(fileType).fileName(fileName)
                .byteSize((long) content.length)
                .rowCount(csvDataRowCount(fileType, content))
                .build();
    }

    /** 指定版の persisted CSV/ZIP bytes だけを使うレビュー概要。 */
    @Transactional(readOnly = true)
    public ReviewResponse getReview(int year, int month, int version) {
        validateYearMonth(year, month);
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport report = reportMapper.findByYearMonthAndVersion(yearMonth, version);
        if (report == null) {
            throw new ResourceNotFoundException("レポートが見つかりません: " + yearMonth + " v" + version);
        }
        ReviewedBundle bundle = loadValidatedReviewedBundle(report);
        MonthlyTaxReportFile zip = bundle.zip();
        boolean archivedMonth = isArchivedMonth(year, month);
        boolean contentStale = !archivedMonth && !snapshotMatches(report, loadMonthData(year, month));

        LocalDate previousMonth = LocalDate.of(year, month, 1).minusMonths(1);
        MonthlyTaxReport previous = reportMapper.findLatestByYearMonth(
                formatYearMonth(previousMonth.getYear(), previousMonth.getMonthValue()));

        return ReviewResponse.builder()
                .yearMonth(yearMonth)
                .version(report.getVersion())
                .status(report.getStatus())
                .generatedAt(report.getGeneratedAt())
                .reviewedAt(report.getReviewedAt())
                .reviewedBy(report.getReviewedBy())
                .attachmentSha256(Sha256.hex(zip.getContent()))
                .contentStale(contentStale)
                .archivedMonth(archivedMonth)
                .summaries(reviewSummaries(report, bundle))
                .previousMonthSummaries(optionalPreviousMonthSummaries(previous))
                .warnings(parsePersistedWarnings(report.getCheckResultJson()))
                .build();
    }

    /** 前月は比較用の任意情報。旧バイトの欠落・破損は当月レビューを止めない。 */
    private List<TaxReportFrozenFileReviewService.BusinessSummary> optionalPreviousMonthSummaries(
            MonthlyTaxReport previous) {
        if (previous == null) {
            return null;
        }
        try {
            return reviewSummaries(previous, loadValidatedReviewedBundle(previous));
        } catch (ResourceNotFoundException | IllegalStateException unavailable) {
            log.warn("税理士レビューの前月参考を省略: reportId={} reason={}",
                    previous.getId(), unavailable.getMessage());
            return null;
        }
    }

    /** 指定版・指定BLOBの行を検索/ページングする。 */
    @Transactional(readOnly = true)
    public FileRowsResponse getReviewFile(int year, int month, String fileType, int version,
                                          int page, int size, String query) {
        validateYearMonth(year, month);
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport report = reportMapper.findByYearMonthAndVersion(yearMonth, version);
        if (report == null) {
            throw new ResourceNotFoundException("レポートが見つかりません: " + yearMonth + " v" + version);
        }
        String type = fileType == null ? "" : fileType.toUpperCase(Locale.ROOT);
        ReviewedBundle bundle = loadValidatedReviewedBundle(report);
        TaxReportFrozenFileReviewService.ParsedFile parsed = bundle.parsed().get(type);
        if (parsed == null) {
            throw new IllegalArgumentException("レビュー対象外のファイル種別です: " + fileType);
        }
        TaxReportFrozenFileReviewService.Page result = frozenFileReviewService.page(parsed, query, page, size);
        return FileRowsResponse.builder()
                .fileType(type).version(version)
                .headers(result.headers()).columns(result.columns()).rows(result.rows())
                .page(result.page()).size(result.size())
                .totalElements(result.totalElements()).totalPages(result.totalPages())
                .build();
    }

    /** 最新版・ZIP bytes・元データ鮮度をtransaction lock下で再確認してレビューを固定する。 */
    public ReviewConfirmationResponse confirmReview(int year, int month, int version,
                                                     String attachmentSha256, String reviewer) {
        validateYearMonth(year, month);
        if (reviewer == null || reviewer.isBlank()) {
            throw new IllegalArgumentException("確認者を特定できません");
        }
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport latest = lockAndRequireLatest(yearMonth, version);
        if (!ST_GENERATED.equals(latest.getStatus())
                && !ST_CORRECTION_GENERATED.equals(latest.getStatus())) {
            throw new IllegalStateException("現在のステータスではレビュー確認できません: " + latest.getStatus());
        }
        MonthlyTaxReportFile zip = requireReportFile(latest, "ZIP");
        verifyAttachmentDigest(zip, attachmentSha256);
        // lock は同月の生成・確認・送信を直列化するために常に取る。
        // ただし、これが併せて守っていた鮮度検査は凍結月では飛ばす
        // （元データが退避済みで public に無い）— 保存済みの版をそのまま確認する。
        reportMapper.lockTaxReportSourceTables();
        if (!isArchivedMonth(year, month)) {
            MonthData currentData = verifySourceFreshness(latest, year, month);
            requireEverySaleInReport(currentData);
        }
        loadValidatedReviewedBundle(latest);

        LocalDateTime now = LocalDateTime.now();
        String digest = Sha256.hex(zip.getContent());
        latest.setReviewedAt(now);
        latest.setReviewedBy(reviewer);
        latest.setReviewedZipSha256(digest);
        reportMapper.updateById(latest);
        return ReviewConfirmationResponse.builder()
                .version(version).reviewedAt(now).reviewedBy(reviewer)
                .attachmentSha256(digest).build();
    }

    private List<TaxReportFrozenFileReviewService.BusinessSummary> reviewSummaries(
            MonthlyTaxReport report, ReviewedBundle bundle) {
        Integer shipmentCount = parsePersistedReviewMetadata(report.getCheckResultJson()).salesShipmentCount();
        return List.of("PURCHASE", "SALES", "EXPENSE").stream()
                .map(type -> {
                    TaxReportFrozenFileReviewService.BusinessSummary summary = bundle.parsed().get(type).summary();
                    if (!"SALES".equals(type)) {
                        return summary;
                    }
                    return new TaxReportFrozenFileReviewService.BusinessSummary(
                            summary.fileType(), summary.rowCount(), shipmentCount, summary.detailRowCount(),
                            summary.totalAmount(), summary.totalDebit(), summary.totalCredit(),
                            summary.totalNetWeightKg(), summary.openingBalance(), summary.closingBalance(),
                            summary.quantityBreakdown());
                }).toList();
    }

    private List<CheckItem> parsePersistedWarnings(String json) {
        return parsePersistedReviewMetadata(json).checks().stream()
                .filter(check -> check.getCount() > 0).toList();
    }

    private record PersistedReviewMetadata(List<CheckItem> checks, Integer salesShipmentCount) {
    }

    /** V52以前の配列と、不変の件数を持つ新エンベロープの両方を読む。 */
    private PersistedReviewMetadata parsePersistedReviewMetadata(String json) {
        if (json == null || json.isBlank()) {
            return new PersistedReviewMetadata(List.of(), null);
        }
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root.isArray()) {
                return new PersistedReviewMetadata(
                        objectMapper.convertValue(root, new TypeReference<List<CheckItem>>() {}), null);
            }
            if (!root.isObject() || !root.has("checks") || !root.get("checks").isArray()) {
                throw new IllegalStateException("保存済み生成チェック結果の形式が不正です");
            }
            List<CheckItem> checks = objectMapper.convertValue(
                    root.get("checks"), new TypeReference<List<CheckItem>>() {});
            Integer shipmentCount = root.hasNonNull("salesShipmentCount")
                    ? root.get("salesShipmentCount").intValue() : null;
            return new PersistedReviewMetadata(checks, shipmentCount);
        } catch (IOException e) {
            throw new IllegalStateException("保存済み生成チェック結果を読み取れません", e);
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("保存済み生成チェック結果を読み取れません", e);
        }
    }

    private MonthlyTaxReportFile requireReportFile(MonthlyTaxReport report, String fileType) {
        if (!Set.of("PURCHASE", "SALES", "EXPENSE", "ZIP").contains(fileType)) {
            throw new IllegalArgumentException("レビュー対象外のファイル種別です: " + fileType);
        }
        MonthlyTaxReportFile file = fileMapper.findByReportIdAndType(report.getId(), fileType);
        if (file == null || file.getContent() == null) {
            throw new ResourceNotFoundException("保存済みファイルが見つかりません: " + fileType);
        }
        return file;
    }

    private MonthlyTaxReport lockAndRequireLatest(String yearMonth, int requestedVersion) {
        reportMapper.lockYearMonth(yearMonth);
        MonthlyTaxReport latest = reportMapper.findLatestByYearMonthForUpdate(yearMonth);
        if (latest == null) {
            throw new IllegalStateException("レポートが未生成です: " + yearMonth);
        }
        if (!Objects.equals(latest.getVersion(), requestedVersion)) {
            throw new IllegalStateException("指定した版は最新版ではありません。再読み込みしてください");
        }
        return latest;
    }

    private void verifyAttachmentDigest(MonthlyTaxReportFile zip, String requestedDigest) {
        String actual = Sha256.hex(zip.getContent());
        if (!Objects.equals(actual, requestedDigest)) {
            throw new IllegalStateException("確認したZIPと現在の保存済みZIPが一致しません");
        }
    }

    private MonthData verifySourceFreshness(MonthlyTaxReport report, int year, int month) {
        MonthData data = loadMonthData(year, month);
        if (!snapshotMatches(report, data)) {
            throw new IllegalStateException("生成後に元データが変更されています。再生成してください");
        }
        return data;
    }

    /** 新4ファイル版は追加項目まで、旧3ファイル版は生成当時の項目だけで鮮度を判定する。 */
    private boolean snapshotMatches(MonthlyTaxReport report, MonthData data) {
        String saved = report.getSourceSnapshotHash();
        if (Objects.equals(saved, computeSnapshotHash(data))) {
            return true;
        }
        // 旧い式は振込手数料一覧（裁定 275）より前の版。その月に手数料が在るなら、その版には第 5 本が無い＝古い
        if (!transferFeeSource(data).isEmpty()) {
            return false;
        }
        if (Objects.equals(saved, computePreRowSnapshotHash(data))) {
            return true;
        }
        MonthlyTaxReportFile evidence = fileMapper.findByReportIdAndType(
                report.getId(), "PURCHASE_TAX_BASIS");
        return evidence == null && Objects.equals(saved, computeLegacySnapshotHash(data));
    }

    /** CSV のデータ行数（LF 数 − ヘッダ 1 行。ZIP 等は null） */
    private static Integer csvDataRowCount(String fileType, byte[] content) {
        if ("ZIP".equals(fileType)) {
            return null;
        }
        int lf = 0;
        for (byte b : content) {
            if (b == '\n') lf++;
        }
        return Math.max(0, lf - 1);
    }

    public record FileDownload(String fileName, byte[] content, boolean zip) {
    }

    /** ファイルダウンロード。version 指定時はそのバージョン厳守（無ければ404）、省略時は最新 */
    @Transactional(readOnly = true)
    public FileDownload getFile(int year, int month, String fileType, Integer version) {
        validateYearMonth(year, month);
        String upper = fileType == null ? "" : fileType.toUpperCase(Locale.ROOT);
        if (!FILE_TYPES.contains(upper)) {
            throw new IllegalArgumentException("不正なファイル種別です: " + fileType);
        }
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport report = version != null
                ? reportMapper.findByYearMonthAndVersion(yearMonth, version)
                : reportMapper.findLatestByYearMonth(yearMonth);
        if (report == null) {
            throw new ResourceNotFoundException(
                    "レポートが見つかりません: " + yearMonth + (version != null ? " v" + version : ""));
        }
        MonthlyTaxReportFile file = fileMapper.findByReportIdAndType(report.getId(), upper);
        if (file == null) {
            throw new ResourceNotFoundException("ファイルが見つかりません: " + upper);
        }
        return new FileDownload(file.getFileName(), file.getContent(), "ZIP".equals(upper));
    }

    /** 確認済みの指定最新版だけを送付済みにする。 */
    public LocalDateTime markSent(int year, int month, int version,
                                  String attachmentSha256, String operatorName) {
        validateYearMonth(year, month);
        String yearMonth = formatYearMonth(year, month);
        LockedAttachment locked = requireReviewedAttachment(year, month, version, attachmentSha256);
        MonthlyTaxReport latest = locked.report();
        LocalDateTime sentAt = LocalDateTime.now();
        latest.setStatus(ST_SENT);
        latest.setSentAt(sentAt);
        reportMapper.updateById(latest);
        log.info("税理士月次レポート送付済みマーク: ym={} version={} operator={}",
                yearMonth, latest.getVersion(), operatorName);
        return sentAt;
    }

    @Transactional(readOnly = true)
    public MailDraft mailDraft(int year, int month) {
        validateYearMonth(year, month);
        MonthlyTaxReport latest = reportMapper.findLatestByYearMonth(formatYearMonth(year, month));
        return buildMailDraft(year, month, latest);
    }

    /** 指定最新版・レビュー済みZIP・元データ鮮度へ原子的に固定したメール草稿。 */
    public MailDraft mailDraft(int year, int month, Integer version, String attachmentSha256) {
        if (version == null && attachmentSha256 == null) {
            return mailDraft(year, month);
        }
        if (version == null || attachmentSha256 == null || attachmentSha256.isBlank()) {
            throw new IllegalArgumentException("version と attachmentSha256 は両方指定してください");
        }
        validateYearMonth(year, month);
        LockedAttachment locked = requireReviewedAttachment(year, month, version, attachmentSha256);
        return bindMailDraft(buildMailDraft(year, month, locked.report()), locked);
    }

    private MailDraft bindMailDraft(MailDraft draft, LockedAttachment locked) {
        String attachmentDigest = Sha256.hex(locked.zip().getContent());
        draft.setVersion(locked.report().getVersion());
        draft.setAttachmentSha256(attachmentDigest);
        draft.setAttachmentFileName(locked.zip().getFileName());
        draft.setDraftSha256(draftSha256(draft, locked.report().getVersion(),
                attachmentDigest, locked.zip().getFileName()));
        return draft;
    }

    /** Length-framed UTF-8 fields avoid delimiter ambiguity while keeping the identity deterministic. */
    private static String draftSha256(MailDraft draft, int version,
                                      String attachmentSha256, String attachmentFileName) {
        String canonical = frameDraftField(draft.getTo())
                + frameDraftField(draft.getCc())
                + frameDraftField(draft.getSubject())
                + frameDraftField(draft.getBody())
                + frameDraftField(Integer.toString(version))
                + frameDraftField(attachmentSha256)
                + frameDraftField(attachmentFileName);
        return Sha256.hex(canonical.getBytes(StandardCharsets.UTF_8));
    }

    private static String frameDraftField(String value) {
        String present = value == null ? "" : value;
        return present.getBytes(StandardCharsets.UTF_8).length + ":" + present;
    }

    private MailDraft buildMailDraft(int year, int month, MonthlyTaxReport report) {
        return buildMailDraft(year, month, report, firstNotificationSettings(false));
    }

    private NotificationSettings firstNotificationSettings(boolean forUpdate) {
        if (forUpdate) {
            return notificationSettingsMapper.selectFirstForUpdate();
        }
        return notificationSettingsMapper.selectFirst();
    }

    private MailDraft buildMailDraft(int year, int month, MonthlyTaxReport report,
                                     NotificationSettings notificationSettings) {
        validateYearMonth(year, month);
        String company = resolveCompanyName();
        String subject = String.format("%d年%d月 %s 月次資料", year, month, company);

        // 宛先: 税理士提出資料専用の設定だけを利用。一般通知 email_to へはフォールバックしない。
        String to = "";
        if (notificationSettings != null && notificationSettings.getTaxReportEmailTo() != null) {
            to = notificationSettings.getTaxReportEmailTo();
        }

        // 添付リストは ZIP の実エントリ名と**一字一句同じ**日本語名で書く（2026-08-03 業主決定）。
        // ここが食い違うと「メールに書いてある名前のファイルが無い」となる — 実際に起きた。
        //
        // **名前は DB の実ファイル名を正とする。version から組み立て直さないこと。**
        // 一度そうして事故った: generate 側の「修正版」判定は status（SENT/CHANGED_AFTER_SENT/
        // CORRECTION_GENERATED）で決まるのに対し、こちらは version>1 だけを見ていた。
        // 「未送付のまま2回目を生成」すると status=GENERATED のまま version だけ 2 になるため、
        // ZIP の中身はマーカー無しなのに本文だけ「_修正版v2」と書く — 初回提出を修正版と偽り、
        // しかも本文に書いた名前のファイルが ZIP に1つも無い、という二重の食い違いになる。
        // ZIP エントリ名は persistFile と同じ file_name なので、DB を列挙すれば必ず一致する。
        List<String> attachmentNames;
        if (report != null) {
            attachmentNames = fileMapper.findMetaByReportId(report.getId()).stream()
                    .filter(f -> MAIL_ATTACHMENT_TYPES.contains(f.getFileType()))
                    .map(MonthlyTaxReportFile::getFileName)
                    .toList();
        } else {
            // 未生成の下書き。初回ぶんの想定名（マーカー無し）を出す
            String base = String.format("%04d%02d_%s", year, month, company);
            attachmentNames = List.of(base + "_仕入記録.csv", base + "_売上記録.csv",
                    base + "_経費一覧.csv", base + "_仕入税額根拠.csv");
        }

        StringBuilder body = new StringBuilder();
        body.append("お世話になっております。").append(company).append("です。\n\n");
        body.append(year).append("年").append(month).append("月分の月次資料をお送りいたします。\n\n");
        body.append("【添付ZIPの内容】\n");
        for (String name : attachmentNames) {
            body.append("・").append(name).append('\n');
        }
        body.append("\n【表記について】\n");
        body.append("・仕入記録の区分欄：T ＝ インボイス登録事業者（適格請求書発行事業者）、月締T ＝ 月次締め請求先（インボイス登録あり）。\n");
        body.append("・売上記録の日付 ＝ 売上日（仕切書の日付）。年は西暦。仕入記録・経費一覧の年は令和。\n");
        body.append("・売上記録の重量単位：kg、タイヤは本。\n");
        body.append("・経費一覧：借方 ＝ 経費資金の入金、貸方 ＝ 経費の支払。\n");
        if (attachmentNames.stream().anyMatch(n -> n.contains("_振込手数料一覧"))) {
            body.append("・振込手数料一覧：売上代金の入金で相手が差し引いた振込手数料（支払手数料）。現金の出入りは無いため経費一覧には含めていません。\n");
        }
        body.append("\nご確認のほど、よろしくお願いいたします。\n");

        return MailDraft.builder().to(to).cc("").subject(subject).body(body.toString()).build();
    }

    /**
     * 税理士報告メールを ZIP 添付で送信する。
     *
     * <p>これまで mail-draft（文面だけ）を返して人が手で送っていた。
     * ここで完結させる。宛先の意味づけ:</p>
     * <ul>
     *   <li><b>toOverride あり</b> = テスト送付（オーナー自身宛など）。
     *       送信済みマークは付けない — 税理士に届いた事実と混同させない</li>
     *   <li><b>toOverride なし</b> = 税理士提出資料の専用宛先へ本送付。送信済みを記録</li>
     * </ul>
     */
    @Transactional
    public Map<String, Object> sendMail(int year, int month, int version, String attachmentSha256,
                                        String toOverride, String operatorName) {
        return sendMail(year, month, version, attachmentSha256, toOverride, null, operatorName);
    }

    @Transactional
    public Map<String, Object> sendMail(int year, int month, int version, String attachmentSha256,
                                        String toOverride, String draftSha256, String operatorName) {
        validateYearMonth(year, month);
        LockedAttachment locked = requireReviewedAttachment(year, month, version, attachmentSha256);
        boolean isTest = toOverride != null && !toOverride.isBlank();
        // 正式送付は設定行をSMTP結果確定までロックする。宛先変更はこの事務のCOMMIT後に進む。
        NotificationSettings recipientSettings = firstNotificationSettings(!isTest);
        MailDraft draft = bindMailDraft(
                buildMailDraft(year, month, locked.report(), recipientSettings), locked);
        if (!isTest && (draftSha256 == null || draftSha256.isBlank())) {
            throw new IllegalArgumentException("正式送付には表示済みメール草稿の摘要が必要です");
        }
        if (draftSha256 != null && !draftSha256.isBlank()
                && !Objects.equals(draft.getDraftSha256(), draftSha256)) {
            throw new IllegalStateException("表示後にメール草稿が変更されています。再読み込みしてください");
        }
        String to = isTest ? toOverride.trim() : draft.getTo();
        if (to == null || to.isBlank()) {
            throw new IllegalArgumentException(
                    "税理士の正式宛先が未設定です。送付内容の確認画面でメールアドレスを設定してください");
        }

        MonthlyTaxReportFile zipFile = locked.zip();
        FileDownload zip = new FileDownload(zipFile.getFileName(), zipFile.getContent(), true);
        String subject = (isTest ? "【テスト】" : "") + draft.getSubject();
        String body = (isTest
                ? "※ これはテスト送付です。税理士への送付は別途行われます。\n\n" : "")
                + draft.getBody();

        try {
            notificationService.sendEmailWithAttachment(to, subject, body, zip.fileName(), zip.content());
        } catch (TaxReportDeliveryException deliveryFailure) {
            throw deliveryFailure;
        } catch (RuntimeException deliveryFailure) {
            String message = deliveryFailure.getMessage();
            throw new TaxReportDeliveryException(
                    message == null || message.isBlank() ? "メール送信に失敗しました" : message,
                    deliveryFailure);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("to", to);
        out.put("test", isTest);
        out.put("attachment", zip.fileName());
        if (!isTest) {
            LocalDateTime sentAt = LocalDateTime.now();
            locked.report().setStatus(ST_SENT);
            locked.report().setSentAt(sentAt);
            reportMapper.updateById(locked.report());
            out.put("sentAt", sentAt);
        }
        log.info("税理士報告メール送信: {}-{:02d} → {} (test={})".replace("{:02d}", String.format("%02d", month)),
                year, to, isTest);
        return out;
    }

    private record LockedAttachment(MonthlyTaxReport report, MonthlyTaxReportFile zip) {
    }

    private LockedAttachment requireReviewedAttachment(int year, int month, int version,
                                                        String attachmentSha256) {
        String yearMonth = formatYearMonth(year, month);
        MonthlyTaxReport latest = lockAndRequireLatest(yearMonth, version);
        if (!ST_GENERATED.equals(latest.getStatus())
                && !ST_CORRECTION_GENERATED.equals(latest.getStatus())) {
            throw new IllegalStateException(
                    "現在のステータス（" + latest.getStatus() + "）では送付できません");
        }
        MonthlyTaxReportFile zip = requireReportFile(latest, "ZIP");
        verifyAttachmentDigest(zip, attachmentSha256);
        String actual = Sha256.hex(zip.getContent());
        if (latest.getReviewedAt() == null
                || !Objects.equals(latest.getReviewedZipSha256(), actual)) {
            throw new IllegalStateException("現在のZIPはレビュー確認済みではありません");
        }
        // PostgreSQL の SHARE lock は先行 INSERT/UPDATE/DELETE の完了を待ち、新規書き込みを
        // この事務の完了まで止める。安価な状態・ダイジェスト検査後だけ取得し、同月の生成・確認・
        // 送信を直列化して、送信（または送信済み記録）までを一つの境界にする。月次送信中は
        // 対象9表の更新が一時停止し、SMTP が遅い場合は待ち時間も延びるが、古いCSV送付を
        // 防ぐための選択である。⚠️ この lock が併せて守っていた鮮度検査は、凍結月では
        // 飛ばす（元データが退避済みで public に無い）— それでも直列化は要るので lock は取る。
        reportMapper.lockTaxReportSourceTables();
        // 凍結月は public に元データが無い（退避済み）ので突き合わせない — 保存済みの版をそのまま送る
        if (!isArchivedMonth(year, month)) {
            MonthData currentData = verifySourceFreshness(latest, year, month);
            requireEverySaleInReport(currentData);
        }
        loadValidatedReviewedBundle(latest);
        return new LockedAttachment(latest, zip);
    }

    private record ReviewedBundle(MonthlyTaxReportFile zip,
                                  Map<String, TaxReportFrozenFileReviewService.ParsedFile> parsed) {
    }

    /** ZIP内の実バイトと同名の単体BLOBが完全一致するレビュー束だけを返す。 */
    private ReviewedBundle loadValidatedReviewedBundle(MonthlyTaxReport report) {
        MonthlyTaxReportFile zip = requireReportFile(report, "ZIP");
        Map<String, byte[]> entries = unzipEntries(zip.getContent());
        Map<String, MonthlyTaxReportFile> standaloneByType = new LinkedHashMap<>();
        for (String type : List.of("PURCHASE", "SALES", "EXPENSE")) {
            standaloneByType.put(type, requireReportFile(report, type));
        }
        MonthlyTaxReportFile evidence = fileMapper.findByReportIdAndType(
                report.getId(), "PURCHASE_TAX_BASIS");
        if (evidence != null && evidence.getContent() != null) {
            standaloneByType.put("PURCHASE_TAX_BASIS", evidence);
        }
        // ⚠️ <b>任意</b>（PURCHASE_TAX_BASIS と同じ扱い）。この便より前に生成された版には
        //    この 1 本が無く、必須にすると<b>過去の月が送れなくなる</b>（凍結月も含む）。
        MonthlyTaxReportFile relief = fileMapper.findByReportIdAndType(
                report.getId(), "TRANSITIONAL_RELIEF");
        if (relief != null && relief.getContent() != null) {
            standaloneByType.put("TRANSITIONAL_RELIEF", relief);
        }
        // 振込手数料一覧（裁定 275）も<b>任意</b> —— 手数料が在る月だけ作る・この便より前の版には無い
        MonthlyTaxReportFile transferFee = fileMapper.findByReportIdAndType(report.getId(), "TRANSFER_FEE");
        if (transferFee != null && transferFee.getContent() != null) {
            standaloneByType.put("TRANSFER_FEE", transferFee);
        }
        Set<String> expectedEntryNames = standaloneByType.values().stream()
                .map(MonthlyTaxReportFile::getFileName)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        if (expectedEntryNames.size() != standaloneByType.size()
                || !entries.keySet().equals(expectedEntryNames)) {
            throw new IllegalStateException("ZIP内のファイル構成が保存済み提出CSVと一致しません");
        }
        Map<String, TaxReportFrozenFileReviewService.ParsedFile> parsed = new LinkedHashMap<>();
        for (Map.Entry<String, MonthlyTaxReportFile> item : standaloneByType.entrySet()) {
            String type = item.getKey();
            MonthlyTaxReportFile standalone = item.getValue();
            byte[] zipped = entries.get(standalone.getFileName());
            if (!Arrays.equals(zipped, standalone.getContent())) {
                throw new IllegalStateException("ZIP内CSVと保存済み単体BLOBが一致しません: " + type);
            }
            // 根拠 CSV と経過措置一覧は「提出物の突き合わせ」の対象外 ——
            // レビュー画面が構造を読むのは 3 本の本体だけ
            if (!"PURCHASE_TAX_BASIS".equals(type) && !"TRANSITIONAL_RELIEF".equals(type)
                    && !"TRANSFER_FEE".equals(type)) {
                TaxReportFrozenFileReviewService.ParsedFile reviewed = frozenFileReviewService.parse(type, zipped);
                if (reviewed.headers().isEmpty()) {
                    throw new IllegalStateException(type + "の保存済みCSV構造が不正です（ヘッダーがありません）");
                }
                parsed.put(type, reviewed);
            }
        }
        return new ReviewedBundle(zip, Map.copyOf(parsed));
    }

    private static Map<String, byte[]> unzipEntries(byte[] content) {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(
                new ByteArrayInputStream(content), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    continue;
                }
                byte[] previous = entries.putIfAbsent(entry.getName(), zis.readAllBytes());
                if (previous != null) {
                    throw new IllegalStateException("ZIP内に同名エントリが重複しています: " + entry.getName());
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException("保存済みZIPを読み取れません", e);
        }
        return entries;
    }

    @Transactional(readOnly = true)
    public List<HistoryItem> history(int limit) {
        int lim = limit <= 0 ? 24 : Math.min(limit, 200);
        return nzList(reportMapper.findHistory(lim)).stream()
                .map(r -> HistoryItem.builder()
                        .yearMonth(r.getYearMonth())
                        .version(r.getVersion())
                        .status(r.getStatus())
                        .generatedAt(r.getGeneratedAt())
                        .sentAt(r.getSentAt())
                        .operatorName(r.getOperatorName())
                        .correctionReason(r.getCorrectionReason())
                        .build())
                .toList();
    }

    // ================================================================
    // 付随ファイル（黄金サンプルなし — 独自の簡易UTF-8 BOM CSV）
    // ================================================================

    /**
     * 待確認出荷一覧: 対象月の未確定ステータス（draft/shipped/pending_confirm/adjusting）出荷。
     * 黄金サンプル制約が無いため、自由記述フィールドは CsvUtil.sanitizeField で
     * 区切り文字（カンマ/改行/引用符）を出力時に無害化する。
     */
    byte[] buildPendingShipmentCsv(MonthData data) {
        List<String> lines = new ArrayList<>();
        lines.add("出荷No,出荷日,得意先,ステータス,当方重量計,税込合計,備考");
        for (Shipment s : data.pendingShipments()) {
            lines.add(CsvUtil.joinFields(
                    CsvUtil.sanitizeField(s.getShipmentNo()),
                    s.getShipmentDate().toLocalDate().toString(),
                    CsvUtil.sanitizeField(s.getCustomerName()),
                    CsvUtil.sanitizeField(s.getStatus()),
                    s.getOurTotalWeight() == null ? "" : s.getOurTotalWeight().toPlainString(),
                    s.getTotalInclTax() == null ? "" : s.getTotalInclTax().toPlainString(),
                    CsvUtil.sanitizeField(s.getNotes())));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    /**
     * 作廃仕入一覧: 対象月のVOID仕入伝票。
     * 自由記述フィールド（仕入先名・作廃者・作廃理由）は出力時に無害化する。
     */
    byte[] buildVoidedPurchaseCsv(MonthData data) {
        List<String> lines = new ArrayList<>();
        lines.add("伝票No,取引日,仕入先,金額,作廃日時,作廃者,作廃理由");
        for (Slip s : data.voidedPurchases()) {
            lines.add(CsvUtil.joinFields(
                    s.getSlipNo() == null ? "" : String.valueOf(s.getSlipNo()),
                    s.getTransactionDate().toLocalDate().toString(),
                    CsvUtil.sanitizeField(s.getCustomerName()),
                    s.getTotalAmount() == null ? "" : s.getTotalAmount().toPlainString(),
                    s.getCancelledAt() == null ? "" : s.getCancelledAt().toString(),
                    CsvUtil.sanitizeField(s.getCancelledBy()),
                    CsvUtil.sanitizeField(s.getCancelReason())));
        }
        return CsvUtil.toCsvBytes(lines);
    }

    static byte[] buildZip(Map<String, byte[]> entries) {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(bos, StandardCharsets.UTF_8)) {
            for (Map.Entry<String, byte[]> e : entries.entrySet()) {
                zos.putNextEntry(new ZipEntry(e.getKey()));
                zos.write(e.getValue());
                zos.closeEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException("ZIP生成に失敗しました", e);
        }
        return bos.toByteArray();
    }

    /**
     * 社名 → 短い名前（{@code report_brand_name}）→「会社名未設定」。
     * 店の名前をコードに書かない（V237〔仮番〕・演示套件）。本番の既存行は V237 が短い名前に
     * 今までの既定値を入れてあるので、社名が空の場合も出力は変わらない。
     */
    private String resolveCompanyName() {
        List<CompanySettings> list = companySettingsMapper.selectList(null);
        CompanySettings s = list == null || list.isEmpty() ? null : list.get(0);
        if (s != null && s.getCompanyName() != null && !s.getCompanyName().isBlank()) {
            return s.getCompanyName();
        }
        return com.scrapmetalrecycling.util.CompanyLines.brandName(
                s == null ? null : s.getReportBrandName(), null);
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (IOException e) {
            throw new UncheckedIOException("チェック結果のJSON化に失敗しました", e);
        }
    }
}
