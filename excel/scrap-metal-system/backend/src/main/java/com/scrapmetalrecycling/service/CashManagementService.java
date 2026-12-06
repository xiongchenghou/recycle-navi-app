package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.PayLaterRule;
import com.scrapmetalrecycling.util.PaymentDueDateCalculator;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class CashManagementService {

    /**
     * 伝票 updateById の楽観ロックガード（V17/UPD）。updateById は競合時に例外ではなく
     * 0 行を返すため、返り値を捨てると「出納帳・在庫は書けたのに伝票状態だけ古いまま」
     * という分裂がコミットされる。0 なら投げてクラス単位の @Transactional で全体を巻き戻す。
     */
    private static final String SLIP_CONFLICT_MSG =
            "この伝票は他の端末で更新されています。最新の状態を確認してから、もう一度やり直してください。";

    private void updateSlipGuarded(com.scrapmetalrecycling.entity.Slip slip) {
        if (slipMapper.updateById(slip) == 0) {
            // 専用型で投げる — SlipService.batchVoid が型で選別して全体を巻き戻す。
            // 素の IllegalStateException だと選別に漏れ、rollback-only 化した事務が
            // 最後に UnexpectedRollbackException(500) で死ぬ。
            throw new com.scrapmetalrecycling.exception.SlipConflictException(SLIP_CONFLICT_MSG);
        }
    }

    /**
     * 記帳取消: 伝票を PRINTED へ戻し {@code ledger_confirmed_at} を消して保存する。
     *
     * <p>⚠️ <b>NULL は {@code updateById} では書けない。</b> MyBatis Plus の既定
     * （{@code FieldStrategy.NOT_NULL}）が null を SET 句から落とすため、
     * {@code slip.setLedgerConfirmedAt(null); updateById(slip);} は<b>黙って何もしない</b>。
     * 本番実測 2026-08-18: この書き方のせいで、status が LEDGER_CONFIRMED でないのに
     * {@code ledger_confirmed_at} が残っている伝票がミラーに 42 件あった。
     * {@code ledger_confirmed_at} 自体は status ほど判定材料として使われていないため
     * 当時は「実害薄い」として見送られたが、SQL/帳票を書くときに
     * {@code ledger_confirmed_at IS NOT NULL} で「記帳済か」を判定すれば誤読する。
     * {@link com.scrapmetalrecycling.service.SlipService#cancelSaleRecord} の
     * {@code sale_confirmed_at} が同じ理由で先に {@link LambdaUpdateWrapper} へ
     * 切り替えている（あちらはこの列自体が判定材料なので後回しにできなかった）。同じ形に倣う。</p>
     *
     * <p>in-memory の {@code slip} にも同じ値を設定する — 呼び出し側がこの後
     * {@code slipAuditService.logAction(slip, …)} で監査ログの newData スナップショットを
     * 取るため、DB と in-memory が食い違うと監査ログが古い状態のまま記録されてしまう。</p>
     */
    private void revertSlipToPrintedClearingLedgerConfirmedAt(com.scrapmetalrecycling.entity.Slip slip) {
        slip.setStatus("PRINTED");
        slip.setLedgerConfirmedAt(null);

        LambdaUpdateWrapper<com.scrapmetalrecycling.entity.Slip> uw =
                new LambdaUpdateWrapper<com.scrapmetalrecycling.entity.Slip>()
                        .eq(com.scrapmetalrecycling.entity.Slip::getId, slip.getId())
                        .set(com.scrapmetalrecycling.entity.Slip::getStatus, "PRINTED")
                        .set(com.scrapmetalrecycling.entity.Slip::getLedgerConfirmedAt, null);
        if (slip.getVersion() != null) {
            uw.eq(com.scrapmetalrecycling.entity.Slip::getVersion, slip.getVersion())
              .set(com.scrapmetalrecycling.entity.Slip::getVersion, slip.getVersion() + 1);
        }
        if (slipMapper.update(null, uw) == 0) {
            throw new com.scrapmetalrecycling.exception.SlipConflictException(SLIP_CONFLICT_MSG);
        }
    }

    /**
     * 記入の門が受付を読むため（客が確認した明細・大王 2026-09-27）。フィールド注入なのは {@code @RequiredArgsConstructor}
     * を崩さないため（構築子を 2 つ書くと Spring が起きない）。DI 外の単体テストでは null ＝ 検査しない。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.jdbc.core.JdbcTemplate counterJdbc;

    private final CashDepositMapper depositMapper;
    private final CashLedgerEntryMapper ledgerMapper;
    private final CashExpenseMapper expenseMapper;
    private final ExpenseCategoryMapper categoryMapper;
    private final DailyCashCountMapper cashCountMapper;
    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final InventoryService inventoryService;
    private final SlipAuditService slipAuditService;
    private final PurchasePayableMapper purchasePayableMapper;
    private final PurchasePaymentMapper purchasePaymentMapper;
    private final CustomerMapper customerMapper;
    private final CashAuditLogMapper cashAuditLogMapper;
    private final ExpenseAccountMapper expenseAccountMapper;
    private final ExpenseAccountService expenseAccountService;
    private final LedgerAnalyticsMapper ledgerAnalyticsMapper;

    private final CashBusinessLinkProjector cashBusinessLinkProjector;
    private final CashControlService cashControlService;
    private final DailyCashOpeningMapper openingMapper;
    private final CashSpentService spentService;
    private final com.scrapmetalrecycling.mapper.DailyCashStampOutMapper stampOutMapper;
    /** 現金外の経費「支払手数料」（売りの入金を振込手数料として締めた差額・裁定 275）を小口の帳簿へ注記として出すため */
    private final com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;

    /** null/空文字はCASH扱い（V7以前の旧データ後方互換） */
    private static String normalizeMethod(String method) {
        return (method == null || method.isBlank()) ? "CASH" : method;
    }

    private static BigDecimal nz(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    // ========== 入金管理 ==========

    /** 入金種別。経費一覧の借方に載るのは EXPENSE_FUND だけ（V23） */
    static final Set<String> VALID_DEPOSIT_TYPES = Set.of("OPENING", "ADDITIONAL", "EXPENSE_FUND");

    /** 金種の額面（大きい順）。入金の内訳と金額の整合検査に使う */
    private static final int[] DENOMINATIONS = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};

    /** 内訳から合計額を出す。内訳が1つも無ければ null（＝金額直接入力の運用） */
    static BigDecimal denominationTotal(CashDeposit d) {
        Integer[] counts = {d.getYen10000(), d.getYen5000(), d.getYen1000(),
                d.getYen500(), d.getYen100(), d.getYen50(), d.getYen10(), d.getYen5(), d.getYen1()};
        long total = 0;
        boolean any = false;
        for (int i = 0; i < DENOMINATIONS.length; i++) {
            if (counts[i] == null) continue;
            any = true;
            total += (long) DENOMINATIONS[i] * counts[i];
        }
        return any ? BigDecimal.valueOf(total) : null;
    }

    /**
     * 入金の記録（V23: 金種内訳つき）。
     *
     * <p>現場は帯封のまま金庫へ入れる（紙幣100枚1束・硬貨50枚1本）。束を入れるたびに
     * 1件記録する運用なので、後から突き合わせるには「何をいくつ入れたか」が要る。
     * 内訳が来たときは<b>内訳から合計を計算し直す</b> — 画面の合計と食い違ったら
     * 内訳を正とする（人が数えたのは束であって合計額ではない）。</p>
     */
    public CashDeposit addDeposit(LocalDate date, BigDecimal amount, String type,
                                   String operatorName, String notes, CashDeposit denominations) {
        cashControlService.requireLegacyWriteAllowed();
        if (type == null || !VALID_DEPOSIT_TYPES.contains(type)) {
            throw new IllegalArgumentException(
                    "入金種別は OPENING / ADDITIONAL / EXPENSE_FUND のいずれかを指定してください: " + type);
        }
        CashDeposit deposit = CashDeposit.builder()
                .depositDate(date)
                .depositTime(LocalDateTime.now())
                .amount(amount)
                .depositType(type)
                .operatorName(operatorName)
                .notes(notes)
                .build();
        if (denominations != null) {
            deposit.setYen10000(denominations.getYen10000());
            deposit.setYen5000(denominations.getYen5000());
            deposit.setYen1000(denominations.getYen1000());
            deposit.setYen500(denominations.getYen500());
            deposit.setYen100(denominations.getYen100());
            deposit.setYen50(denominations.getYen50());
            deposit.setYen10(denominations.getYen10());
            deposit.setYen5(denominations.getYen5());
            deposit.setYen1(denominations.getYen1());
            BigDecimal fromCounts = denominationTotal(deposit);
            if (fromCounts != null) {
                deposit.setAmount(fromCounts);
            }
        }
        if (deposit.getAmount() == null || deposit.getAmount().signum() <= 0) {
            throw new IllegalArgumentException("金額は0より大きい値を指定してください");
        }
        // 補充の累計更新・結算と同じ日の鍵（追加が割り込んで差の計算がずれるのを防ぐ）
        cashCountMapper.lockDay(dayLockKey(date));
        depositMapper.insert(deposit);
        return deposit;
    }

    /** 内訳なしの旧シグネチャ（既存呼び出し互換） */
    public CashDeposit addDeposit(LocalDate date, BigDecimal amount, String type,
                                   String operatorName, String notes) {
        return addDeposit(date, amount, type, operatorName, notes, null);
    }

    public List<CashDeposit> getDeposits(LocalDate date) {
        return depositMapper.findByDate(date);
    }

    /**
     * 入金の削除（V22: 監査付き・V167 から<b>隠すだけ</b>＝{@link #restoreDeposit} で戻せる）。
     * 行は DELETE せず deleted_at／deleted_by／delete_reason を書き、削除前スナップショットを cash_audit_log に残す。監査の書込みは
     * 削除と同一トランザクション — 書けなければ削除ごと失敗する。
     * SlipAuditService の「監査失敗でも本体を止めない」とは逆の極性で、
     * ここでは「記録の残らない削除」を成立させないことが目的そのもの。
     */
    public void deleteDeposit(Long id, String operatorName) {
        deleteDeposit(id, operatorName, null);
    }

    /** 理由つきの取消（補充 1 行の取消・v3）。理由は監査 detail の末尾 {@code reason=} に残す（履歴と「決算後に修正あり」が読む） */
    public void deleteDeposit(Long id, String operatorName, String reason) {
        deleteDeposit(id, operatorName, reason, null);
    }

    /**
     * {@code undoOf}＝「今日の変更」の取り消すから来たとき、取り消した変更の監査 id（detail に {@code undo=} で残し、
     * その変更を「取り消し済み」と読む）。普段の取消は null。
     */
    public void deleteDeposit(Long id, String operatorName, String reason, Long undoOf) {
        cashControlService.requireLegacyWriteAllowed();
        CashDeposit row = depositMapper.findLiveById(id);
        if (row == null) {
            return; // 既に無い・既に消した（二重クリック等）— 消すものも記録するものも無い
        }
        // 負になる面額があっても止めない（草稿 v3・大王 10-19: 負は赤で知らせるだけ）。鍵は補充・結算と同じ
        if (row.getDepositDate() != null && row.getDepositType() != null && !"EXPENSE_FUND".equals(row.getDepositType())) {
            cashCountMapper.lockDay(dayLockKey(row.getDepositDate()));
            // 鍵を取ってから読み直す: 鍵待ちの間に枚数が直されていれば、監査には今の金額・枚数を残す（#878 Codex P1）
            row = depositMapper.findLiveById(id);
            if (row == null) {
                return; // 鍵待ちの間に別端末が消した — 勝った側が監査を書いている
            }
        }
        // 先に消し（隠し）、実際に消せた（1行）ときだけ監査を書く。並行して同じ行を消した場合、
        // 負けた側の UPDATE は deleted_at IS NULL に当たらず 0 行 — そこで監査を書くと同じ削除が2回記録され、
        // 締め後の対帳で被削除額が倍に見える。監査の insert が失敗すれば
        // 同一トランザクションで削除ごと巻き戻る（記録の残らない削除は成立しない）。
        LocalDateTime deletedAt = LocalDateTime.now();
        var soft = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>()
                .eq("id", id).isNull("deleted_at")
                .set("deleted_at", deletedAt)
                .set("deleted_by", operatorName)
                .set("delete_reason", reason);
        if (depositMapper.update(null, soft) == 0) {
            return; // 並行削除に負けた — 勝った側が監査を書いている
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("DELETE")
                .entryDate(row.getDepositDate())
                .amount(row.getAmount())
                .detail(String.format("type=%s time=%s operator=%s notes=%s",
                        row.getDepositType(), row.getDepositTime(),
                        row.getOperatorName(), row.getNotes())
                        + CashReplenishService.deleteDeltaSuffix(row)
                        + (undoOf != null ? " undo=" + undoOf : "")
                        + (reason != null ? " reason=" + reason : ""))
                .operatorName(operatorName)
                .createdAt(deletedAt)
                .build());
        log.info("入金を削除（隠す）: id={} date={} amount={} by={}",
                id, row.getDepositDate(), row.getAmount(), operatorName);
    }

    /**
     * 消した入金を戻す（V167・大王 2026-10-19「误删了也能撤回」）。消したときの金額・枚数・時刻のまま生き返る。
     * 補充（仕入用）はその日の鍵を取る。戻した後に負になる面額があっても止めない（草稿 v3・負は画面が赤で知らせる）。
     * 監査 DEPOSIT/RESTORE を同じトランザクションで書く（detail は DELETE と同じ形＝同じ正規表現で読める）。
     * 戻せた（1 行）ときだけ書く —— 二重押しで 2 回記録しない。
     *
     * @return 戻した行。既に生きている・無い（V167 より前に物理削除した等）なら null
     */
    public CashDeposit restoreDeposit(Long id, String operatorName, String reason) {
        return restoreDeposit(id, operatorName, reason, null);
    }

    /** {@code undoOf}＝「今日の変更」の取り消すから来たとき、取り消した変更の監査 id（{@link #deleteDeposit(Long, String, String, Long)} と同じ） */
    public CashDeposit restoreDeposit(Long id, String operatorName, String reason, Long undoOf) {
        cashControlService.requireLegacyWriteAllowed();
        CashDeposit row = depositMapper.findDeletedById(id);
        if (row == null) {
            return null;
        }
        boolean purchaseFund = row.getDepositDate() != null && !"EXPENSE_FUND".equals(row.getDepositType());
        if (purchaseFund) {
            cashCountMapper.lockDay(dayLockKey(row.getDepositDate()));
            row = depositMapper.findDeletedById(id);
            if (row == null) {
                return null; // 鍵待ちの間に別端末が戻した — 勝った側が監査を書いている
            }
        }
        var undo = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>()
                .eq("id", id).isNotNull("deleted_at")
                .set("deleted_at", null)
                .set("deleted_by", null)
                .set("delete_reason", null);
        if (depositMapper.update(null, undo) == 0) {
            return null;
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("RESTORE")
                .entryDate(row.getDepositDate())
                .amount(row.getAmount())
                .detail(String.format("type=%s time=%s operator=%s notes=%s",
                        row.getDepositType(), row.getDepositTime(),
                        row.getOperatorName(), row.getNotes())
                        + CashReplenishService.deleteDeltaSuffix(row)
                        + (undoOf != null ? " undo=" + undoOf : "")
                        + (reason != null ? " reason=" + reason : ""))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("入金を戻す: id={} date={} amount={} by={}",
                id, row.getDepositDate(), row.getAmount(), operatorName);
        row.setDeletedAt(null);
        row.setDeletedBy(null);
        row.setDeleteReason(null);
        return row;
    }

    // ========== 出納帳（確認済み伝票） ==========

    /**
     * 記帳（出納帳確認）の唯一の入口。冪等キー = slipId（DB側もuk_ledger_slipで保証）。
     * - 出納帳エントリ作成
     * - 伝票ステータス LEDGER_CONFIRMED 更新
     * - 在庫入庫トランザクション生成
     * - 監査ログ LEDGER_CONFIRM 記録
     * Web(/cash/ledger/confirm)・VBA(/slips/vba-ledger-confirm)・VBA同期(createFromVba)の
     * 全経路がここに集約される。
     */
    public CashLedgerEntry confirmSlipToLedger(Long slipId) {
        return confirmSlipToLedgerDetailed(slipId).entry();
    }

    /**
     * Web の伝票の番号帯の下限（本番 100000）。Web の採番序列はこれ以上しか出さず（MINVALUE）、
     * Excel/VBA から同期される伝票は Excel 側の番号（5 万番台）のまま入ってくる。
     * 0（未設定・開発環境）なら番号帯で見分けられないので、下の「印刷が先」の門は掛けない。
     */
    @org.springframework.beans.factory.annotation.Value("${app.slip.no-floor:0}")
    private int slipNoFloor;

    static final String WEB_SLIP_NOT_PRINTED_MESSAGE =
            "Web で起票した伝票は、印刷してから出納帳へ記入してください";

    /**
     * 🔴 <b>Web の伝票は印刷してから出納帳へ記入する</b>（大王の問答卡 2026-09-26 01:2x）。
     * Excel/VBA から同期された伝票は対象外（Excel 側の運用を変えない）。
     *
     * <p>判断はここ 1 か所。記帳の核（{@link #confirmSlipToLedgerDetailed}）が例外で止め、
     * {@code SlipService.confirmLedgerEntry}（「実行」の記帳の段・VBA）は同じ判断で理由を画面へ返す。
     * 「Web の伝票」は番号帯（{@code slip_no >= app.slip.no-floor}）で見る —— 伝票に出どころの列は無く、
     * 番号を払い出す採番序列は Web だけが使う（書き換えられない事実で判定する）。</p>
     */
    public boolean webSlipNotYetPrinted(Slip slip) {
        if (slipNoFloor <= 0 || slip.getSlipNo() == null || slip.getSlipNo() < slipNoFloor) return false;
        return !"PRINTED".equals(slip.getStatus()) && !"LEDGER_CONFIRMED".equals(slip.getStatus());
    }

    /**
     * 記帳の結果と、利用者に伝えるべき警告をまとめて返す。
     *
     * <p>{@code payableWarning} は「記帳自体は成立したが、買掛金が計上されなかった」場合に
     * 理由を日本語で返す（顧客未登録など）。以前は log.warn だけだったため、
     * 月結・振込の仕入代金がどこにも計上されないまま誰も気づけなかった。</p>
     */
    public LedgerConfirmOutcome confirmSlipToLedgerDetailed(Long slipId) {
        return confirmSlipToLedgerDetailed(slipId, false, null);
    }

    /**
     * 撤销条からの再記帳専用。{@code confirmedAtOverride} を渡すと、その時刻を
     * {@code confirmed_at} にそのまま使う — 外した行を元に戻すとき、記帳時刻が
     * 「今」に化けるのを防ぐ（設計 §5-A）。省略時は従来通り現在時刻。
     */
    public LedgerConfirmOutcome confirmSlipToLedgerDetailed(Long slipId, LocalDateTime confirmedAtOverride) {
        return confirmSlipToLedgerDetailed(slipId, false, confirmedAtOverride);
    }

    /** Cash-only entry point whose audit joins the caller's outer transaction. */
    public LedgerConfirmOutcome confirmSlipToLedgerDetailedAtomic(Long slipId) {
        return confirmSlipToLedgerDetailed(slipId, true, null);
    }

    private LedgerConfirmOutcome confirmSlipToLedgerDetailed(
            Long slipId, boolean atomicAudit, LocalDateTime confirmedAtOverride) {
        return confirmSlipToLedgerDetailed(slipId, atomicAudit, confirmedAtOverride, false, null);
    }

    /** 後日払いの伝票は、ふつうの「出納帳へ記入」からは記入させない（払った日に「支払う」で入る） */
    static final String PAY_LATER_VIA_LIST_MESSAGE =
            "後日払いの伝票は、お客様が伝票を持って来て「未払い一覧」から支払ったときに出納帳へ記入されます";

    /**
     * 後日払いの「支払う」（大王 2026-09-27）。<b>払ったその時刻で</b>出納帳へ 1 行入れ（伝票 No は元のまま・
     * 現金として日結の式に入る）、待ちの買掛金を支払済みにして、担当と時刻を残す。1 度きり ——
     * 2 度目は「既に出納帳へ記入済み」で止まる（伝票の行ロックの中で調べるので、2 台同時に押しても 1 回だけ）。
     */
    public LedgerConfirmOutcome payLater(Long slipId, String operatorName) {
        Slip probe = slipMapper.selectById(slipId);
        if (probe == null) {
            throw new IllegalArgumentException("伝票が見つかりません: " + slipId);
        }
        if (!PayLaterRule.isPayLater(probe.getPaymentMethod())) {
            throw new IllegalStateException("この伝票は後日払いではありません（伝票No." + probe.getSlipNo() + "）");
        }
        return confirmSlipToLedgerDetailed(slipId, false, null, true, operatorName);
    }

    private LedgerConfirmOutcome confirmSlipToLedgerDetailed(
            Long slipId, boolean atomicAudit, LocalDateTime confirmedAtOverride,
            boolean payLaterPayment, String payLaterOperator) {
        // Lock before the duplicate probe so legacy confirm and explicit handover cannot deadlock
        // by taking the ledger unique key and slip row in opposite order.
        Slip slip = slipMapper.selectByIdForUpdate(slipId);
        if (slip == null) {
            throw new IllegalArgumentException("伝票が見つかりません: " + slipId);
        }
        // 重複チェック（冪等キー = slipId）
        if (ledgerMapper.existsBySlipId(slipId)) {
            throw new IllegalStateException("この伝票は既に出納帳へ記入済みです");
        }

        // 状態遷移ガード: VOID(作廃済み)/SALE(販売)は記帳不可
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException(
                    "作廃済み（VOID）の伝票は出納帳に記録できません（伝票No." + slip.getSlipNo() + "）");
        }
        if ("SALE".equals(slip.getSlipType())) {
            throw new IllegalStateException(
                    "販売伝票は出納帳に記録できません。出荷管理で管理されます（伝票No." + slip.getSlipNo() + "）");
        }
        if (webSlipNotYetPrinted(slip)) {
            throw new IllegalStateException(WEB_SLIP_NOT_PRINTED_MESSAGE + "（伝票No." + slip.getSlipNo() + "）");
        }
        // 後日払い: ふつうの記入は通さない。通るのは「支払う」と、出納帳から外した行を元に戻すときだけ
        boolean payLater = PayLaterRule.isPayLater(slip.getPaymentMethod());
        if (payLater && !payLaterPayment && confirmedAtOverride == null) {
            throw new IllegalStateException(PAY_LATER_VIA_LIST_MESSAGE + "（伝票No." + slip.getSlipNo() + "）");
        }
        // 🔴 客が iPad で確認した明細と金額が違えば記入しない（大王 2026-09-27「客人确认的金额必须和最终金额一致」）
        if (counterJdbc != null) {
            CounterSessionService.detailsConfirmBlock(counterJdbc, slipId).ifPresent(block -> {
                throw new CounterSessionService.CounterDetailsUnconfirmedException(slipId, block);
            });
        }

        LocalDateTime now = confirmedAtOverride != null ? confirmedAtOverride
                : payLater ? LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE) : LocalDateTime.now();

        // 支払方法スナップショット: 出納帳は全支払方法を記録する（V7）。
        // 後日払いは<b>払った日に現金で</b>出ていくので、行は現金（CASH）として入れる —— 日結の式（現金だけを引く）に
        // そのまま乗る。後日払いだったことは伝票の支払方法が持っていて、出納帳の画面はそちらを見て「後日払い」と出す
        String paymentMethod = payLater ? "CASH" : normalizeMethod(slip.getPaymentMethod());
        // 帳簿の日: ふつうは伝票の日。後日払いは<b>払った日</b>（現金が動いた日の日結に載せる）
        LocalDate entryDate = payLater ? now.toLocalDate() : slip.getTransactionDate().toLocalDate();
        String ledgerOperator = payLater && payLaterOperator != null && !payLaterOperator.isBlank()
                ? payLaterOperator : slip.getOperatorName();

        CashLedgerEntry entry = CashLedgerEntry.builder()
                .entryDate(entryDate)
                .slipId(slip.getId())
                .slipNo(slip.getSlipNo())
                .customerName(slip.getCustomerName())
                .plateNo(slip.getPlateNo())
                .amount(slip.getTotalAmount())
                .operatorName(ledgerOperator)
                .confirmedAt(now)
                .paymentMethod(paymentMethod)
                .build();
        ledgerMapper.insert(entry);

        // 伝票ステータスを記帳済みに更新
        slip.setStatus("LEDGER_CONFIRMED");
        slip.setLedgerConfirmedAt(now);
        updateSlipGuarded(slip);

        /* 🔴 テストの伝票（V123・BOARD #66 部分 2）: 記入は成立させる（iPad を放す合図・取消・作廃の経路をそのまま使う）が、
           <b>現実を動かす物は書かない</b> —— 在庫・買掛金。出納帳の行そのものは読む側（SlipTestScope）が外す */
        boolean test = Boolean.TRUE.equals(slip.getIsTest());
        String payableWarning = null;
        if (!test) {
            // 在庫入庫トランザクション生成。後日払いは印刷の日に入庫済み（InventoryService.syncPayLaterInbound）——
            // 記入（＝支払った日）では立てない。この便より前に印刷した伝票で入庫がまだ無ければここで立てる
            if (payLater) {
                inventoryService.syncPayLaterInbound(slip);
            } else {
                inventoryService.createInboundFromLedger(entry.getId(), slip);
            }

            if (payLater) {
                // 後日払い: 待ちの買掛金を支払済みにし、担当と時刻を残す
                markPayLaterPaid(slip, now, ledgerOperator);
            } else {
                // 非現金（月結/振込）は買掛金を計上する（V7、冪等: uk_payable_slip）
                payableWarning = upsertPayableForSlip(slip, paymentMethod, now);
            }
        }

        // 監査ログ（記帳操作）
        String auditOperator = ledgerAuditOperator(slip, payLater, payLaterOperator);
        if (atomicAudit) {
            slipAuditService.logActionRequired(slip, "LEDGER_CONFIRM", null, auditOperator);
        } else {
            slipAuditService.logAction(slip, "LEDGER_CONFIRM", null, auditOperator);
        }

        return new LedgerConfirmOutcome(entry, payableWarning);
    }

    /**
     * 記入の監査に載せる「実際に押した人」。後日払いは支払った人、画面からの記入はログイン中の本人
     * （{@code JwtAuthFilter} が置く operatorName。他の監査と同じ口径）。
     * ログインの無い経路（VBA 同期・バッチ・代理端末）だけ、これまでどおり伝票の担当者を載せる。
     * ここで DB を引かないこと: 記入の取引に相乗りした照会が失敗すると、取引ごと rollback-only になる。
     * 出納帳の行の担当者（operator_name）はここでは変えない。
     */
    private String ledgerAuditOperator(Slip slip, boolean payLater, String payLaterOperator) {
        if (payLater && payLaterOperator != null && !payLaterOperator.isBlank()) {
            return payLaterOperator;
        }
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes servlet
                && servlet.getRequest().getAttribute("operatorName") instanceof String actor
                && !actor.isBlank()) {
            return actor;
        }
        return slip.getOperatorName();
    }

    /**
     * 記帳結果。{@code payableWarning} が非 null なら「記帳は成功したが買掛金は立っていない」。
     */
    public record LedgerConfirmOutcome(CashLedgerEntry entry, String payableWarning) {}

    /** 後日払いの待ちを支払済みにする。待ちの行が無い（機能より前に保存された等）なら支払済みの行を作る */
    private void markPayLaterPaid(Slip slip, LocalDateTime paidAt, String paidBy) {
        PurchasePayable p = purchasePayableMapper.findBySlipId(slip.getId());
        if (p == null) {
            purchasePayableMapper.insert(PurchasePayable.builder()
                    .slipId(slip.getId())
                    .customerId(slip.getCustomerId())
                    .customerName(slip.getCustomerName())
                    .dueDate(paidAt.toLocalDate())
                    .amount(slip.getTotalAmount())
                    .paidAmount(slip.getTotalAmount())
                    .status("PAID")
                    .paidAt(paidAt)
                    .paidBy(paidBy)
                    .createdAt(paidAt)
                    .updatedAt(paidAt)
                    .build());
            return;
        }
        p.setAmount(slip.getTotalAmount());
        p.setPaidAmount(slip.getTotalAmount());
        p.setStatus("PAID");
        p.setPaidAt(paidAt);
        // 元に戻すとき（担当が分からない）は前回の担当を残す
        if (paidBy != null && !paidBy.isBlank()) p.setPaidBy(paidBy);
        p.setUpdatedAt(paidAt);
        purchasePayableMapper.updateById(p);
    }

    /**
     * 伝票を保存したときに、後日払いの待ち（買掛金の行）を揃える（大王 2026-09-27）。
     * <ul>
     *   <li>後日払いの仕入（作廃でない）: 待ちの行を作る／金額・約定日・相手を直す（支払済みなら触らない）</li>
     *   <li>後日払いをやめた（まだ払っていない・出納帳へ入っていない）: 待ちの行を取り消す</li>
     *   <li>テストの伝票は現実を動かさない（行を作らない・V123 BOARD #66 と同じ）</li>
     * </ul>
     * 約定日の規則は {@link PayLaterRule}（空なら翌日・伝票の日より前は不可・最長 30 日）。
     *
     * @param rawDueDate 画面の yyyy-MM-dd。null なら既存の約定日を保つ（無ければ翌日）
     */
    public void syncPayLaterPayable(Slip slip, String rawDueDate) {
        if (slip == null || slip.getId() == null) return;
        PurchasePayable existing = purchasePayableMapper.findBySlipId(slip.getId());
        boolean payLater = PayLaterRule.isPayLater(slip.getPaymentMethod())
                && !"SALE".equals(slip.getSlipType()) && !"VOID".equals(slip.getStatus());
        LocalDateTime now = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        if (!payLater) {
            if (existing != null && "UNPAID".equals(existing.getStatus())
                    && nz(existing.getPaidAmount()).signum() == 0
                    && !"LEDGER_CONFIRMED".equals(slip.getStatus())) {
                existing.setStatus("CANCELLED");
                existing.setUpdatedAt(now);
                purchasePayableMapper.updateById(existing);
            }
            return;
        }
        if (Boolean.TRUE.equals(slip.getIsTest())) return;
        if (existing != null && "PAID".equals(existing.getStatus())) return;
        LocalDate slipDate = slip.getTransactionDate().toLocalDate();
        // 画面が約定日を送ってこない（編集で触らなかった・作廃から復元した）ときは今の約定日を保つ
        boolean keepDue = (rawDueDate == null || rawDueDate.isBlank()) && existing != null
                && existing.getDueDate() != null;
        LocalDate due = keepDue ? existing.getDueDate() : PayLaterRule.resolveDueDate(slipDate, rawDueDate);
        if (existing == null) {
            purchasePayableMapper.insert(PurchasePayable.builder()
                    .slipId(slip.getId())
                    .customerId(slip.getCustomerId())
                    .customerName(slip.getCustomerName())
                    .dueDate(due)
                    .amount(slip.getTotalAmount())
                    .paidAmount(BigDecimal.ZERO)
                    .status("UNPAID")
                    .createdAt(now)
                    .updatedAt(now)
                    .build());
            return;
        }
        existing.setCustomerId(slip.getCustomerId());
        existing.setCustomerName(slip.getCustomerName());
        existing.setDueDate(due);
        existing.setAmount(slip.getTotalAmount());
        existing.setPaidAmount(BigDecimal.ZERO);
        existing.setStatus("UNPAID");
        existing.setUpdatedAt(now);
        purchasePayableMapper.updateById(existing);
    }

    /**
     * MONTHLY/TRANSFER伝票の記帳時に買掛金を計上する（冪等キー = slip_id）。
     *   - 既存なし → 新規作成（UNPAID）
     *   - 既存がCANCELLED（作廃→復元→再記帳）→ 金額・期日を再設定して復活
     *   - 既存がアクティブ（paid>0で保留された等）→ 何もしない
     * 期日: MONTHLY+顧客の締日/支払日設定 → 締日/支払日ルール、それ以外 → 伝票日+30日。
     */
    String upsertPayableForSlip(Slip slip, String paymentMethod, LocalDateTime now) {
        if (!"MONTHLY".equals(paymentMethod) && !"TRANSFER".equals(paymentMethod)) {
            return null;
        }
        // Fix6: SALE(販売)伝票は仕入債務（買掛金）の対象外 — 記帳ガードの防御的二重化
        if ("SALE".equals(slip.getSlipType())) {
            log.debug("SALE伝票のため買掛金は計上しません: slipNo={} method={}",
                    slip.getSlipNo(), paymentMethod);
            return null;
        }
        // Fix8: 顧客未登録の伝票は買掛金を計上しない（支払先に紐づかない死に債務の防止）
        // 記帳自体は成立するため、呼び出し側へ警告文を返して画面に出す（黙って落とさない）。
        if (slip.getCustomerId() == null) {
            log.warn("顧客未登録のため買掛金を計上しません（伝票No.{} method={}）。" +
                    "顧客を登録してから再記帳してください。", slip.getSlipNo(), paymentMethod);
            return String.format(
                    "顧客が未登録のため、買掛金は計上されていません（伝票No.%d・%s）。"
                    + "顧客を登録し、出納帳から外してから、もう一度記入してください。",
                    slip.getSlipNo(), "MONTHLY".equals(paymentMethod) ? "月結" : "振込");
        }

        LocalDate slipDate = slip.getTransactionDate().toLocalDate();
        Integer closingDay = null;
        Integer paymentDay = null;
        if ("MONTHLY".equals(paymentMethod) && slip.getCustomerId() != null) {
            Customer customer = customerMapper.selectById(slip.getCustomerId());
            if (customer != null) {
                closingDay = customer.getClosingDay();
                paymentDay = customer.getPaymentDay();
            }
        }
        LocalDate dueDate = PaymentDueDateCalculator.computeDueDate(
                slipDate, paymentMethod, closingDay, paymentDay);

        PurchasePayable existing = purchasePayableMapper.findBySlipId(slip.getId());
        if (existing == null) {
            PurchasePayable payable = PurchasePayable.builder()
                    .slipId(slip.getId())
                    .customerId(slip.getCustomerId())
                    .customerName(slip.getCustomerName())
                    .dueDate(dueDate)
                    .amount(slip.getTotalAmount())
                    .paidAmount(BigDecimal.ZERO)
                    .status("UNPAID")
                    .createdAt(now)
                    .updatedAt(now)
                    .build();
            purchasePayableMapper.insert(payable);
            log.info("買掛金計上: slipNo={} method={} amount={} due={}",
                    slip.getSlipNo(), paymentMethod, slip.getTotalAmount(), dueDate);
        } else if ("CANCELLED".equals(existing.getStatus())) {
            // 作廃→復元→再記帳: 取消済み買掛金を復活させる
            existing.setAmount(slip.getTotalAmount());
            existing.setDueDate(dueDate);
            existing.setPaidAmount(BigDecimal.ZERO);
            existing.setStatus("UNPAID");
            existing.setCustomerId(slip.getCustomerId());
            existing.setCustomerName(slip.getCustomerName());
            existing.setUpdatedAt(now);
            purchasePayableMapper.updateById(existing);
            log.info("買掛金復活: slipNo={} amount={} due={}",
                    slip.getSlipNo(), slip.getTotalAmount(), dueDate);
        }
        // アクティブな既存行はそのまま（冪等）
        return null;
    }

    /**
     * 記帳取消時の買掛金ロールバック:
     *   - paid_amount == 0 → CANCELLED
     *   - paid_amount &gt; 0 → 取消せず保留し、<b>警告文を返す</b>（呼び出し側が画面に出す）
     *
     * <p>paid&gt;0 の保留を許すのは「記帳取消」だけ。伝票そのものを作廃する経路は
     * {@link #assertSlipVoidableForPayable(Slip)} が事前に 409 で止めるので、ここに
     * paid&gt;0 の作廃が流れてくることはない。記帳取消なら伝票は PRINTED として生き続け、
     * 仕入の事実も税理士報告に残るため「支払だけが宙に浮く」状態にはならない
     * （再記帳すると upsertPayableForSlip がアクティブ行をそのまま温存する）。</p>
     *
     * @return 保留した場合の警告文。正常に取消できた／対象なしなら null
     */
    private String cancelPayableForSlip(Long slipId) {
        PurchasePayable payable = purchasePayableMapper.findBySlipId(slipId);
        if (payable == null || "CANCELLED".equals(payable.getStatus())) {
            return null;
        }
        // 後日払い: 出納帳から外す＝「払った」を取り消す。伝票は生きているので待ちへ戻す（取り消さない）。
        // paid_at を NULL に戻すので updateById は使えない（null を SET 句から落とす）
        Slip owner = slipMapper.selectById(slipId);
        if (owner != null && PayLaterRule.isPayLater(owner.getPaymentMethod())) {
            purchasePayableMapper.update(null, new LambdaUpdateWrapper<PurchasePayable>()
                    .eq(PurchasePayable::getId, payable.getId())
                    .set(PurchasePayable::getStatus, "UNPAID")
                    .set(PurchasePayable::getPaidAmount, BigDecimal.ZERO)
                    .set(PurchasePayable::getPaidAt, null)
                    // 未払いへ戻した行に「担当」を残さない（一覧が「払った人」を名乗ってしまう・A 査読 #394）。
                    // 誰が払い・誰が外したかは出納帳の取消の監査に残る
                    .set(PurchasePayable::getPaidBy, null)
                    .set(PurchasePayable::getUpdatedAt, LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE)));
            log.info("後日払いの支払を取消（待ちへ戻す）: payableId={} slipId={}", payable.getId(), slipId);
            return null;
        }
        BigDecimal paid = nz(payable.getPaidAmount());
        if (paid.compareTo(BigDecimal.ZERO) == 0) {
            payable.setStatus("CANCELLED");
            payable.setUpdatedAt(LocalDateTime.now());
            purchasePayableMapper.updateById(payable);
            log.info("買掛金取消: payableId={} slipId={}", payable.getId(), slipId);
            return null;
        }
        log.warn("買掛金は一部支払済みのため取消しません（手動確認が必要）: " +
                "payableId={} slipId={} paidAmount={}", payable.getId(), slipId, paid);
        return String.format(
                "この伝票の買掛金は %s円 支払済みのため取消していません（残 %s円）。"
                        + "伝票を作廃する場合は、先に「買掛金」画面で該当の支払を取り消してください"
                        + "（支払取消は管理者権限が必要です）。",
                paid.toPlainString(),
                nz(payable.getAmount()).subtract(paid).toPlainString());
    }

    /**
     * 作廃ガード（P1）: 一部でも支払った買掛金が残っている伝票は作廃させない。
     *
     * <p>このガードが無いと、オーナーの規則どおり「間違った伝票は作廃して切り直す」を
     * 実行した現場が必ず金を失う。作廃すると出納帳・在庫・顧客統計は戻るのに、
     * 買掛金だけが ACTIVE のまま残るからだ（旧実装は log.warn するだけだった）。
     * 残った行は未払一覧に普通の顔で並び、自動充当は期日の古い順なので、正しく
     * 切り直した新しい伝票を払おうとすると幽霊行が先に食う。しかも作廃伝票は
     * 税理士の仕入記録に出ないので、その支払は帳簿上どの仕入にも対応しない。</p>
     *
     * <p>選択肢のうち「作廃を 409 で拒否して順序を教える」を採る。支払を過払いへ
     * 振り替える案も、幽霊行に印を付けて通す案も、現場が押せる 1 クリックで
     * 金額の再計算が必要な状態を新規に作ってしまう。オーナーの運用は
     * 「間違ったら取消して計算し直す・人手前提」なので、不可逆な副作用が起きる前に
     * 止めて、正しい順序（支払取消 → 作廃）を画面に出すほうが運用に合う。</p>
     *
     * <p>支払取消は ADMIN 限定・作廃は現場が押せる、という権限の段差はそのまま残す。
     * 段差そのものは正しく（金を戻す操作のほうが重い）、問題は段差の存在が
     * どこにも書かれていなかったことだった。文言でそれを埋める。</p>
     */
    public void assertSlipVoidableForPayable(Slip slip) {
        if (slip == null || slip.getId() == null) {
            return;
        }
        PurchasePayable payable = purchasePayableMapper.findBySlipId(slip.getId());
        if (payable == null || "CANCELLED".equals(payable.getStatus())) {
            return;
        }
        BigDecimal paid = nz(payable.getPaidAmount());
        if (paid.compareTo(BigDecimal.ZERO) <= 0) {
            return;
        }
        throw new IllegalStateException(String.format(
                "伝票No.%s（%s）は買掛金 %s円 のうち %s円 が支払済みのため作廃できません。"
                        + "先に「買掛金」画面で該当の支払を取り消してから作廃してください"
                        + "（支払取消は管理者権限が必要です）。",
                slip.getSlipNo(), payable.getCustomerName(),
                nz(payable.getAmount()).toPlainString(), paid.toPlainString()));
    }

    // ========== 事後の支払方法・売買の訂正（裁定 266〔仮番〕・大王 2026-11-11） ==========

    /** 事後の訂正の前に撮る写し: 元の出納帳の行と、関わる日（伝票の日・元の行の日）の現金の行 */
    public record AfterChangeSnapshot(Long slipId, Long oldEntryId, LocalDate oldEntryDate,
                                      LocalDateTime oldConfirmedAt,
                                      Map<LocalDate, List<CashSpentService.Row>> rowsBefore) {
        public boolean confirmed() { return oldEntryId != null; }
    }

    /**
     * 事後の訂正の門: 月結・振込の買掛金に<b>本当に払った記録</b>（取り消されていない支払の配分）があれば止める。
     * その支払を黙って外すと、払った金がどの伝票にも付かず、現金へ直した行と二重に数えられる。
     * 先に「買掛金」画面でその支払を取り消してもらう（支払取消は管理者）。
     */
    public void assertNoRealPaymentForAfterChange(Slip slip) {
        if (slip == null || slip.getId() == null) return;
        PurchasePayable found = purchasePayableMapper.findBySlipId(slip.getId());
        if (found == null || found.getId() == null) return;
        // 支払の記録（PayableService.recordPayment の findOpenForUpdate）と同じ行ロックを先に取り、訂正が終わる（外の取引の commit）まで持つ。
        // ロック無しで数えると、数えた直後に並行の支払が commit され、その配分を残したまま買掛金を CANCELLED にしてしまう（Codex #1536 P1）
        PurchasePayable locked = purchasePayableMapper.selectByIdForUpdate(found.getId());
        String block = realPaymentBlockOf(slip, locked);
        if (block != null) throw new IllegalStateException(block);
    }

    /** 上の門の文言（止めないなら null）。画面の下見でも同じ文を出す —— 投げない版（下見の取引を rollback-only にしない）・ロックは取らない */
    @org.springframework.transaction.annotation.Transactional(readOnly = true)
    public String realPaymentBlockMessage(Slip slip) {
        if (slip == null || slip.getId() == null) return null;
        return realPaymentBlockOf(slip, purchasePayableMapper.findBySlipId(slip.getId()));
    }

    private String realPaymentBlockOf(Slip slip, PurchasePayable payable) {
        if (payable == null || "CANCELLED".equals(payable.getStatus()) || payable.getId() == null) return null;
        if (purchasePaymentMapper.countActiveAllocationsForPayable(payable.getId()) == 0) return null;
        return String.format(
                "伝票No.%s は「買掛金」画面で支払の記録（%s円 支払済み）があるため、支払方法を変えられません。"
                        + "先に「買掛金」画面でその支払を取り消してから、もう一度変えてください"
                        + "（支払取消は管理者権限が必要です）。",
                slip.getSlipNo(), nz(payable.getPaidAmount()).toPlainString());
    }

    /** 下見用: その伝票の出納帳の行（無ければ null） */
    @org.springframework.transaction.annotation.Transactional(readOnly = true)
    public CashLedgerEntry ledgerEntryOf(Long slipId) {
        return ledgerMapper.findBySlipId(slipId);
    }

    /** 下見用: その日が結算済みか */
    @org.springframework.transaction.annotation.Transactional(readOnly = true)
    public boolean isDayClosed(LocalDate date) {
        DailyCashCount c = date == null ? null : cashCountMapper.findByDate(date);
        return c != null && c.getClosedAt() != null;
    }

    /** 下見用: 買掛金の状態（無ければ null） */
    @org.springframework.transaction.annotation.Transactional(readOnly = true)
    public String payableStatusOf(Long slipId) {
        PurchasePayable p = purchasePayableMapper.findBySlipId(slipId);
        return p == null ? null : p.getStatus();
    }

    public AfterChangeSnapshot snapshotForAfterChange(Slip slip) {
        CashLedgerEntry e = ledgerMapper.findBySlipId(slip.getId());
        Set<LocalDate> days = new java.util.TreeSet<>();
        if (slip.getTransactionDate() != null) days.add(slip.getTransactionDate().toLocalDate());
        if (e != null && e.getEntryDate() != null) days.add(e.getEntryDate());
        Map<LocalDate, List<CashSpentService.Row>> rows = new java.util.LinkedHashMap<>();
        for (LocalDate d : days) rows.put(d, cashRowsOf(d));
        return new AfterChangeSnapshot(slip.getId(), e != null ? e.getId() : null,
                e != null ? e.getEntryDate() : null, e != null ? e.getConfirmedAt() : null, rows);
    }

    /** 訂正のために出納帳から一度外す（在庫・買掛金・状態を戻す）。CANCEL の監査は書かない —— 監査は AFTER_CHANGE 1 本 */
    public String detachLedgerForAfterChange(Long slipId, String operator) {
        return doCancelLedgerBySlipId(slipId, operator, null);
    }

    /**
     * 訂正で要らなくなった買掛金を取り消す（現金へ直した・後日払いをやめた）。
     * 支払済みのまま残っている行（補録の「支払済」等・配分なし）も取り消し、paid_at／paid_by を空へ戻す。
     * 本当の支払の配分がある行は {@link #assertNoRealPaymentForAfterChange} が先に止めている
     */
    public void releasePayableForAfterChange(Long slipId) {
        PurchasePayable p = purchasePayableMapper.findBySlipId(slipId);
        if (p == null || "CANCELLED".equals(p.getStatus())) return;
        purchasePayableMapper.update(null, new LambdaUpdateWrapper<PurchasePayable>()
                .eq(PurchasePayable::getId, p.getId())
                .set(PurchasePayable::getStatus, "CANCELLED")
                .set(PurchasePayable::getPaidAmount, BigDecimal.ZERO)
                .set(PurchasePayable::getPaidAt, null)
                .set(PurchasePayable::getPaidBy, null)
                .set(PurchasePayable::getUpdatedAt, LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE)));
        log.info("事後の訂正で買掛金を取消: payableId={} slipId={} status={}", p.getId(), slipId, p.getStatus());
    }

    /**
     * 入れ直した出納帳の行を、元の行が居た日へ戻す（人が「別の日へ移す」で移していた行は移した日のまま）。
     * 後日払いだった行は支払日に居たので戻さない（伝票の日が正しい）
     */
    public void restoreEntryDateForAfterChange(Long slipId, LocalDate entryDate) {
        CashLedgerEntry now = ledgerMapper.findBySlipId(slipId);
        if (now == null || entryDate == null || entryDate.equals(now.getEntryDate())) return;
        ledgerMapper.update(null, new LambdaUpdateWrapper<CashLedgerEntry>()
                .eq(CashLedgerEntry::getId, now.getId())
                .set(CashLedgerEntry::getEntryDate, entryDate));
    }

    /**
     * 事後の訂正の監査（cash_audit_log・LEDGER／AFTER_CHANGE）。関わる日ごとに、この伝票の束の現金の出が
     * 前後でいくら動いたか（expectedDelta・取消と同じ向き: 出が減れば +）を 1 行ずつ。動かなかった日は書かない
     * （月結↔振込など現金に関わらない訂正は日結に出ない）。結算後なら「結算後の変更」に並ぶ
     */
    public void auditAfterChange(AfterChangeSnapshot snap, Slip slipAfter, String change, String from, String to,
                                 String label, String operator) {
        CashLedgerEntry now = ledgerMapper.findBySlipId(snap.slipId());
        Set<LocalDate> days = new java.util.TreeSet<>(snap.rowsBefore().keySet());
        if (now != null && now.getEntryDate() != null) days.add(now.getEntryDate());
        for (LocalDate day : days) {
            List<CashSpentService.Row> before = snap.rowsBefore().getOrDefault(day, List.of());
            List<CashSpentService.Row> after = cashRowsOf(day);
            Set<Long> members = new java.util.HashSet<>(bundleMembers(before, snap.slipId()));
            members.addAll(bundleMembers(after, snap.slipId()));
            if (members.isEmpty()) continue;
            int v = dayFormulaVersion(day);
            BigDecimal delta = bundleSpent(before, members, v).subtract(bundleSpent(after, members, v));
            if (delta.signum() == 0) continue;
            Long entityId = now != null ? now.getId() : snap.oldEntryId();
            cashAuditLogMapper.insert(CashAuditLog.builder()
                    .entityType("LEDGER")
                    .entityId(entityId)
                    .action("AFTER_CHANGE")
                    .entryDate(day)
                    .amount(slipAfter.getTotalAmount())
                    .detail(String.format("slipId=%s slipNo=%s change=%s from=%s to=%s expectedDelta=%s reason=No.%s %s",
                            snap.slipId(), slipAfter.getSlipNo(), change, from, to, delta,
                            slipAfter.getSlipNo(), label))
                    .operatorName(operator)
                    .createdAt(LocalDateTime.now())
                    .build());
        }
    }

    private static final java.util.regex.Pattern AFTER_CHANGE_DELTA = java.util.regex.Pattern.compile("expectedDelta=(-?[0-9]+(?:\\.[0-9]+)?)");

    static BigDecimal afterChangeDelta(String detail) {
        if (detail == null) return null;
        java.util.regex.Matcher m = AFTER_CHANGE_DELTA.matcher(detail);
        return m.find() ? new BigDecimal(m.group(1)) : null;
    }

    public boolean isSlipConfirmed(Long slipId) {
        return ledgerMapper.existsBySlipId(slipId);
    }

    public List<CashLedgerEntry> getLedgerEntries(LocalDate date) {
        List<CashLedgerEntry> entries = ledgerMapper.findByDate(date);
        enrichLedgerSequences(entries);
        return entries;
    }

    public List<CashLedgerEntry> getLedgerEntriesByRange(LocalDate dateFrom, LocalDate dateTo) {
        List<CashLedgerEntry> entries = ledgerMapper.findByDateRange(dateFrom, dateTo);
        enrichLedgerSequences(entries);
        return entries;
    }

    /**
     * 出納帳の行に「当日 N 件目」「その顧客の N 回目」を後置充填する。
     *
     * <p>出納帳は前まで前端で「記帳された順の通番」を振っていた。だが取引履歴は
     * 伝票番号順の「当日 N 件目」を出しており、記帳の順番と開単の順番は一致しない
     * （記帳していない伝票は出納帳に現れないので、件数自体もずれる）。
     * その結果、同じ 1 枚の伝票について二つの画面が違う番号を答えていた。</p>
     *
     * <p>口径は SQL に一本化する — ここは取引履歴と同一の
     * {@link com.scrapmetalrecycling.mapper.SlipMapper#findDaySequences} /
     * {@link com.scrapmetalrecycling.mapper.SlipMapper#findCustomerSequences} を呼ぶだけ。
     * Java 側で数え直さないので、片方の画面だけ数え方が変わる事故が起こせない。</p>
     *
     * <p>失敗しても出納帳自体は壊さない（null のまま = 前端で「—」）。</p>
     */
    private void enrichLedgerSequences(List<CashLedgerEntry> entries) {
        if (entries == null || entries.isEmpty()) {
            return;
        }
        // 下の登録番号の充填でも同じ伝票を使う（同じ 1,800 枚を 2 回読んでいた・2026-10-30 実測 37ms）
        List<Slip> fetchedSlips = null;
        try {
            List<Long> slipIds = entries.stream()
                    .map(CashLedgerEntry::getSlipId)
                    .filter(java.util.Objects::nonNull)
                    .distinct()
                    .toList();
            if (slipIds.isEmpty()) {
                return;
            }
            List<Slip> slips = slipMapper.selectBatchIds(slipIds);
            fetchedSlips = slips;

            // 現れた日だけを集める（最小日〜最大日の一続きにしない —— 理由は
            // SlipMapper.findDaySequences の注記に実測つきで書いてある）。
            java.util.LinkedHashSet<LocalDate> days = new java.util.LinkedHashSet<>();
            Set<Long> customerIds = new java.util.HashSet<>();
            for (Slip s : slips) {
                if (s.getTransactionDate() != null) {
                    days.add(s.getTransactionDate().toLocalDate());
                }
                if (s.getCustomerId() != null) customerIds.add(s.getCustomerId());
            }

            if (!days.isEmpty()) {
                Map<Long, Integer> daySeq = new HashMap<>();
                for (Map<String, Object> row : slipMapper.findDaySequences(new java.util.ArrayList<>(days))) {
                    daySeq.put(((Number) row.get("id")).longValue(), ((Number) row.get("seq")).intValue());
                }
                for (CashLedgerEntry e : entries) {
                    e.setDaySeq(daySeq.get(e.getSlipId()));
                }
            }

            // 摘要(品目名)の後置充填。大王の実物の出納帳は摘要で「誰から何を買ったか」が
            // 一行で読めるのが要点で、これが無いと行ごとにモーダルを開くことになる。
            // 既存の findBySlipIds を再利用する（新しい SQL を足さない）。
            Map<Long, List<String>> namesBySlip = new HashMap<>();
            for (SlipItem si : slipItemMapper.findBySlipIds(slipIds)) {
                if (si.getSlipId() == null) continue;
                String nm = si.getProductName();
                if (nm == null || nm.isBlank()) continue;
                namesBySlip.computeIfAbsent(si.getSlipId(), k -> new java.util.ArrayList<>()).add(nm);
            }
            for (CashLedgerEntry e : entries) {
                List<String> names = namesBySlip.get(e.getSlipId());
                if (names != null && !names.isEmpty()) {
                    e.setItemSummary(String.join("、", names));
                }
            }

            // 情報未提供の差し引き（扣税・裁定 49-3）を行へ貼る。
            // 🔴 <b>貸方金額は触らない</b> —— あれは既に引いた後で、現金箱とそのまま突き合う。
            //    ここで足すのは「なぜ少ないのか」を言う小札の材料だけ。列も行も増やさない。
            // ⚠️ 伝票は 527 行で既に 1 回引いてある（`slips`）。ここで引き直さない
            Map<Long, Slip> slipById = new HashMap<>();
            for (Slip sl : slips) {
                if (sl != null && sl.getId() != null) slipById.put(sl.getId(), sl);
            }
            for (CashLedgerEntry e : entries) {
                Slip sl = slipById.get(e.getSlipId());
                if (sl == null) continue;
                e.setInfoProvisionStatus(sl.getInfoProvisionStatus());
                e.setTransitionalRate(sl.getTransitionalRate());
                e.setDeductionAmount(sl.getDeductionAmount());
                // 後日払いを支払った日の行。帳簿の支払方法は CASH（その日に現金が出た）だが、
                // 支払欄は「後日払い」と名乗る（草稿 ⑤）
                if (PayLaterRule.isPayLater(sl.getPaymentMethod())) e.setPayLater(Boolean.TRUE);
            }

            // 買掛金の状態を行へ貼る。大王「万一払い終わっていない月結・振込があれば、
            // 業務上それが分かるように」。帳簿では現金も月結も振込も同じ顔で並ぶが、
            // 現金は渡した瞬間に完了、後二者は後日払う約束なので、そこを見分けられるようにする。
            //
            // ⚠️ 1 伝票に買掛金が複数付くことは通常無いが、あっても壊れないよう
            //    「未払が 1 本でもあれば未払」を優先して畳む（残額は合計）。
            //    PAID だけが並ぶ伝票は PAID。null は「そもそも債務が立っていない」で意味が違う。
            Map<Long, String> payableStatusBySlip = new HashMap<>();
            Map<Long, BigDecimal> payableRemainBySlip = new HashMap<>();
            for (PurchasePayable p : nzList(purchasePayableMapper.findBySlipIds(slipIds))) {
                if (p.getSlipId() == null) continue;
                BigDecimal amt = p.getAmount() == null ? BigDecimal.ZERO : p.getAmount();
                BigDecimal paid = p.getPaidAmount() == null ? BigDecimal.ZERO : p.getPaidAmount();
                payableRemainBySlip.merge(p.getSlipId(), amt.subtract(paid), BigDecimal::add);
                payableStatusBySlip.merge(p.getSlipId(), p.getStatus(),
                        (prev, cur) -> isOpenPayableStatus(prev) ? prev : (isOpenPayableStatus(cur) ? cur : prev));
            }
            for (CashLedgerEntry e : entries) {
                e.setPayableStatus(payableStatusBySlip.get(e.getSlipId()));
                e.setPayableRemaining(payableRemainBySlip.get(e.getSlipId()));
            }

            if (!customerIds.isEmpty()) {
                Map<Long, Integer> custSeq = new HashMap<>();
                Map<Long, Boolean> firstVisit = new HashMap<>();
                for (Map<String, Object> row : slipMapper.findCustomerSequences(List.copyOf(customerIds))) {
                    custSeq.put(((Number) row.get("id")).longValue(), ((Number) row.get("seq")).intValue());
                    firstVisit.put(((Number) row.get("id")).longValue(), Boolean.TRUE.equals(row.get("first_visit")));
                }
                for (CashLedgerEntry e : entries) {
                    e.setCustomerSeq(custSeq.get(e.getSlipId()));
                    e.setCustomerFirstVisit(firstVisit.get(e.getSlipId()));
                }
            }
        } catch (Exception ex) {
            log.warn("出納帳の序号充填に失敗（表示は—のまま継続）: {}", ex.getMessage());
        }
        // 登録番号は別の try —— ここが失敗しても上の序号・摘要・未払は残す
        try {
            fillInvoiceRegistrations(entries, fetchedSlips);
        } catch (Exception ex) {
            log.warn("出納帳の登録番号の充填に失敗（番号なしで表示を継続）: {}", ex.getClass().getSimpleName());
        }
    }

    /**
     * 行へ相手の登録番号を貼る（大王 09-27）。出どころの順:
     * ① その伝票を最後に刷ったときの控え（{@code slip_print_snapshots} の {@code customerInvoiceRegistration} ＝紙に載った番号）
     * ② 控えが無い（まだ刷っていない・旧データ）なら顧客マスタの {@code invoice_registration}
     *    （国税庁で登録なしと確かめた {@code VERIFIED_NOT_FOUND} の番号は除く・大王 2026-10-23）。
     * どちらも {@link com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer} で T+13 桁の形に揃い、揃わなければ貼らない。
     */
    void fillInvoiceRegistrations(List<CashLedgerEntry> entries) {
        fillInvoiceRegistrations(entries, null);
    }

    /** {@code slips} は呼び出し側で読んだ伝票（null なら自分で読む） */
    private void fillInvoiceRegistrations(List<CashLedgerEntry> entries, List<Slip> slips) {
        List<Long> slipIds = entries.stream().map(CashLedgerEntry::getSlipId)
                .filter(java.util.Objects::nonNull).distinct().toList();
        if (slipIds.isEmpty()) return;
        Map<Long, String> fromSnapshot = new HashMap<>();
        // 控えの本文（署名 PNG 入り）は運ばない —— 番号だけを SQL で抜く（2026-10-25 月表示の OOM）
        for (Map<String, Object> row : nzList(slipMapper.findLatestPrintedRegistration(slipIds))) {
            Object id = row.get("slipId");
            Object raw = row.get("registration");
            if (id == null || raw == null) continue;
            String reg = validRegistration(raw.toString());
            if (reg != null) fromSnapshot.put(((Number) id).longValue(), reg);
        }
        Map<Long, Long> customerBySlip = new HashMap<>();
        for (Slip s : nzList(slips != null ? slips : slipMapper.selectBatchIds(slipIds))) {
            // 番号を刷らない伝票（個人名義・客が番号違い）は顧客マスタの番号で補わない（V192〔仮番〕）
            if (s != null && s.getId() != null && s.getCustomerId() != null
                    && !com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer.isSuppressed(s.getInvoiceNumberSuppressed())) {
                customerBySlip.put(s.getId(), s.getCustomerId());
            }
        }
        Map<Long, String> fromMaster = new HashMap<>();
        if (!customerBySlip.isEmpty()) {
            for (Customer c : nzList(customerMapper.selectBatchIds(new java.util.HashSet<>(customerBySlip.values())))) {
                // 国税庁で登録が無いと確かめた番号は載せない（伝票の宛名と同じ・大王 2026-10-23）
                String reg = c == null ? null : com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer
                        .printableOrNull(c.getInvoiceRegistration(), c.getInvoiceRegistrationStatus(), c.getCustomerKind());
                if (reg != null) fromMaster.put(c.getId(), reg);
            }
        }
        for (CashLedgerEntry e : entries) {
            if (e.getSlipId() == null) continue;
            String reg = fromSnapshot.get(e.getSlipId());
            if (reg == null) {
                Long cid = customerBySlip.get(e.getSlipId());
                reg = cid == null ? null : fromMaster.get(cid);
            }
            e.setInvoiceRegistration(reg);
        }
    }

    private static String validRegistration(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String n = com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer.normalize(raw);
        return n != null && com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer.isValid(n) ? n : null;
    }

    /** まだ払い終わっていない買掛金の状態か（畳むときはこちらを優先して残す） */
    private static boolean isOpenPayableStatus(String status) {
        return "UNPAID".equals(status) || "PARTIAL".equals(status);
    }

    /** null を空リストに畳む（この充填は失敗しても出納帳本体を壊さない方針なので） */
    private static <T> List<T> nzList(List<T> list) {
        return list == null ? List.of() : list;
    }

    public List<CashDeposit> getDepositsByRange(LocalDate dateFrom, LocalDate dateTo) {
        return depositMapper.findByDateRange(dateFrom, dateTo);
    }

    public List<CashExpense> getExpensesByRange(LocalDate dateFrom, LocalDate dateTo) {
        List<CashExpense> rows = expenseMapper.findByDateRange(dateFrom, dateTo);
        projectExpenseCashLinks(rows);
        return rows;
    }

    public Map<String, Object> getRangeSummary(LocalDate dateFrom, LocalDate dateTo) {
        cashControlService.requireLegacyAmountReadAllowed(dateFrom, dateTo);
        // 手元（仕入用）の入金だけ。経費用(EXPENSE_FUND)は小口現金の財布なので混ぜない
        BigDecimal totalDeposits = nz(depositMapper.sumPurchaseFundByDateRange(dateFrom, dateTo));
        BigDecimal totalSlipPayments = nz(ledgerMapper.sumByDateRange(dateFrom, dateTo));
        // 現金口径: 理論残高に算入するのはCASH記帳のみ（V7）。実付額＝出納帳の現金合計 − 印紙控除（CashSpentService・日結と同一）
        BigDecimal cashLedgerGross = nz(ledgerMapper.sumCashByDateRange(dateFrom, dateTo));
        BigDecimal stampDeductionTotal = nz(spentService.stampDeduction(dateFrom, dateTo));
        BigDecimal totalCashSlipPayments = cashLedgerGross.subtract(stampDeductionTotal);
        BigDecimal totalExpenses = nz(expenseMapper.sumByDateRange(dateFrom, dateTo));
        // Fix2: ACTIVE な現金（CASH）買掛金支払も現金を減らす（TRANSFER・取消済みは対象外）
        BigDecimal totalCashPayablePayments = nz(purchasePaymentMapper.sumCashByDateRange(dateFrom, dateTo));
        long ledgerCount = ledgerMapper.findByDateRange(dateFrom, dateTo).size();

        // 経費は式に入れない — 経費は小口現金（専用の財布）から出る。手元の現金は動かない。
        // 大王の定義: 手元にあるはず ＝ 入れた現金 − 伝票支払（現金）
        // 買掛金の現金支払は式に入れない（大王 2026-10-08: 買掛に現金支払は無い）。字段は参考として返す
        BigDecimal expectedRemaining = totalDeposits.subtract(totalCashSlipPayments);

        Map<String, Object> summary = new HashMap<>();
        summary.put("cashSlipLedgerAmount", cashLedgerGross);
        summary.put("stampDeductionTotal", stampDeductionTotal);
        // 期間は新口径で一本化（買掛の現金支払は式に入れない）。式の帯が買掛の項を出さないよう版を明示する
        summary.put("formulaVersion", 2);
        summary.put("dateFrom", dateFrom.toString());
        summary.put("dateTo", dateTo.toString());
        summary.put("totalDeposits", totalDeposits);
        summary.put("totalSlipPayments", totalSlipPayments);
        summary.put("totalCashSlipPayments", totalCashSlipPayments);
        summary.put("totalExpenses", totalExpenses);
        summary.put("totalCashPayablePayments", totalCashPayablePayments);
        summary.put("ledgerCount", ledgerCount);
        summary.put("expectedRemaining", expectedRemaining);
        return summary;
    }

    /** 取消の理由の上限（cash_audit_log.detail は TEXT だが、画面と合わせて 200 字） */
    public static final int LEDGER_CANCEL_REASON_MAX = 200;

    /** 理由を必須にして整える。空・空白だけ・長すぎは 400（IllegalArgumentException）。 */
    static String requireCancelReason(String reason) {
        String r = reason == null ? "" : reason.trim();
        if (r.isEmpty()) {
            throw new IllegalArgumentException("取消の理由を入力してください");
        }
        if (r.length() > LEDGER_CANCEL_REASON_MAX) {
            throw new IllegalArgumentException("取消の理由は" + LEDGER_CANCEL_REASON_MAX + "文字以内で入力してください");
        }
        return r;
    }

    /**
     * 記帳取消（出納帳エントリID指定）。<b>理由つき・監査つき</b>（大王 2026-10-07: 操作員にも開く代わりに
     * 必ず誰が・いつ・なぜを残す）。監査（cash_audit_log）は取消と同一トランザクション —— 書けなければ取消ごと戻る。
     * @return 買掛金を取消せなかった場合の警告文（呼び出し側が画面に出す）。無ければ null
     */
    public String cancelLedgerEntry(Long id, String operator, String reason) {
        return doCancelLedgerEntry(id, operator, requireCancelReason(reason));
    }

    /** 監査なし版（内部の自動取消・既存の単体テスト用）。画面・API は理由つき版を使うこと */
    public String cancelLedgerEntry(Long id, String operator) {
        return doCancelLedgerEntry(id, operator, null);
    }

    private String doCancelLedgerEntry(Long id, String operator, String auditedReason) {
        String payableWarning = null;
        CashLedgerEntry entry = ledgerMapper.selectById(id);
        if (entry != null) {
            List<CashSpentService.Row> rowsBefore = auditedReason != null ? cashRowsOf(entry.getEntryDate()) : null;
            PurchasePayable payableBefore = purchasePayableMapper.findBySlipId(entry.getSlipId());
            // 在庫入庫トランザクション削除
            int inventoryRows = inventoryService.reverseInboundByLedgerEntry(id);
            // 後日払いは支払を取り消しても品物は残る（入庫は印刷の日の物）。出納帳由来の入庫しか無かった伝票は立て直す
            inventoryService.syncPayLaterInbound(slipMapper.selectById(entry.getSlipId()));

            // 買掛金ロールバック（未払いのみCANCELLED、支払済みは保留 + 警告文）
            payableWarning = cancelPayableForSlip(entry.getSlipId());

            // 伝票ステータスを印刷済みに戻す
            Slip slip = slipMapper.selectById(entry.getSlipId());
            if (slip != null && "LEDGER_CONFIRMED".equals(slip.getStatus())) {
                revertSlipToPrintedClearingLedgerConfirmedAt(slip);

                // 監査ログ記録
                slipAuditService.logAction(slip, "CANCEL_LEDGER", null, operator);
            }
            ledgerMapper.deleteById(id);
            if (auditedReason != null) {
                auditLedgerCancel(entry, slip, operator, auditedReason, inventoryRows, payableBefore, payableWarning,
                        rowsBefore);
            }
            return payableWarning;
        }
        ledgerMapper.deleteById(id);
        return payableWarning;
    }

    /** 取消の監査 1 行（人・時刻・理由・金額・撤庫存／買掛の結果）。取消と同一トランザクション */
    private void auditLedgerCancel(CashLedgerEntry entry, Slip slip, String operator, String reason,
                                   int inventoryRows, PurchasePayable payableBefore, String payableWarning,
                                   List<CashSpentService.Row> rowsBefore) {
        PurchasePayable after = purchasePayableMapper.findBySlipId(entry.getSlipId());
        // あるべき残高（新式）がこの取消でいくら動いたか。束の印紙控除が変わる分まで含めて、この伝票の束（1 回の取引）の
        // 前後の実付額の差で取る。日全体の合計で比べると、同じ日の別の伝票の記入・取消が間に入ったとき混ざる
        BigDecimal expectedDelta = null;
        if (rowsBefore != null) {
            Set<Long> members = bundleMembers(rowsBefore, entry.getSlipId());
            int v = dayFormulaVersion(entry.getEntryDate());
            expectedDelta = bundleSpent(rowsBefore, members, v).subtract(bundleSpent(cashRowsOf(entry.getEntryDate()), members, v));
        }
        String payable = payableBefore == null ? "none"
                : payableBefore.getStatus() + "->" + (after == null ? "none" : after.getStatus())
                + (payableWarning != null ? " kept(warning)" : "");
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("LEDGER")
                .entityId(entry.getId())
                .action("CANCEL")
                .entryDate(entry.getEntryDate())
                .amount(entry.getAmount())
                .detail(String.format("slipId=%s slipNo=%s method=%s inventoryRowsRemoved=%d payable=%s expectedDelta=%s reason=%s",
                        entry.getSlipId(), slip != null ? slip.getSlipNo() : null, entry.getPaymentMethod(),
                        inventoryRows, payable, expectedDelta, reason))
                .operatorName(operator)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("出納帳の記入を取消: ledgerId={} slipId={} amount={} by={} reasonLength={}",
                entry.getId(), entry.getSlipId(), entry.getAmount(), operator, reason == null ? 0 : reason.length());
    }

    /** その日の現金の仕入の実付額の行（新式の ③ と同じ口径: 伝票合計 − 束ごとの印紙控除） */
    private List<CashSpentService.Row> cashRowsOf(LocalDate date) {
        return date == null ? List.of() : spentService.rows(date, date);
    }

    /**
     * その伝票と同じ束（1 回の取引）にいる伝票の id。現金の行でなければ空（＝残高の式に入らない）。
     * 前後を「束の頭」でなく顔ぶれで比べる —— 拆单の頭が取消で入れ替わっても、同じ伝票たちを比べられるように
     */
    static Set<Long> bundleMembers(List<CashSpentService.Row> rows, Long slipId) {
        Long head = null;
        for (CashSpentService.Row r : rows) {
            if (java.util.Objects.equals(r.slipId(), slipId)) { head = r.headSlipId(); break; }
        }
        Set<Long> members = new java.util.HashSet<>();
        if (head == null) return members;
        for (CashSpentService.Row r : rows) {
            if (java.util.Objects.equals(r.headSlipId(), head)) members.add(r.slipId());
        }
        members.add(slipId);
        return members;
    }

    /** その日の式の版: 結算済みなら結算した時の版、未結算なら今の版（第 3 版） */
    private int dayFormulaVersion(LocalDate date) {
        DailyCashCount c = date == null ? null : cashCountMapper.findByDate(date);
        return c != null ? formulaVersionOf(c) : CURRENT_FORMULA_VERSION;
    }

    /**
     * 顔ぶれの伝票が ③ に入る額: 第 3 版は伝票合計（出納帳の記入額）、第 2 版以前は実付額（印紙控除後）。
     * あるべき残高の動き（取消・補記・別の日へ移す）をその日の式に合わせるため
     */
    static BigDecimal bundleSpent(List<CashSpentService.Row> rows, Set<Long> members, int formulaVersion) {
        if (formulaVersion < 3) return bundleNet(rows, members);
        BigDecimal sum = BigDecimal.ZERO;
        for (CashSpentService.Row r : rows) {
            if (members.contains(r.slipId()) && r.ledgerAmount() != null) sum = sum.add(r.ledgerAmount());
        }
        return sum;
    }

    /** 顔ぶれの伝票の実付額の合計 */
    static BigDecimal bundleNet(List<CashSpentService.Row> rows, Set<Long> members) {
        BigDecimal sum = BigDecimal.ZERO;
        for (CashSpentService.Row r : rows) {
            if (members.contains(r.slipId())) sum = sum.add(r.amount());
        }
        return sum;
    }

    /**
     * 今日の精算の「補記」（v3 ③）: 印刷済み・未記入の伝票を出納帳へ記入し、<b>誰が・いつ補記したか</b>を
     * cash_audit_log（LEDGER / ADD）へ残す。記入そのものは通常の記入と同じ（金額は伝票のまま）。
     * 「今日の変更」に補記を並べるための記録で、伝票ごとの通常の記入（開単・印刷画面から）は記録しない。
     */
    public LedgerConfirmOutcome supplementLedgerEntry(Long slipId, String operator) {
        // 先に伝票の行を押さえる（記入本体と同じ順。前後の実付額の間に同じ伝票の記入が割り込まない）
        Slip slip = slipMapper.selectByIdForUpdate(slipId);
        LocalDate day = slip != null && slip.getTransactionDate() != null ? slip.getTransactionDate().toLocalDate() : null;
        List<CashSpentService.Row> rowsBefore = day != null ? cashRowsOf(day) : null;
        LedgerConfirmOutcome outcome = confirmSlipToLedgerDetailed(slipId);
        CashLedgerEntry entry = outcome.entry();
        if (entry == null) return outcome;
        BigDecimal expectedDelta = null;
        if (rowsBefore != null && entry.getEntryDate() != null && entry.getEntryDate().equals(day)) {
            // 束（1 回の取引）だけで前後を比べる（同じ日の別の伝票の記入・取消が間に入っても混ざらない）
            List<CashSpentService.Row> rowsAfter = cashRowsOf(day);
            Set<Long> members = bundleMembers(rowsAfter, slipId);
            int v = dayFormulaVersion(day);
            expectedDelta = bundleSpent(rowsBefore, members, v).subtract(bundleSpent(rowsAfter, members, v));
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("LEDGER")
                .entityId(entry.getId())
                .action("ADD")
                .entryDate(entry.getEntryDate())
                .amount(entry.getAmount())
                .detail(String.format("slipId=%s slipNo=%s method=%s expectedDelta=%s",
                        entry.getSlipId(), slip != null ? slip.getSlipNo() : null, entry.getPaymentMethod(), expectedDelta))
                .operatorName(operator)
                .createdAt(LocalDateTime.now())
                .build());
        return outcome;
    }

    /** 別の日へ移せる範囲（大王 2026-10-18 第 7 批）: 今日から 31 日前まで・未来は不可 */
    public static final int MOVE_DAY_MAX_BACK = 31;

    /** 移す先の日の検査。同じ日・未来・31 日より前は 400 */
    static void requireMoveTarget(LocalDate source, LocalDate toDate, LocalDate today) {
        if (toDate == null) {
            throw new IllegalArgumentException("移す先の日を選んでください");
        }
        if (toDate.equals(source)) {
            throw new IllegalArgumentException("いまと同じ日には移せません");
        }
        if (toDate.isAfter(today)) {
            throw new IllegalArgumentException("未来の日へは移せません");
        }
        if (toDate.isBefore(today.minusDays(MOVE_DAY_MAX_BACK))) {
            throw new IllegalArgumentException(MOVE_DAY_MAX_BACK + "日より前の日へは移せません");
        }
    }

    /**
     * 現金日結 v3 ③ の「別の日へ移す」（大王 2026-10-18 第 7 批・跨日挪账）: 出納帳の記入を別の日へ付け替える。
     * 同じ束（1 回の取引・続き／拆单）でその日に記入されている伝票は<b>まとめて</b>移す（印紙控除が束で決まるため、
     * 片方だけ移すと両日の実付額が狂う）。対象は現金の仕入の行だけ。伝票・在庫・買掛には触れない。
     * 監査 LEDGER / MOVE を<b>元の日と移した先の日の 2 行</b>残す（どちらの日の「今日の変更」「結算後に変更」にも出る）。
     * 2 日の鍵は順序を固定して取る（入金の日付訂正と同じ）。読んだときの日のままでなければ 409（何も書かない）。
     */
    public Map<String, Object> moveLedgerEntry(Long id, LocalDate toDate, String reason, String operator) {
        String why = CashReplenishService.cleanReason(reason);
        CashLedgerEntry entry = id == null ? null : ledgerMapper.selectById(id);
        if (entry == null) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.NOT_FOUND, "LEDGER_NOT_FOUND",
                    "この記入は見つかりません（既に取り消された可能性があります）", Map.of());
        }
        LocalDate source = entry.getEntryDate();
        requireMoveTarget(source, toDate, com.scrapmetalrecycling.util.JstBusinessDate.today());
        lockDays(source, toDate);
        // 鍵を待つ間に別端末が先に移した／取り消した: 読んだ日のままでなければ 409（「現金の仕入だけ」と誤って言わない）
        if (ledgerMapper.selectCount(new com.baomidou.mybatisplus.core.conditions.query.QueryWrapper<CashLedgerEntry>()
                .eq("id", id).eq("entry_date", source)) == 0) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "LEDGER_CHANGED",
                    "この記入は別の画面で変更されました。表を読み直してください", Map.of());
        }
        List<CashSpentService.Row> sourceBefore = cashRowsOf(source);
        List<CashSpentService.Row> targetBefore = cashRowsOf(toDate);
        Set<Long> members = bundleMembers(sourceBefore, entry.getSlipId());
        if (members.isEmpty()) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "LEDGER_NOT_CASH_PURCHASE",
                    "現金の仕入の記入だけ別の日へ移せます", Map.of());
        }
        List<Long> ledgerIds = new java.util.ArrayList<>();
        List<Integer> slipNos = new java.util.ArrayList<>();
        BigDecimal moved = BigDecimal.ZERO;
        for (CashSpentService.Row r : sourceBefore) {
            if (!members.contains(r.slipId())) continue;
            ledgerIds.add(r.ledgerId());
            slipNos.add(r.slipNo());
            moved = moved.add(r.ledgerAmount());
        }
        int n = ledgerMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashLedgerEntry>()
                        .in("id", ledgerIds)
                        .eq("entry_date", source)
                        .set("entry_date", toDate));
        if (n != ledgerIds.size()) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "LEDGER_CHANGED",
                    "この記入は別の画面で変更されました。表を読み直してください", Map.of());
        }
        // あるべき残高の動き: 元の日は束の実付額が減った分だけ増え（+）、移した先の日は増えた分だけ減る（−）。束の顔ぶれで比べる
        // 第 3 版の日は伝票合計、第 2 版の日は実付額で動く（それぞれの日の式の版で見る）
        int sourceVersion = dayFormulaVersion(source);
        int targetVersion = dayFormulaVersion(toDate);
        BigDecimal sourceDelta = bundleSpent(sourceBefore, members, sourceVersion)
                .subtract(bundleSpent(cashRowsOf(source), members, sourceVersion));
        BigDecimal targetDelta = bundleSpent(targetBefore, members, targetVersion)
                .subtract(bundleSpent(cashRowsOf(toDate), members, targetVersion));
        LocalDateTime at = LocalDateTime.now();
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("LEDGER").entityId(entry.getId()).action("MOVE").entryDate(source).amount(moved)
                .detail(String.format("move to=%s slipNos=%s ledgerIds=%s expectedDelta=%s reason=%s",
                        toDate, joinIds(slipNos), joinIds(ledgerIds), sourceDelta, why))
                .operatorName(operator).createdAt(at).build());
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("LEDGER").entityId(entry.getId()).action("MOVE").entryDate(toDate).amount(moved)
                .detail(String.format("move from=%s slipNos=%s ledgerIds=%s expectedDelta=%s reason=%s",
                        source, joinIds(slipNos), joinIds(ledgerIds), targetDelta, why))
                .operatorName(operator).createdAt(at).build());
        log.info("出納帳の記入を別の日へ移す: ledgerIds={} {} -> {} amount={} by={}", ledgerIds, source, toDate, moved, operator);
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("from", source.toString());
        result.put("to", toDate.toString());
        result.put("ledgerIds", ledgerIds);
        result.put("slipNos", slipNos);
        result.put("amount", moved);
        result.put("fromDelta", sourceDelta);
        result.put("toDelta", targetDelta);
        return result;
    }

    private static String joinIds(List<?> ids) {
        return ids.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(","));
    }

    /** 後方互換: operatorなし版 */
    public String cancelLedgerEntry(Long id) {
        return cancelLedgerEntry(id, (String) null);
    }

    /**
     * 伝票IDで記帳を取り消す（理由つき・監査つき。画面から呼ぶ版）。
     * - 出納帳レコード削除 / 在庫入庫トランザクション削除 / 伝票ステータスをPRINTEDに戻す / 監査ログ記録
     *
     * @return 買掛金を取消せなかった場合の警告文（呼び出し側が画面に出す）。無ければ null
     */
    public String cancelLedgerBySlipId(Long slipId, String operator, String reason) {
        return doCancelLedgerBySlipId(slipId, operator, requireCancelReason(reason));
    }

    /** 監査なし版（作廃に伴う自動取消など、内部から）。操作者は渡せる場合に渡す */
    public String cancelLedgerBySlipId(Long slipId) {
        return doCancelLedgerBySlipId(slipId, null, null);
    }

    private String doCancelLedgerBySlipId(Long slipId, String operator, String auditedReason) {
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slipId);
        if (entry == null) {
            throw new IllegalStateException("この伝票は出納帳に記録されていません");
        }

        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) {
            throw new IllegalArgumentException("伝票が見つかりません: " + slipId);
        }

        List<CashSpentService.Row> rowsBefore = auditedReason != null ? cashRowsOf(entry.getEntryDate()) : null;
        PurchasePayable payableBefore = purchasePayableMapper.findBySlipId(slipId);
        // 在庫入庫トランザクション削除
        int inventoryRows = inventoryService.reverseInboundByLedgerEntry(entry.getId());
        inventoryService.syncPayLaterInbound(slip);

        // 買掛金ロールバック（未払いのみCANCELLED、支払済みは保留 + 警告文）
        String payableWarning = cancelPayableForSlip(slipId);

        // 伝票ステータスを印刷済みに戻す
        revertSlipToPrintedClearingLedgerConfirmedAt(slip);

        // 出納帳レコード削除
        ledgerMapper.deleteById(entry.getId());

        // 監査ログ（伝票側）。操作者を渡す（以前は null で「誰が」が残らなかった）
        slipAuditService.logAction(slip, "CANCEL_LEDGER", null, operator);
        if (auditedReason != null) {
            auditLedgerCancel(entry, slip, operator, auditedReason, inventoryRows, payableBefore, payableWarning,
                    rowsBefore);
        }

        return payableWarning;
    }

    // ========== その他費用 ==========

    /**
     * 経費を 1 件記録する。
     *
     * <p><b>accountId を渡す経路が本線</b> — 小口現金の記録フォームは正式科目を直接選ばせる。
     * その場合カテゴリ側の推測は一切せず、科目名をそのまま {@code category_name} へ写す。
     * この列は税理士へ渡す経費一覧 CSV の摘要列に<b>そのまま出る</b>ので、
     * ここに入れた文字がそのまま交付物の文字になる。だから正式科目名を入れる。</p>
     *
     * <p>以前は画面で選ぶ「カテゴリ」（{@code expense_categories}・別テーブル・16 件）の名前が
     * ここに入っていた。その結果 CSV には「昼食・飲料代」「ゴミ処分費」「銀行手数料」といった
     * 正式でない表記が出ており、27 件の正式科目名は<b>一度も交付物に現れていなかった</b>。</p>
     *
     * <p>accountId が無いとき（旧クライアント）は従来どおりカテゴリを受け取り、
     * 別名索引から科目を推測する。移行が終われば落とせる経路。</p>
     */
    public CashExpense addExpense(LocalDate date, Long categoryId, String categoryName,
                                   Long accountId, BigDecimal amount, String description,
                                   String operatorName) {
        return addExpense(date, null, categoryId, categoryName, accountId, amount, description, operatorName);
    }

    /** 領収書日つき（V135）。receiptDate は付款日 date とは別物で、残高・帰属月には影響しない。null=未入力 */
    public CashExpense addExpense(LocalDate date, LocalDate receiptDate, Long categoryId, String categoryName,
                                   Long accountId, BigDecimal amount, String description,
                                   String operatorName) {
        requireReceiptDateNotFuture(receiptDate);
        CashExpense expense = CashExpense.builder()
                .expenseDate(date)
                .receiptDate(receiptDate)
                .expenseTime(LocalDateTime.now())
                .categoryId(categoryId)
                .categoryName(categoryName)
                .amount(amount)
                .description(description)
                .operatorName(operatorName)
                .build();

        ExpenseAccount account = accountId != null ? expenseAccountMapper.selectById(accountId) : null;
        if (account != null) {
            // 人が正式科目を選んだ。推測の余地が無いので別名索引は通さない
            expense.setAccountId(account.getId());
            expense.setCategoryId(null);
            expense.setCategoryName(account.getName());
            expense.setClassifiedAt(LocalDateTime.now());
            // 「自動」ではない — 誰が決めたのかを残す
            expense.setClassifiedBy(operatorName == null || operatorName.isBlank() ? "手動" : operatorName);
        } else {
            // category_name は NOT NULL 列。新しい画面は accountId しか送らないので、
            // 科目 ID が失効していた（削除された等）ときにここへ落ちると null のまま
            // INSERT して制約違反の 500 になる。空文字で受けて記録自体は通す
            // — 未分類として残れば管理側が後から科目を付けられるが、
            // 500 で弾くと現場は経費を記録する手段を失う
            if (expense.getCategoryName() == null) {
                expense.setCategoryName("");
            }
            // 記録時の自動分類（大王指摘 2026-08-07: カテゴリを選んだのに帳簿は「未分類」だった）。
            // 別名に一致すればその場で科目が立つ。一致しなければ従来どおり未分類 —
            // 管理側が一度手で分類し別名を足せば、次からは自動で落ちる
            applyAutoClassification(expense);
        }
        expenseMapper.insert(expense);
        projectExpenseCashLinks(List.of(expense));
        return expense;
    }

    /** カテゴリ名（無ければ摘要）から科目を自動解決する。分類の原文優先順は classify と同一 */
    private void applyAutoClassification(CashExpense expense) {
        String text = expense.getCategoryName() != null && !expense.getCategoryName().isBlank()
                ? expense.getCategoryName() : expense.getDescription();
        Long accountId = expenseAccountService.resolveAccountIdFor(text);
        if (accountId != null) {
            expense.setAccountId(accountId);
            expense.setClassifiedAt(LocalDateTime.now());
            expense.setClassifiedBy("自動");
        }
    }

    /**
     * 費用の訂正（監査付き）。金額・日付・カテゴリ・摘要を直せる。
     *
     * <p>訂正前の姿を監査に残してから書き換える — 「いつの間にか数字が変わっていた」を
     * 作らないため。科目は、手動分類済み（classifiedBy が「自動」以外）なら守る。
     * 自動分類だったものはカテゴリ変更に追随して引き直す（一致しなくなれば未分類へ戻す —
     * 旧カテゴリの科目が残ると、税理士の科目別集計が新しいカテゴリと食い違う）。</p>
     */
    /** 領収書日が未来なのは入力ミス（票面の発行日は今日まで）。業務日はサーバーが決める */
    private void requireReceiptDateNotFuture(LocalDate receiptDate) {
        if (receiptDate == null) return;
        LocalDate serverDate = cashControlService.closingServerTime().businessDate();
        if (receiptDate.isAfter(serverDate)) {
            throw new CashControlException(org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY,
                    "CASH_RECEIPT_DATE_FUTURE", "領収書日は今日（" + serverDate + "）より後にできません");
        }
    }

    public CashExpense updateExpense(Long id, LocalDate date, Long categoryId, String categoryName,
                                     Long accountId, BigDecimal amount, String description,
                                     String operatorName) {
        return updateExpense(id, date, false, null, categoryId, categoryName, accountId, amount, description, operatorName);
    }

    /**
     * 領収書日つきの訂正（V135）。{@code receiptDateProvided=false}（旧クライアント・領収書日を送らない呼び出し）は
     * 既存の領収書日を<b>変えない</b>。true なら receiptDate（null=消す）で置き換える。
     * 領収書日は現金事実ではないので、現金支払済みの行でも直せる（金額・付款日の保護は従来どおり）。
     */
    public CashExpense updateExpense(Long id, LocalDate date, boolean receiptDateProvided, LocalDate receiptDate,
                                     Long categoryId, String categoryName,
                                     Long accountId, BigDecimal amount, String description,
                                     String operatorName) {
        CashExpense row = expenseMapper.selectById(id);
        if (row == null) {
            throw new IllegalArgumentException("費用が見つかりません: " + id);
        }
        if (receiptDateProvided) {
            requireReceiptDateNotFuture(receiptDate);
        }
        boolean changesCashFact = !java.util.Objects.equals(row.getExpenseDate(), date)
                || row.getAmount() == null || amount == null
                || row.getAmount().compareTo(amount) != 0;
        if (changesCashFact && expenseMapper.hasCashPayoutEvent(id)) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_EXPENSE_CASH_FACT_IMMUTABLE",
                    "現金支払済み費用の金額・日付は変更できません。現金返却を記録してください");
        }
        String before = String.format("date=%s receiptDate=%s amount=%s category=%s description=%s",
                row.getExpenseDate(), row.getReceiptDate(), row.getAmount(), row.getCategoryName(), row.getDescription());
        if (receiptDateProvided) {
            row.setReceiptDate(receiptDate);
        }

        ExpenseAccount account = accountId != null ? expenseAccountMapper.selectById(accountId) : null;
        if (account != null) {
            // 本線。科目を直接選び直したので推測しない。
            // <b>記録経路と同じ規則で書く</b> — 記録は科目、訂正はカテゴリ、という
            // ちぐはぐを作ると、新しい行を一度訂正しただけで科目が消える
            boolean accountChanged = !java.util.Objects.equals(row.getAccountId(), account.getId());

            row.setExpenseDate(date);
            row.setAmount(amount);
            row.setDescription(description);

            if (accountChanged) {
                row.setAccountId(account.getId());
                row.setCategoryId(null);
                // category_name は<b>税理士へ渡す経費一覧 CSV の摘要列そのもの</b>。
                // 科目を選び直したときだけ書き換える。同じ科目のまま金額や日付を直しただけで
                // 摘要が変わると、提出済みの月の CSV の文字が後から動く
                // （旧いカテゴリ名で記録された歴史行を金額訂正しただけで正式科目名に化ける）。
                row.setCategoryName(account.getName());
                row.setClassifiedAt(LocalDateTime.now());
                row.setClassifiedBy(operatorName == null || operatorName.isBlank() ? "手動" : operatorName);
            }
        } else {
            // 旧経路（カテゴリで直す）。category_name は NOT NULL 列 — 「カテゴリなし」は空文字
            categoryName = categoryName != null ? categoryName : "";
            boolean textChanged = !java.util.Objects.equals(row.getCategoryName(), categoryName)
                    || !java.util.Objects.equals(row.getDescription(), description);
            row.setExpenseDate(date);
            row.setCategoryId(categoryId);
            row.setCategoryName(categoryName);
            row.setAmount(amount);
            row.setDescription(description);
            if (textChanged && (row.getClassifiedBy() == null || "自動".equals(row.getClassifiedBy()))) {
                row.setAccountId(null);
                row.setClassifiedAt(null);
                row.setClassifiedBy(null);
                applyAutoClassification(row);
            }
        }
        // updateById は使わない — MyBatis Plus の既定更新戦略(NOT_NULL)は null を
        // SET 句から落とすため、「未分類へ戻す」「カテゴリ解除」が DB に一度も届かず、
        // API の返事と DB が食い違う（旧科目が税理士の科目別集計に残り続ける）。
        // null も必ず書くために全列を明示 set する（CustomerService の支払方法3列と同じ手）。
        expenseMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashExpense>()
                        .eq("id", row.getId())
                        .set("expense_date", row.getExpenseDate())
                        .set("receipt_date", row.getReceiptDate())
                        .set("category_id", row.getCategoryId())
                        .set("category_name", row.getCategoryName())
                        .set("amount", row.getAmount())
                        .set("description", row.getDescription())
                        .set("account_id", row.getAccountId())
                        .set("classified_at", row.getClassifiedAt())
                        .set("classified_by", row.getClassifiedBy()));

        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE")
                .entityId(row.getId())
                .action("UPDATE")
                .entryDate(row.getExpenseDate())
                .amount(row.getAmount())
                .detail("before: " + before)
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("費用を訂正: id={} {} -> date={} amount={} by={}",
                id, before, date, amount, operatorName);
        return row;
    }

    /**
     * 入金の訂正（金種で直す）。Q-20260926-16: 大王「每一笔存入都要看清面额、枚数、金额」。
     *
     * <p>金種内訳が来たら<b>内訳から合計を計算し直し</b>、9 列を書き換える（{@link #addDeposit} と同じ規則）。
     * 以前は金額だけを直す経路しか無く、直した瞬間に内訳を捨てていた —— 画面で面額を見せるようにした以上、
     * 訂正でも内訳を持ち続ける必要がある。内訳が来なければ従来どおり（金額だけの訂正・内訳は破棄）。</p>
     */
    public CashDeposit updateDeposit(Long id, LocalDate date, BigDecimal amount, String notes,
                                     String operatorName, CashDeposit denominations) {
        if (denominations == null) {
            return updateDeposit(id, date, amount, notes, operatorName);
        }
        cashControlService.requireLegacyWriteAllowed();
        CashDeposit row = depositMapper.findLiveById(id);
        if (row == null) {
            throw new IllegalArgumentException("入金が見つかりません: " + id);
        }
        LocalDate oldDate = row.getDepositDate();
        lockDays(oldDate, date);
        String before = depositAuditBefore(row) + " denominations=" + denominationSummary(row);
        BigDecimal fromCounts = denominationTotal(denominations);
        BigDecimal newAmount = fromCounts != null ? fromCounts : amount;
        if (newAmount == null || newAmount.signum() <= 0) {
            throw new IllegalArgumentException("金額は0より大きい値を指定してください");
        }
        var uw = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>()
                .eq("id", row.getId()).isNull("deleted_at")
                .set("deposit_date", date)
                .set("amount", newAmount)
                .set("notes", notes)
                .set("yen_10000", denominations.getYen10000())
                .set("yen_5000", denominations.getYen5000())
                .set("yen_1000", denominations.getYen1000())
                .set("yen_500", denominations.getYen500())
                .set("yen_100", denominations.getYen100())
                .set("yen_50", denominations.getYen50())
                .set("yen_10", denominations.getYen10())
                .set("yen_5", denominations.getYen5())
                .set("yen_1", denominations.getYen1())
                // 旧ページで枚数を直したら ② の記録の行（V168）は古くなる。捨てて yen_* から読み直させる
                .set("entry_lines", null)
                .set("entry_kind", null);
        requireDepositUpdated(depositMapper.update(null, uw), id);
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("UPDATE")
                .entryDate(date)
                .amount(newAmount)
                .detail("before: " + before)
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        return depositMapper.findLiveById(id);
    }

    /**
     * 読んでから書くまでの間に別の画面が消していたら（更新 0 行）、監査を書かず 404 にする。
     * そのまま進むと、何も変わっていないのに「訂正した」監査と成功が返る（A 査読 #984）
     */
    private static void requireDepositUpdated(int updated, Long id) {
        if (updated != 1) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.NOT_FOUND,
                    "DEPOSIT_NOT_FOUND", "この入金は見つかりません（既に取り消された可能性があります）: " + id);
        }
    }

    /**
     * 入金訂正の監査 before の頭（"before: " の後ろ）。読むのは {@link CashChangeTimelineService}（日付・金額・type）。
     * type は「今日の変更」が後で行が消えても経費用の財布かどうかを見分けるため（10-18）。形を変えるなら読む側も
     */
    static String depositAuditBefore(CashDeposit row) {
        return String.format("date=%s amount=%s type=%s notes=%s",
                row.getDepositDate(), row.getAmount(), row.getDepositType(), row.getNotes());
    }

    /** 監査の before 用。内訳が無い旧データは「なし」 */
    private static String denominationSummary(CashDeposit d) {
        Integer[] counts = {d.getYen10000(), d.getYen5000(), d.getYen1000(),
                d.getYen500(), d.getYen100(), d.getYen50(), d.getYen10(), d.getYen5(), d.getYen1()};
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < DENOMINATIONS.length; i++) {
            if (counts[i] == null || counts[i] == 0) continue;
            if (sb.length() > 0) sb.append(',');
            sb.append(DENOMINATIONS[i]).append('x').append(counts[i]);
        }
        return sb.length() == 0 ? "なし" : sb.toString();
    }

    /**
     * 入金の訂正（金額だけ）。金額を変えた場合、金種内訳（V23）は数え直していない以上もう合計と一致しない。
     * 嘘の内訳を残すより消す。画面は Q-20260926-16 から金種で直す経路（上の多重定義）を使う。
     */
    public CashDeposit updateDeposit(Long id, LocalDate date, BigDecimal amount, String notes,
                                     String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        CashDeposit row = depositMapper.findLiveById(id);
        if (row == null) {
            throw new IllegalArgumentException("入金が見つかりません: " + id);
        }
        LocalDate oldDate = row.getDepositDate();
        lockDays(oldDate, date);
        String before = depositAuditBefore(row);

        boolean amountChanged = row.getAmount() == null || amount == null
                || row.getAmount().compareTo(amount) != 0;
        boolean dropDenominations = amountChanged && row.getYen10000() != null;
        row.setDepositDate(date);
        row.setAmount(amount);
        row.setNotes(notes);
        if (dropDenominations) {
            row.setYen10000(null); row.setYen5000(null); row.setYen1000(null);
            row.setYen500(null); row.setYen100(null); row.setYen50(null); row.setYen10(null);
            row.setYen5(null); row.setYen1(null);
        }
        // updateById は使わない — 既定更新戦略(NOT_NULL)では金種9列の null が SET に
        // 含まれず、監査に「金種内訳は破棄」と書きながら実際には破棄されない（監査が嘘になる）
        var uw = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>()
                .eq("id", row.getId()).isNull("deleted_at")
                .set("deposit_date", row.getDepositDate())
                .set("amount", row.getAmount())
                .set("notes", row.getNotes());
        if (dropDenominations) {
            for (String col : new String[]{"yen_10000", "yen_5000", "yen_1000",
                    "yen_500", "yen_100", "yen_50", "yen_10", "yen_5", "yen_1"}) {
                uw.set(col, null);
            }
            uw.set("entry_lines", null).set("entry_kind", null); // 内訳を捨てたら ② の記録の行（V168）も捨てる
        }
        requireDepositUpdated(depositMapper.update(null, uw), id);

        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("UPDATE")
                .entryDate(row.getDepositDate())
                .amount(row.getAmount())
                .detail("before: " + before + (dropDenominations ? " (金種内訳は破棄)" : ""))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("入金を訂正: id={} {} -> date={} amount={} by={}",
                id, before, date, amount, operatorName);
        return row;
    }

    /** 入金の訂正で触る日（元の日と新しい日）の鍵を、順序を固定して取る（補充・結算と同じ鍵） */
    private void lockDays(LocalDate a, LocalDate b) {
        LocalDate first = a == null ? b : (b == null || a.compareTo(b) <= 0 ? a : b);
        LocalDate second = (a == null || b == null) ? null : (a.compareTo(b) <= 0 ? b : a);
        if (first != null) cashCountMapper.lockDay(dayLockKey(first));
        if (second != null && !second.equals(first)) cashCountMapper.lockDay(dayLockKey(second));
    }

    /**
     * 経費カテゴリの追加（小口現金ページから随時 — 大王要望 2026-08-07）。
     * 同名（前後空白無視）が居れば新規作成せずそれを返す — 「高速道路代」が
     * 2本できると、選ぶたびにどちらか分からなくなる。
     */
    public ExpenseCategory addExpenseCategory(String name) {
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("カテゴリ名を入力してください");
        }
        ExpenseCategory existing = categoryMapper.selectOne(
                new LambdaQueryWrapper<ExpenseCategory>().eq(ExpenseCategory::getName, trimmed));
        if (existing != null) {
            return existing;
        }
        ExpenseCategory category = new ExpenseCategory();
        category.setName(trimmed);
        category.setSortOrder(9999);
        category.setIsActive(true);
        category.setCreatedAt(LocalDateTime.now());
        categoryMapper.insert(category);
        log.info("経費カテゴリを追加: {}", trimmed);
        return category;
    }

    public List<CashExpense> getExpenses(LocalDate date) {
        List<CashExpense> rows = expenseMapper.findByDate(date);
        projectExpenseCashLinks(rows);
        return rows;
    }

    private void projectExpenseCashLinks(List<CashExpense> rows) {
        if (cashBusinessLinkProjector != null) cashBusinessLinkProjector.projectExpenses(rows);
    }

    /** 費用の削除（V22: 監査付き）。極性は deleteDeposit と同じ — 監査が書けなければ削除しない。 */
    public void deleteExpense(Long id, String operatorName) {
        CashExpense row = expenseMapper.selectById(id);
        if (row == null) {
            return;
        }
        if (expenseMapper.hasCashPayoutEvent(id)) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_EXPENSE_CASH_FACT_IMMUTABLE",
                    "現金支払済み費用は削除できません。現金返却を記録してください");
        }
        if (expenseMapper.deleteById(id) == 0) {
            return; // 並行削除に負けた — 勝った側が監査を書いている（deleteDeposit と同じ理由）
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE")
                .entityId(row.getId())
                .action("DELETE")
                .entryDate(row.getExpenseDate())
                .amount(row.getAmount())
                .detail(String.format("category=%s description=%s operator=%s",
                        row.getCategoryName(), row.getDescription(), row.getOperatorName()))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("費用を削除: id={} date={} amount={} by={}",
                id, row.getExpenseDate(), row.getAmount(), operatorName);
    }

    /**
     * 現金日結 v3 ③ の手書き経費 1 行の金額を直す（理由必須・大王 2026-10-18 第 4 批）。日付・科目・摘要
     * （{@code category_name}＝税理士 CSV の摘要列）には触れない。現金支払の事実がある行は従来どおり 409。
     * 監査 EXPENSE UPDATE の detail は {@code expense-amend beforeAmount=X amount=Y reason=Z}（③ の履歴が読む）。
     * 金額が同じなら何も書かない。読んだ金額と DB が違えば（別端末が先に直した）409 で何も書かない。
     */
    public CashExpense amendExpenseAmount(Long id, BigDecimal amount, String reason, String operatorName) {
        String why = CashReplenishService.cleanReason(reason);
        if (amount == null || amount.signum() <= 0 || amount.stripTrailingZeros().scale() > 0) {
            throw new IllegalArgumentException("金額は 1 円以上の整数で入力してください");
        }
        CashExpense row = requireExpenseRow(id);
        requireNoCashPayout(id, "現金支払済み費用の金額は変更できません。現金返却を記録してください");
        BigDecimal before = row.getAmount();
        if (before != null && before.compareTo(amount) == 0) {
            return row;
        }
        int n = expenseMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashExpense>()
                        .eq("id", id)
                        .eq("amount", before)
                        .set("amount", amount));
        if (n != 1) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "EXPENSE_CHANGED",
                    "この経費は別の画面で変更されました。表を読み直してください", Map.of());
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE")
                .entityId(id)
                .action("UPDATE")
                .entryDate(row.getExpenseDate())
                .amount(amount)
                .detail("expense-amend beforeAmount=" + before + " amount=" + amount + " reason=" + why)
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("経費の金額を直す: id={} {} -> {} by={}", id, before, amount, operatorName);
        row.setAmount(amount);
        return row;
    }

    /**
     * 現金日結 v3 ③ の手書き経費 1 行を取り消す（理由必須）。伝票の無い行なので出納帳から消えるだけ。
     * 監査 EXPENSE DELETE の detail は従来の削除と同じ形の末尾に {@code reason=} を足す。現金支払済みは 409。
     */
    public void cancelExpense(Long id, String reason, String operatorName) {
        String why = CashReplenishService.cleanReason(reason);
        CashExpense row = requireExpenseRow(id);
        requireNoCashPayout(id, "現金支払済み費用は取り消せません。現金返却を記録してください");
        // 読んだときの中身のままのときだけ消す。間に別の端末が直していたら 409（直した内容を黙って消さない・監査の日付と金額を古い値にしない）
        com.baomidou.mybatisplus.core.conditions.query.QueryWrapper<CashExpense> same =
                new com.baomidou.mybatisplus.core.conditions.query.QueryWrapper<CashExpense>()
                        .eq("id", id)
                        .eq("amount", row.getAmount())
                        .eq("expense_date", row.getExpenseDate());
        nullSafeEq(same, "category_name", row.getCategoryName());
        nullSafeEq(same, "description", row.getDescription());
        if (expenseMapper.delete(same) != 1) {
            requireExpenseRow(id);
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "EXPENSE_CHANGED",
                    "この経費は別の画面で変更されました。表を読み直してください", Map.of());
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE")
                .entityId(id)
                .action("DELETE")
                .entryDate(row.getExpenseDate())
                .amount(row.getAmount())
                .detail(String.format("category=%s description=%s operator=%s reason=%s",
                        row.getCategoryName(), row.getDescription(), row.getOperatorName(), why))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("経費を取り消す: id={} date={} amount={} by={}", id, row.getExpenseDate(), row.getAmount(), operatorName);
    }

    /**
     * 現金日結 v3 ③ の手書き経費 1 行を別の日へ移す（理由必須・大王 2026-10-18 第 7 批）。金額・科目・摘要は変えない。
     * 現金支払の事実がある行は 409。監査 EXPENSE / MOVE を元の日と移した先の日の 2 行残す。
     * 読んだときの日・金額のままでなければ 409（別端末が先に直した）。
     */
    public CashExpense moveExpense(Long id, LocalDate toDate, String reason, String operatorName) {
        String why = CashReplenishService.cleanReason(reason);
        CashExpense row = requireExpenseRow(id);
        LocalDate source = row.getExpenseDate();
        requireMoveTarget(source, toDate, com.scrapmetalrecycling.util.JstBusinessDate.today());
        requireNoCashPayout(id, "現金支払済み費用は別の日へ移せません。現金返却を記録してください");
        lockDays(source, toDate);
        int n = expenseMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashExpense>()
                        .eq("id", id)
                        .eq("expense_date", source)
                        .eq("amount", row.getAmount())
                        .set("expense_date", toDate));
        if (n != 1) {
            requireExpenseRow(id);
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT, "EXPENSE_CHANGED",
                    "この経費は別の画面で変更されました。表を読み直してください", Map.of());
        }
        LocalDateTime at = LocalDateTime.now();
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE").entityId(id).action("MOVE").entryDate(source).amount(row.getAmount())
                .detail(String.format("move to=%s category=%s reason=%s", toDate, row.getCategoryName(), why))
                .operatorName(operatorName).createdAt(at).build());
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("EXPENSE").entityId(id).action("MOVE").entryDate(toDate).amount(row.getAmount())
                .detail(String.format("move from=%s category=%s reason=%s", source, row.getCategoryName(), why))
                .operatorName(operatorName).createdAt(at).build());
        log.info("経費を別の日へ移す: id={} {} -> {} amount={} by={}", id, source, toDate, row.getAmount(), operatorName);
        row.setExpenseDate(toDate);
        return row;
    }

    private static void nullSafeEq(com.baomidou.mybatisplus.core.conditions.query.QueryWrapper<CashExpense> w, String column, Object value) {
        if (value == null) {
            w.isNull(column);
        } else {
            w.eq(column, value);
        }
    }

    private CashExpense requireExpenseRow(Long id) {
        CashExpense row = id == null ? null : expenseMapper.selectById(id);
        if (row == null) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND",
                    "この経費は見つかりません（既に取り消された可能性があります）", Map.of());
        }
        return row;
    }

    private void requireNoCashPayout(Long id, String message) {
        if (expenseMapper.hasCashPayoutEvent(id)) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_EXPENSE_CASH_FACT_IMMUTABLE", message);
        }
    }

    // ========== 費用カテゴリ ==========

    public List<ExpenseCategory> getExpenseCategories() {
        LambdaQueryWrapper<ExpenseCategory> qw = new LambdaQueryWrapper<>();
        qw.eq(ExpenseCategory::getIsActive, true)
          .orderByAsc(ExpenseCategory::getSortOrder);
        return categoryMapper.selectList(qw);
    }

    // ========== 日次サマリー ==========

    /**
     * その日の現金の式の材料を<b>1 か所で</b>揃える。{@link #getDailySummary} と {@link #saveCashCount} の
     * 両方がここを通る —— 以前は同じ式を 2 か所に書いており、片方だけ直すと画面の理論残高と
     * 締めの期待値が食い違う形だった。
     *
     * <p>開始残高（Q-20260926-16・大王 09-26）: 手で決めた行（{@code daily_cash_openings}）があればそれ、
     * 無ければ前回の実測（{@code counted_total}）。一度も締めていなければ 0。
     * 翌日の繰越は常に「その日の実測」から取るので、手で決めた開始残高が翌日へ伝わることは無い。</p>
     *
     * <p>手で決めた日は、旧い「開始残高の修正」入金（{@link CashDepositMapper#LEGACY_OPENING_ADJUST_NOTE}）を
     * 入金から外す（{@code legacyOpeningAdjustExcluded}）—— その入金は開始残高の増額を入金の形で書いた物なので、
     * 手で決めた開始残高と足すと二重に数える（Codex 査読 #341: ¥50,000→¥80,000 の修正入金 ¥30,000 が
     * 残ったまま開始残高を ¥80,000 に決めると ¥110,000 になる）。手で決めていない日は従来どおり数える。</p>
     */
    record DayCash(BigDecimal openingBalance, String openingSource, DailyCashOpening manualOpening,
                   DailyCashCount carriedCount, BigDecimal carriedBalance,
                   BigDecimal legacyOpeningAdjustExcluded,
                   BigDecimal totalDeposits, BigDecimal totalCashSlipPayments,
                   BigDecimal totalCashPayablePayments, BigDecimal expectedRemaining,
                   /** 式の版。1＝旧式（承継・買掛現金を引く・印紙なし）／2＝新式（手填の初期資金＋補充−実付額） */
                   int formulaVersion,
                   /** 印紙控除の合計（新式のみ。旧式は 0） */
                   BigDecimal stampDeduction,
                   /** 出納帳の現金合計（伝票合計）。第 2 版では totalCashSlipPayments＝これ−stampDeduction（実付額）、第 3 版ではこれそのもの */
                   BigDecimal cashSlipLedgerAmount,
                   /** 印紙控除の件数（5 万円超の束の数。第 2・3 版のみ。旧式は 0） */
                   int stampCount) {}

    static final String OPENING_SOURCE_MANUAL = "MANUAL";
    static final String OPENING_SOURCE_CARRY = "CARRY";
    /** 新式: 手填が無い日（初期資金は 0・画面が「入力してください」を出す） */
    static final String OPENING_SOURCE_EMPTY = "EMPTY";

    /** いま新しく決算する日の式の版（大王 2026-10-18: ③ を伝票合計にし、印紙代は決算のときに取り出す） */
    static final int CURRENT_FORMULA_VERSION = 3;

    /** 保存された結算の版（null＝V139 以前の行＝1） */
    static int formulaVersionOf(DailyCashCount c) {
        return c.getFormulaVersion() == null ? 1 : c.getFormulaVersion();
    }

    /**
     * その日の現金の式。<b>式の版</b>で分かれる（大王 2026-10-08・10-18）:
     * すでに決算した日は<b>決算した時の版のまま</b>（歴史は動かさない。決算の後の変更もその版で比べる）、
     * 結算前の日は今の版（第 3 版）。
     */
    DayCash computeDayCash(LocalDate date) {
        return computeDayCash(date, null);
    }

    /** @param forceVersion null＝日の状態で決める。結算（保存）は保存する版を渡す（決算済みの日はその版で組み直す） */
    DayCash computeDayCash(LocalDate date, Integer forceVersion) {
        int version;
        if (forceVersion != null) {
            version = forceVersion;
        } else {
            DailyCashCount closed = cashCountMapper.findByDate(date);
            version = closed != null ? formulaVersionOf(closed) : CURRENT_FORMULA_VERSION;
        }
        return switch (version) {
            case 1 -> computeDayCashV1(date);
            case 2 -> computeDayCashV2(date);
            default -> computeDayCashV3(date);
        };
    }

    /** 旧式（formula_version=1）。既存の結算の日を、結算した当時の式で読む。1 文字も変えない */
    private DayCash computeDayCashV1(LocalDate date) {
        DailyCashCount prevCount = cashCountMapper.findLatestBefore(date);
        BigDecimal carried = prevCount != null && prevCount.getCountedTotal() != null
                ? prevCount.getCountedTotal() : BigDecimal.ZERO;
        DailyCashOpening manual = openingMapper.selectById(date);
        BigDecimal opening = manual != null && manual.getAmount() != null ? manual.getAmount() : carried;
        // 手元（仕入用）の入金だけ。経費用(EXPENSE_FUND)は小口現金の財布なので混ぜない
        BigDecimal legacyAdjust = manual != null
                ? nz(depositMapper.sumLegacyOpeningAdjustByDate(date)) : BigDecimal.ZERO;
        BigDecimal totalDeposits = nz(depositMapper.sumPurchaseFundByDate(date)).subtract(legacyAdjust);
        // 現金口径: 理論残高に算入するのはCASH記帳のみ。
        // MONTHLY/TRANSFERの記帳は出納帳には載るが現金には影響しない（V7）
        BigDecimal totalCashSlipPayments = nz(ledgerMapper.sumCashByDate(date));
        // Fix2: ACTIVE な現金（CASH）買掛金支払も引き出しから現金が出ていく
        //（TRANSFER支払・VOIDED支払は現金に影響しないため対象外 — SQL側で除外）
        BigDecimal totalCashPayablePayments = nz(purchasePaymentMapper.sumCashByDate(date));
        // 理論残高 = 開始残高 + 補充 − 伝票支払(現金のみ) − 買掛金現金支払
        // 経費は引かない — 経費は小口現金（専用の財布）から出る（大王の運用定義 2026-08-07）。
        BigDecimal expected = opening
                .add(totalDeposits)
                .subtract(totalCashSlipPayments)
                .subtract(totalCashPayablePayments);
        return new DayCash(opening, manual != null ? OPENING_SOURCE_MANUAL : OPENING_SOURCE_CARRY, manual,
                prevCount, carried, legacyAdjust, totalDeposits, totalCashSlipPayments, totalCashPayablePayments,
                expected, 1, BigDecimal.ZERO, totalCashSlipPayments, 0);
    }

    /**
     * 新式（formula_version=2）: <b>初期資金（手填）＋ 中途の補充 − 今日の仕入で払った現金（実付額）</b>。
     * 初期資金は手填だけ（無ければ 0・前日の実測を自動で承継しない）。実付額＝出納帳の現金合計 − 印紙控除
     * （{@link CashSpentService}）。<b>買掛金の現金支払は式に入れない</b>（大王: 買掛に現金支払は無い）。
     * 参考値（前回の実測・買掛現金支払）は画面の参考表示のために返すが、expected には入れない。
     */
    private DayCash computeDayCashV2(LocalDate date) {
        DailyCashCount prevCount = cashCountMapper.findLatestBefore(date);
        BigDecimal carried = prevCount != null && prevCount.getCountedTotal() != null
                ? prevCount.getCountedTotal() : BigDecimal.ZERO;
        DailyCashOpening manual = openingMapper.selectById(date);
        BigDecimal opening = manual != null && manual.getAmount() != null ? manual.getAmount() : BigDecimal.ZERO;
        // 旧「開始残高の修正」入金は、手填の初期資金がある日だけ補充から外す（二重に数えない）。無い日は補充として数える
        BigDecimal legacyAdjust = manual != null
                ? nz(depositMapper.sumLegacyOpeningAdjustByDate(date)) : BigDecimal.ZERO;
        BigDecimal totalDeposits = nz(depositMapper.sumPurchaseFundByDate(date)).subtract(legacyAdjust);
        BigDecimal gross = nz(ledgerMapper.sumCashByDate(date));
        CashSpentService.StampSummary stamp = stampOf(date);
        BigDecimal net = gross.subtract(stamp.total());
        BigDecimal payablesInfo = nz(purchasePaymentMapper.sumCashByDate(date));
        BigDecimal expected = opening.add(totalDeposits).subtract(net);
        return new DayCash(opening, manual != null ? OPENING_SOURCE_MANUAL : OPENING_SOURCE_EMPTY, manual,
                prevCount, carried, legacyAdjust, totalDeposits, net, payablesInfo, expected, 2, stamp.total(), gross,
                stamp.count());
    }

    /** 印紙代（金額・件数）。取れないとき（単体テストの素のモック等）は 0 件として扱う */
    private CashSpentService.StampSummary stampOf(LocalDate date) {
        CashSpentService.StampSummary s = spentService.stampSummary(date, date);
        return s != null ? s : new CashSpentService.StampSummary(BigDecimal.ZERO, 0);
    }

    /**
     * 第 3 版（formula_version=3・大王 2026-10-18 D 草稿 v1+v2）: <b>初期資金（手填）＋ 中途の補充 − 伝票合計（現金）</b>。
     * 印紙代（5 万円超の束 × ¥200・判定は {@link CashSpentService} の 1 か所）は客へ渡さずに箱に残っているが、
     * 決算のときに先に取り出してから数える（画面の STEP 1）ので、本来あるはずの額にも入れない。
     * 第 2 版との差はちょうど印紙代の合計（第 2 版の額 − 取り出した印紙代 ＝ 第 3 版の額）。買掛の現金支払は式に入れない。
     */
    private DayCash computeDayCashV3(LocalDate date) {
        DayCash v2 = computeDayCashV2(date);
        BigDecimal gross = v2.cashSlipLedgerAmount();
        BigDecimal expected = v2.openingBalance().add(v2.totalDeposits()).subtract(gross);
        return new DayCash(v2.openingBalance(), v2.openingSource(), v2.manualOpening(), v2.carriedCount(), v2.carriedBalance(),
                v2.legacyOpeningAdjustExcluded(), v2.totalDeposits(), gross, v2.totalCashPayablePayments(), expected, 3,
                v2.stampDeduction(), gross, v2.stampCount());
    }

    public Map<String, Object> getDailySummary(LocalDate date) {
        cashControlService.requireLegacyAmountReadAllowed(date, date);
        DayCash day = computeDayCash(date);
        BigDecimal totalDeposits = day.totalDeposits();
        BigDecimal totalSlipPayments = nz(ledgerMapper.sumByDate(date));
        BigDecimal totalCashSlipPayments = day.totalCashSlipPayments();
        BigDecimal totalExpenses = nz(expenseMapper.sumByDate(date));
        BigDecimal totalCashPayablePayments = day.totalCashPayablePayments();
        long ledgerCount = ledgerMapper.findByDate(date).size();
        // 繰越元の締め日も一緒に返す（L14: どの日の実盤を繰り越しているかを画面に出すため）
        DailyCashCount prevCount = day.carriedCount();
        BigDecimal openingBalance = day.openingBalance();
        BigDecimal expectedRemaining = day.expectedRemaining();

        DailyCashCount cashCount = cashCountMapper.findByDate(date);

        Map<String, Object> summary = new HashMap<>();
        summary.put("date", date.toString());
        summary.put("openingBalance", openingBalance);
        summary.put("totalDeposits", totalDeposits);
        summary.put("totalSlipPayments", totalSlipPayments);
        summary.put("totalCashSlipPayments", totalCashSlipPayments);
        summary.put("totalExpenses", totalExpenses);
        summary.put("totalCashPayablePayments", totalCashPayablePayments);
        summary.put("ledgerCount", ledgerCount);
        summary.put("expectedRemaining", expectedRemaining);
        summary.put("cashCount", cashCount);
        // 新口径（契約 CASH-API-CONTRACT B）: 初期資金・中途の補充・今日の仕入で払った現金（実付額）・式の版・結算済みの印。
        // 既存の字段はそのまま残す（旧ページが読む）。旧式で結算済みの日は旧式の数字をそのまま返す
        summary.put("formulaVersion", day.formulaVersion());
        summary.put("midDeposits", totalDeposits);
        // ③ の額: 第 3 版＝伝票合計、第 2 版＝実付額、旧式＝現金伝票＋買掛現金
        summary.put("purchaseSpent", day.formulaVersion() >= 2
                ? totalCashSlipPayments : totalCashSlipPayments.add(totalCashPayablePayments));
        summary.put("cashSlipLedgerAmount", day.cashSlipLedgerAmount());
        summary.put("stampDeductionTotal", day.stampDeduction());
        summary.put("stampCount", day.stampCount());
        // STEP 1「印紙代を取り出しました」（第 3 版の日だけ意味がある）。押した時の額と今の額が違えば current=false
        DailyCashStampOut out = stampOutMapper.selectById(date);
        if (out != null) summary.put("stampOut", stampOutView(out, day.stampDeduction()));
        // 能力ビット（契約 F 節）。ledgerAmend: 伝票の行は出納帳で金額を直さない（大王 2026-10-16 晩）ので false ——
        // 出納帳の行は必ず伝票に結び付いており、直せる行が無い。ledgerChecked: 「確認済み」の印（v3 ③）
        summary.put("capabilities", Map.of("ledgerAmend", false, "ledgerChecked", true));
        summary.put("opening", openingView(day));
        if (cashCount != null) {
            summary.put("closed", closedView(cashCount));
        }
        // 結算の後に、その日の出納帳へ変更（取消・金額修正）が入ったか。保存済みの expected は動かさず、
        // 画面が「結算後に変更あり」と言うための材料（監査表の時刻 > closed_at から導く・列は足さない）
        if (cashCount != null && cashCount.getClosedAt() != null) {
            // 出納帳の取消・金額修正 ＋ 補充の追加・訂正・削除（導出は同じ: 結算時刻より後のもの）
            LocalDateTime closedAt = cashCount.getClosedAt();
            // ＋ 開始残高（①）の変更（v3: 決算後も ①② を直せる・大王 2026-10-16）
            long changes = cashAuditLogMapper.countLedgerChangesAfter(date, closedAt)
                    + cashAuditLogMapper.countDepositChangesAfter(date, closedAt)
                    + depositMapper.countAddedAfter(date, closedAt)
                    + cashAuditLogMapper.countOpeningChangesAfter(date, closedAt);
            if (changes > 0) {
                Map<String, Object> post = new HashMap<>();
                post.put("count", changes);
                LocalDateTime last = latest(cashAuditLogMapper.lastLedgerChangeAfter(date, closedAt),
                        cashAuditLogMapper.lastDepositChangeAfter(date, closedAt),
                        depositMapper.lastAddedAfter(date, closedAt),
                        cashAuditLogMapper.lastOpeningChangeAfter(date, closedAt));
                post.put("lastAt", last != null ? last.toString() : null);
                post.put("items", postCloseItems(cashAuditLogMapper.findChangesAfter(date, closedAt)));
                summary.put("postCloseChanges", post);
            }
        }
        summary.put("openingBalanceDate",
                prevCount != null && prevCount.getCountDate() != null
                        ? prevCount.getCountDate().toString() : null);
        // 開始残高の出どころ（Q-20260926-16）。MANUAL = 手で決めた / CARRY = 前回の実測を引き継いだ。
        // carriedBalance は「手で決めていなければ入っていた額」—— 画面の「昨日の実測より ±X」の元
        summary.put("openingSource", day.openingSource());
        summary.put("carriedBalance", day.carriedBalance());
        if (day.manualOpening() != null) {
            DailyCashOpening m = day.manualOpening();
            Map<String, Object> manual = new HashMap<>();
            manual.put("amount", m.getAmount());
            manual.put("notes", m.getNotes());
            manual.put("setBy", m.getSetBy());
            manual.put("setAt", m.getSetAt() != null ? m.getSetAt().toString() : null);
            // 決めた時点の「前回の実測」の控え。後から前日の実測を直しても、決めた時の差額と
            // 出どころの日は動かさない（Codex 査読 #341）
            manual.put("carriedAmount", m.getCarriedAmount());
            manual.put("carriedFrom", m.getCarriedFrom() != null ? m.getCarriedFrom().toString() : null);
            summary.put("openingManual", manual);
            if (day.legacyOpeningAdjustExcluded().signum() != 0) {
                summary.put("legacyOpeningAdjustExcluded", day.legacyOpeningAdjustExcluded());
            }
        }
        // 前日未締め警告（文言・差額を隠す）は旧式（前回の実測を承継する式）の話。新式は初期資金が手填なので出さない
        LocalDate[] gap = unsettledCashGap(date, prevCount);
        String prevCloseWarning = day.formulaVersion() == 1 && gap != null ? prevCloseWarningText(prevCount, gap) : null;
        if (prevCloseWarning != null) {
            summary.put("prevCloseWarning", prevCloseWarning);
        }
        // 新式は今日の式には効かないが、締め忘れの日があることだけは知らせる（新日結画面の「締め忘れ」条・読むだけ）
        if (day.formulaVersion() >= 2 && gap != null) {
            summary.put("prevUnsettled", Map.of(
                    "lastClosed", prevCount.getCountDate().toString(),
                    "from", gap[0].toString(), "to", gap[1].toString()));
        }
        return summary;
    }

    /** 初期資金の表示用（契約 B の {@code opening}）。参考値（前回の実測）は式に入れない */
    private Map<String, Object> openingView(DayCash day) {
        Map<String, Object> o = new HashMap<>();
        DailyCashOpening m = day.manualOpening();
        o.put("amount", day.openingBalance());
        o.put("source", day.openingSource());
        o.put("hasDenominations", m != null && Boolean.TRUE.equals(m.getHasDenominations()));
        if (m != null && Boolean.TRUE.equals(m.getHasDenominations())) {
            o.put("denominations", denominationsOf(m));
        }
        if (m != null) {
            o.put("notes", m.getNotes());
            o.put("setBy", m.getSetBy());
            o.put("setAt", m.getSetAt() != null ? m.getSetAt().toString() : null);
            // 手で決めた瞬間の「前回の結算の残り」と、その結算の日。今の referenceCarried と違えば、決めた後に前の日が
            // 入れ直された（または間の日が決算された）＝画面が「この金額にする」を出す（v3・大王 10-16）。書き込まない
            o.put("carriedAtSet", m.getCarriedAmount());
            o.put("carriedFromAtSet", m.getCarriedFrom() != null ? m.getCarriedFrom().toString() : null);
        }
        o.put("referenceCarried", day.carriedCount() != null ? day.carriedBalance() : null);
        // 前回の結算（この日より前で最も近い日）の日付と ④ の枚数。画面が未入力の初期資金へ写すための読み取りだけ
        // （式には入れない・書き込まない。大王 2026-10-16「頭天剩余＝第二天初始资金、随时可改」）
        DailyCashCount prev = day.carriedCount();
        if (prev != null) {
            o.put("referenceCarriedDate", prev.getCountDate() != null ? prev.getCountDate().toString() : null);
            Map<String, Object> den = carriedDenominations(prev);
            if (den != null) o.put("referenceCarriedDenominations", den);
        }
        return o;
    }

    /**
     * 結算の枚数（面額）。枚数の合計が保存された実測合計と一致するときだけ返す
     * （面額の無い旧行は全部 0 で入っているので、そのまま写すと初期資金が ¥0 になる）。
     */
    static Map<String, Object> carriedDenominations(DailyCashCount c) {
        int[] faces = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};
        Integer[] counts = {c.getYen10000(), c.getYen5000(), c.getYen1000(), c.getYen500(), c.getYen100(),
                c.getYen50(), c.getYen10(), c.getYen5(), c.getYen1()};
        String[] keys = {"yen10000", "yen5000", "yen1000", "yen500", "yen100", "yen50", "yen10", "yen5", "yen1"};
        long sum = 0;
        Map<String, Object> den = new java.util.LinkedHashMap<>();
        for (int i = 0; i < faces.length; i++) {
            int n = counts[i] == null ? 0 : counts[i];
            sum += (long) n * faces[i];
            den.put(keys[i], n);
        }
        if (sum == 0 || c.getCountedTotal() == null || c.getCountedTotal().compareTo(BigDecimal.valueOf(sum)) != 0) return null;
        return den;
    }

    private static Map<String, Object> denominationsOf(DailyCashOpening m) {
        Map<String, Object> d = new java.util.LinkedHashMap<>();
        d.put("yen10000", m.getYen10000()); d.put("yen5000", m.getYen5000()); d.put("yen1000", m.getYen1000());
        d.put("yen500", m.getYen500()); d.put("yen100", m.getYen100()); d.put("yen50", m.getYen50());
        d.put("yen10", m.getYen10()); d.put("yen5", m.getYen5()); d.put("yen1", m.getYen1());
        return d;
    }

    /**
     * 「決算後に修正あり」の明細（古い順）。kind は画面の文言の鍵: LEDGER_CANCEL / LEDGER_AMOUNT /
     * REPLENISH_ADD / REPLENISH_EDIT / REPLENISH_DELETE / OPENING。理由は detail の reason を読めたときだけ
     */
    static List<Map<String, Object>> postCloseItems(List<CashAuditLog> rows) {
        List<Map<String, Object>> out = new java.util.ArrayList<>();
        if (rows == null) return out;
        for (CashAuditLog a : rows) {
            String kind = switch (a.getEntityType() + ":" + a.getAction()) {
                case "LEDGER:CANCEL" -> "LEDGER_CANCEL";
                case "LEDGER:AMOUNT_EDIT" -> "LEDGER_AMOUNT";
                case "LEDGER:MOVE" -> "LEDGER_MOVE";
                case "LEDGER:AFTER_CHANGE" -> "LEDGER_AFTER_CHANGE";
                case "DEPOSIT:REPLENISH" -> "REPLENISH_ADD";
                case "DEPOSIT:UPDATE" -> "REPLENISH_EDIT";
                case "DEPOSIT:DELETE" -> "REPLENISH_DELETE";
                case "DEPOSIT:RESTORE" -> "REPLENISH_RESTORE";
                default -> "CASH_OPENING".equals(a.getEntityType()) ? "OPENING" : null;
            };
            if (kind == null) continue;
            Map<String, Object> m = new java.util.LinkedHashMap<>();
            m.put("at", a.getCreatedAt() != null ? a.getCreatedAt().toString() : null);
            m.put("by", a.getOperatorName());
            m.put("kind", kind);
            // 事後の訂正（裁定 266）は伝票の額ではなく「あるべき残高が動いた差」を見せる（草稿「结账后修改 ±¥X（No.xxxx）」）
            m.put("amount", "LEDGER_AFTER_CHANGE".equals(kind) ? afterChangeDelta(a.getDetail()) : a.getAmount());
            m.put("reason", CashReplenishService.reasonOf(a.getDetail()));
            out.add(m);
        }
        return out;
    }

    /** 結算済みの日の表示用（契約 B の {@code closed}）。旧式の行は組成項のうち保存が無いものを null で返す */
    private Map<String, Object> closedView(DailyCashCount c) {
        Map<String, Object> v = new HashMap<>();
        v.put("closedAt", c.getClosedAt() != null ? c.getClosedAt().toString() : null);
        v.put("closedBy", c.getClosedBy());
        v.put("countedTotal", c.getCountedTotal());
        v.put("notes", c.getNotes());
        v.put("formulaVersion", c.getFormulaVersion() == null ? 1 : c.getFormulaVersion());
        Map<String, Object> den = new java.util.LinkedHashMap<>();
        den.put("yen10000", c.getYen10000()); den.put("yen5000", c.getYen5000()); den.put("yen1000", c.getYen1000());
        den.put("yen500", c.getYen500()); den.put("yen100", c.getYen100()); den.put("yen50", c.getYen50());
        den.put("yen10", c.getYen10()); den.put("yen5", c.getYen5()); den.put("yen1", c.getYen1());
        v.put("denominations", den);
        Map<String, Object> comp = new java.util.LinkedHashMap<>();
        comp.put("opening", c.getOpeningAmount() != null ? c.getOpeningAmount() : c.getOpeningBalance());
        comp.put("midDeposits", c.getMidDeposits());
        comp.put("purchaseSpent", c.getPurchaseSpent());
        comp.put("expected", c.getExpectedTotal());
        comp.put("difference", c.getDifference());
        v.put("components", comp);
        if (c.getStampTotal() != null) {
            Map<String, Object> st = new java.util.LinkedHashMap<>();
            st.put("total", c.getStampTotal());
            st.put("count", c.getStampCount());
            st.put("takenBy", c.getStampOutBy());
            st.put("takenAt", c.getStampOutAt() != null ? c.getStampOutAt().toString() : null);
            v.put("stamp", st);
        }
        return v;
    }

    private static Map<String, Object> stampOutView(DailyCashStampOut out, BigDecimal currentStamp) {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.put("amount", out.getAmount());
        m.put("count", out.getSlipCount());
        m.put("takenBy", out.getTakenBy());
        m.put("takenAt", out.getTakenAt() != null ? out.getTakenAt().toString() : null);
        m.put("current", out.getAmount() != null && out.getAmount().compareTo(nz(currentStamp)) == 0);
        return m;
    }

    /**
     * STEP 1「印紙代を取り出しました」を記録する（大王 2026-10-18 D 草稿 v2）。押した時の印紙代（額・件数）と人・時刻を残す。
     * もう一度押せば今の額で上書きする（印紙代が後から変わったとき）。決算を止める門ではない（押さずに決算しても通す）。
     */
    public Map<String, Object> markStampOut(LocalDate date, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        cashCountMapper.lockDay(dayLockKey(date));
        CashSpentService.StampSummary stamp = stampOf(date);
        DailyCashStampOut row = DailyCashStampOut.builder()
                .outDate(date).amount(stamp.total()).slipCount(stamp.count())
                .takenBy(operatorName).takenAt(LocalDateTime.now()).build();
        if (stampOutMapper.selectById(date) != null) stampOutMapper.updateById(row);
        else stampOutMapper.insert(row);
        log.info("印紙代を取り出した: date={} amount={} count={} by={}", date, stamp.total(), stamp.count(), operatorName);
        return stampOutView(row, stamp.total());
    }

    /** STEP 1 の取り消し（押し間違い）。決算済みの日の記録（daily_cash_counts に写した分）は動かさない */
    public void clearStampOut(LocalDate date, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        cashCountMapper.lockDay(dayLockKey(date));
        int n = stampOutMapper.deleteById(date);
        log.info("印紙代の取り出しを取り消した: date={} rows={} by={}", date, n, operatorName);
    }

    /**
     * 前日未締め警告（L14）。
     *
     * <p>締めを1日飛ばすと、理論残高の「前日繰越」はもっと前の実盤に飛び、
     * 飛ばした日の入出金が丸ごと算式から消える。差額はその日の現金純増減
     * （実測規模で数十万〜300万円級）になり、現場は実在しない紛失を一日探すことになる。
     * ここで「繰越元がいつの実盤か」「間に現金の動きがあるか」を検査して空白期間 {from, to} を返す
     * （旧式は警告文 prevCloseWarning に、新式は式に効かないので読むだけの prevUnsettled に使う）。無ければ null。</p>
     *
     * <ul>
     *   <li>締めの実績がまだ無い（初回）→ 警告なし（繰越 0 は仕様どおり）</li>
     *   <li>前回の締めが前日 → 正常</li>
     *   <li>空白期間があるが現金の動きが無い（休業日）→ 警告なし。誤報は警告を無視する習慣を作る</li>
     *   <li>空白期間に現金の動きがある → 警告文（画面の警告条と締め確定前の確認に使う）</li>
     * </ul>
     */
    private LocalDate[] unsettledCashGap(LocalDate date, DailyCashCount prevCount) {
        if (prevCount == null || prevCount.getCountDate() == null) {
            return null;
        }
        LocalDate gapFrom = prevCount.getCountDate().plusDays(1);
        LocalDate gapTo = date.minusDays(1);
        if (gapFrom.isAfter(gapTo)) {
            return null;
        }
        // 現金口径の動きだけを見る（月結/振込の記帳だけの日は現金鎖に影響しない。
        // 経費と経費用入金は小口現金の鎖なので、ここでも見ない）
        boolean hasCashActivity =
                nz(depositMapper.sumPurchaseFundByDateRange(gapFrom, gapTo)).signum() != 0
                || nz(ledgerMapper.sumCashByDateRange(gapFrom, gapTo)).signum() != 0
                || nz(purchasePaymentMapper.sumCashByDateRange(gapFrom, gapTo)).signum() != 0;
        return hasCashActivity ? new LocalDate[] {gapFrom, gapTo} : null;
    }

    private static String prevCloseWarningText(DailyCashCount prevCount, LocalDate[] gap) {
        LocalDate gapFrom = gap[0];
        LocalDate gapTo = gap[1];
        String prevLabel = prevCount.getCountDate().getMonthValue() + "月"
                + prevCount.getCountDate().getDayOfMonth() + "日";
        String gapFromLabel = gapFrom.getMonthValue() + "月" + gapFrom.getDayOfMonth() + "日";
        String gapToLabel = gapTo.getMonthValue() + "月" + gapTo.getDayOfMonth() + "日";
        String gapLabel = gapFrom.equals(gapTo) ? gapFromLabel : gapFromLabel + "〜" + gapToLabel;
        return String.format(
                "前回の締めは %s です。%s の入出金が本日の理論残高に含まれていません。"
                        + "先に %s の締め（金種計算と精算確定）を行ってください。",
                prevLabel, gapLabel, gapLabel);
    }

    // ========== 小口現金（経費専用の財布） ==========

    /**
     * 小口現金の月次帳簿。紙の小口帳と同じ「残高連算」で返す。
     *
     * <p>口径は税理士の経費一覧CSV（P0-7）と完全に同一:
     * 期首繰越 = 月初より前の Σ(EXPENSE_FUND入金) − Σ(経費)。
     * 手元（仕入用）の現金とは別の財布であり、こちらの出入りは
     * 手元の理論残高に一切影響しない（逆も同じ）。</p>
     */
    public Map<String, Object> getPettyCashMonth(int year, int month) {
        LocalDate first = LocalDate.of(year, month, 1);
        LocalDate last = first.plusMonths(1).minusDays(1);
        // opening/closing/running balances reveal the theoretical PETTY_CASH amount.  Keep the
        // accounting book temporarily closed while that physical drawer is being counted.
        cashControlService.requireLegacyAmountReadAllowed(CashControlService.PETTY, first, last);

        BigDecimal opening = nz(depositMapper.sumExpenseLedgerBeforeDate(first))
                .subtract(nz(expenseMapper.sumBeforeDate(first)));

        List<CashDeposit> refills = depositMapper.findExpenseFundByDateRange(first, last);
        List<CashExpense> expenses = expenseMapper.findByDateRange(first, last);
        projectExpenseCashLinks(expenses);

        // 科目名の索引（経費一覧の科目別小計・行表示用）
        Map<Long, String> accountNames = new HashMap<>();
        for (ExpenseAccount a : expenseAccountMapper.selectList(null)) {
            accountNames.put(a.getId(), a.getName());
        }

        // 補充と支出を1本の時系列にまとめ、残高を連算する（紙の小口帳と同じ形）
        record Row(LocalDate date, LocalDateTime time, String kind, BigDecimal amount,
                   Long accountId, String accountName, String description, Long sourceId,
                   Long categoryId, String categoryName, Long cashPayoutEventId,
                   Long cashReturnEventId, Boolean cashFactImmutable, LocalDate receiptDate) {}
        List<Row> rows = new java.util.ArrayList<>();
        for (CashDeposit d : refills) {
            rows.add(new Row(d.getDepositDate(), d.getDepositTime(), "REFILL", d.getAmount(),
                    null, null,
                    d.getNotes() != null && !d.getNotes().isBlank() ? d.getNotes() : "資金補充",
                    d.getId(), null, null, null, null, false, null));
        }
        for (CashExpense e : expenses) {
            String accName = e.getAccountId() != null
                    ? accountNames.getOrDefault(e.getAccountId(), "未分類") : "未分類";
            // 摘要が空でもカテゴリ名で行が読めるように、表示用の文字列はここで作る。
            // ただし編集はこの表示文字列から逆算しない — categoryId/categoryName を
            // そのまま渡す（表示文字列との名前照合は、摘要つきの行で必ず外れて
            // カテゴリを「その他」へ黙って書き潰していた）
            String display = e.getDescription() != null && !e.getDescription().isBlank()
                    ? e.getDescription()
                    : (e.getCategoryName() != null ? e.getCategoryName() : "");
            rows.add(new Row(e.getExpenseDate(), e.getExpenseTime(), "EXPENSE", e.getAmount(),
                    e.getAccountId(), accName, display, e.getId(),
                    e.getCategoryId(), e.getCategoryName(), e.getCashPayoutEventId(),
                    e.getCashReturnEventId(), e.getCashFactImmutable(), e.getReceiptDate()));
        }
        rows.sort(java.util.Comparator.comparing(Row::date)
                .thenComparing(r -> r.time() != null ? r.time() : LocalDateTime.MIN));

        BigDecimal balance = opening;
        BigDecimal totalRefill = BigDecimal.ZERO;
        BigDecimal totalExpense = BigDecimal.ZERO;
        Map<String, BigDecimal> byAccount = new java.util.LinkedHashMap<>();
        List<Map<String, Object>> entries = new java.util.ArrayList<>();
        for (Row r : rows) {
            BigDecimal amount = nz(r.amount());
            if ("REFILL".equals(r.kind())) {
                balance = balance.add(amount);
                totalRefill = totalRefill.add(amount);
            } else {
                balance = balance.subtract(amount);
                totalExpense = totalExpense.add(amount);
                byAccount.merge(r.accountName(), amount, BigDecimal::add);
            }
            Map<String, Object> e = new HashMap<>();
            e.put("date", r.date().toString());
            e.put("kind", r.kind());
            e.put("amount", amount);
            e.put("accountId", r.accountId());
            e.put("accountName", r.accountName());
            e.put("description", r.description());
            e.put("balance", balance);
            e.put("sourceId", r.sourceId());
            e.put("categoryId", r.categoryId());
            e.put("categoryName", r.categoryName());
            e.put("cashPayoutEventId", r.cashPayoutEventId());
            e.put("cashReturnEventId", r.cashReturnEventId());
            e.put("cashFactImmutable", Boolean.TRUE.equals(r.cashFactImmutable()));
            e.put("receiptDate", r.receiptDate() == null ? null : r.receiptDate().toString());
            entries.add(e);
        }

        Map<String, Object> out = new HashMap<>();
        out.put("year", year);
        out.put("month", month);
        out.put("openingBalance", opening);
        out.put("totalRefill", totalRefill);
        out.put("totalExpense", totalExpense);
        out.put("closingBalance", balance);
        out.put("entries", entries);
        out.put("byAccount", byAccount);
        putTransferFees(out, first, last);
        return out;
    }

    /**
     * 現金外の経費「支払手数料」（裁定 275）を小口の帳簿の<b>注記</b>として付ける。売りの入金が残より少なく、人が
     * 「振込手数料として締める」を選んだ差額（FEE の行・入金日の月）。
     *
     * <p>🔴 <b>残高・補充・支出・科目別のどれにも足さない</b>。小口の財布から現金は 1 円も出ていない（相手が振込から引いた）。
     * 足すと金庫の実残と帳簿が手数料の分だけ食い違う。科目は K01（手数料・銀行・郵送）の「支払手数料」として表示だけする。</p>
     */
    private void putTransferFees(Map<String, Object> out, LocalDate first, LocalDate last) {
        List<com.scrapmetalrecycling.dto.TransferFeeExpenseRow> fees =
                paymentAllocationMapper.findTransferFeesByPaymentDate(first, last);
        List<Map<String, Object>> rows = new java.util.ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;
        for (com.scrapmetalrecycling.dto.TransferFeeExpenseRow f : fees == null ? List.<com.scrapmetalrecycling.dto.TransferFeeExpenseRow>of() : fees) {
            BigDecimal amount = nz(f.getAmount());
            total = total.add(amount);
            Map<String, Object> r = new HashMap<>();
            r.put("date", f.getPaymentDate() == null ? null : f.getPaymentDate().toString());
            r.put("amount", amount);
            r.put("paymentId", f.getPaymentId());
            r.put("slipNo", f.getSlipNo());
            r.put("buyerName", f.getBuyerName());
            rows.add(r);
        }
        out.put("transferFees", rows);
        out.put("totalTransferFee", total);
    }

    // ========== 今日の開始残高（手で決める・Q-20260926-16） ==========

    /**
     * その日の開始残高を手で決める（過去の日も可・理由は任意 —— 大王 2026-09-26 問答）。
     *
     * <p>ロール制限は置かない（入金の訂正と同じ 2026-09-02 裁定「谁都可以」）。追跡は
     * <b>同じトランザクションの監査行</b>と、行に残す「決めた瞬間に引き継いでいた額」が担う。</p>
     */
    public DailyCashOpening setOpeningBalance(LocalDate date, BigDecimal amount, String notes, String operatorName) {
        return writeOpening(date, amount, null, notes, false, operatorName);
    }

    /** 面額（枚数）で初期資金を手填する（大王 2026-10-08）。合計＝Σ 面額×額面。{@code notes} が null なら既存のメモを残す */
    public DailyCashOpening setOpeningDenominations(LocalDate date, Map<String, Integer> denominations, String notes,
                                                    String operatorName) {
        if (denominations == null) throw new IllegalArgumentException("面額を指定してください");
        Map<String, Integer> clean = new java.util.LinkedHashMap<>();
        BigDecimal total = BigDecimal.ZERO;
        for (Map.Entry<String, Integer> e : OPENING_DENOMINATION_VALUES.entrySet()) {
            Integer n = denominations.get(e.getKey());
            int count = n == null ? 0 : n;
            if (count < 0 || count > OPENING_DENOMINATION_MAX) {
                throw new IllegalArgumentException("枚数は 0〜" + OPENING_DENOMINATION_MAX + " で入力してください");
            }
            clean.put(e.getKey(), count);
            total = total.add(BigDecimal.valueOf((long) count * e.getValue()));
        }
        for (String key : denominations.keySet()) {
            if (!OPENING_DENOMINATION_VALUES.containsKey(key)) {
                throw new IllegalArgumentException("未知の金種です: " + key);
            }
        }
        return writeOpening(date, total, clean, notes, true, operatorName);
    }

    /** 初期資金の面額と額面（円）。2000 円札は廃止（呼び出し側の入口で 422）。 */
    static final Map<String, Integer> OPENING_DENOMINATION_VALUES = new java.util.LinkedHashMap<>();
    static {
        OPENING_DENOMINATION_VALUES.put("yen10000", 10000);
        OPENING_DENOMINATION_VALUES.put("yen5000", 5000);
        OPENING_DENOMINATION_VALUES.put("yen1000", 1000);
        OPENING_DENOMINATION_VALUES.put("yen500", 500);
        OPENING_DENOMINATION_VALUES.put("yen100", 100);
        OPENING_DENOMINATION_VALUES.put("yen50", 50);
        OPENING_DENOMINATION_VALUES.put("yen10", 10);
        OPENING_DENOMINATION_VALUES.put("yen5", 5);
        OPENING_DENOMINATION_VALUES.put("yen1", 1);
    }
    /** DB の CHECK（0〜999999）と同じ上限 */
    static final int OPENING_DENOMINATION_MAX = 999_999;

    private DailyCashOpening writeOpening(LocalDate date, BigDecimal amount, Map<String, Integer> denom, String notes,
                                          boolean keepNotesWhenNull, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        if (date == null) throw new IllegalArgumentException("日付を指定してください");
        if (date.isAfter(com.scrapmetalrecycling.util.JstBusinessDate.today())) {
            throw new IllegalArgumentException("未来の日の開始残高は決められません");
        }
        if (amount == null || amount.signum() < 0 || amount.stripTrailingZeros().scale() > 0) {
            throw new IllegalArgumentException("開始残高は 0 以上の円単位で入力してください");
        }
        if (operatorName == null || operatorName.isBlank()) {
            throw new IllegalArgumentException("操作員が分かりません。ログインし直してください");
        }
        DailyCashCount prev = cashCountMapper.findLatestBefore(date);
        BigDecimal carried = prev != null ? prev.getCountedTotal() : null;
        DailyCashOpening existing = openingMapper.selectById(date);
        String cleanNotes = notes == null || notes.isBlank() ? null : notes.trim();
        if (cleanNotes != null && cleanNotes.length() > 200) {
            throw new IllegalArgumentException("メモは 200 文字以内で入力してください");
        }
        if (notes == null && keepNotesWhenNull && existing != null) {
            cleanNotes = existing.getNotes();
        }
        DailyCashOpening.DailyCashOpeningBuilder builder = DailyCashOpening.builder()
                .businessDate(date)
                .amount(amount.setScale(0, java.math.RoundingMode.UNNECESSARY))
                .carriedAmount(carried)
                .carriedFrom(prev != null ? prev.getCountDate() : null)
                .notes(cleanNotes)
                .setBy(operatorName)
                .setAt(LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE))
                .hasDenominations(denom != null);
        if (denom != null) {
            builder.yen10000(denom.get("yen10000")).yen5000(denom.get("yen5000")).yen1000(denom.get("yen1000"))
                    .yen500(denom.get("yen500")).yen100(denom.get("yen100")).yen50(denom.get("yen50"))
                    .yen10(denom.get("yen10")).yen5(denom.get("yen5")).yen1(denom.get("yen1"));
        }
        DailyCashOpening row = builder.build();
        if (existing == null) {
            openingMapper.insert(row);
        } else {
            // updateById は null を SET から落とすので、メモを消す訂正が効かない —— 列を明示する
            openingMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<DailyCashOpening>()
                    .eq("business_date", date)
                    .set("amount", row.getAmount())
                    .set("has_denominations", row.getHasDenominations())
                    .set("yen_10000", row.getYen10000()).set("yen_5000", row.getYen5000())
                    .set("yen_1000", row.getYen1000()).set("yen_500", row.getYen500())
                    .set("yen_100", row.getYen100()).set("yen_50", row.getYen50())
                    .set("yen_10", row.getYen10()).set("yen_5", row.getYen5()).set("yen_1", row.getYen1())
                    .set("carried_amount", row.getCarriedAmount())
                    .set("carried_from", row.getCarriedFrom())
                    .set("notes", row.getNotes())
                    .set("set_by", row.getSetBy())
                    .set("set_at", row.getSetAt()));
        }
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("CASH_OPENING")
                .entityId(openingAuditId(date))
                .action(existing == null ? "SET" : "UPDATE")
                .entryDate(date)
                .amount(row.getAmount())
                .detail("carried=" + carried
                        + (existing != null ? " before=" + existing.getAmount()
                                + (Boolean.TRUE.equals(existing.getHasDenominations()) ? "(denominations)" : "") : "")
                        + (denom != null ? " denominations=" + denom : "")
                        + (cleanNotes != null ? " notes=" + cleanNotes : ""))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE))
                .build());
        log.info("開始残高を手で決めた: date={} amount={} carried={} by={}", date, row.getAmount(), carried, operatorName);
        return row;
    }

    /**
     * 監査の entity_id（V22 で NOT NULL）。開始残高の行は日付が鍵なので yyyyMMdd の数（例 20260926）を入れる ——
     * 日付で引けて、読んだ人にも意味が分かる。
     */
    static long openingAuditId(LocalDate date) {
        return Long.parseLong(date.format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE));
    }

    /** 手で決めた開始残高を外し、前回の実測の引き継ぎへ戻す。無ければ何もしない */
    public void clearOpeningBalance(LocalDate date, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        DailyCashOpening existing = openingMapper.selectById(date);
        if (existing == null) return;
        openingMapper.deleteById(date);
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("CASH_OPENING")
                .entityId(openingAuditId(date))
                .action("DELETE")
                .entryDate(date)
                .amount(existing.getAmount())
                .detail("before=" + existing.getAmount() + " setBy=" + existing.getSetBy())
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE))
                .build());
    }

    // ========== 金種計算 ==========

    /**
     * 今日の仕入で払った現金（実付額）の行（契約 CASH-API-CONTRACT B の {@code GET /cash/spent-rows}）。
     * {@link CashSpentService} の同じ計算を通す —— 合計は実付額（伝票合計 − 印紙代）。日結の {@code purchaseSpent} と一致するのは v2 の日だけで、v3 の {@code purchaseSpent} は伝票合計（差は {@code stampDeductionTotal}）。
     */
    public Map<String, Object> spentRows(LocalDate date) {
        cashControlService.requireLegacyAmountReadAllowed(date, date);
        List<CashSpentService.Row> rows = spentService.rows(date, date);
        java.util.Map<Long, List<String>> namesBySlip = new java.util.HashMap<>();
        if (!rows.isEmpty()) {
            List<Long> slipIds = rows.stream().map(CashSpentService.Row::slipId).distinct().toList();
            for (SlipItem it : slipItemMapper.findBySlipIds(slipIds)) {
                if (it.getProductName() == null || it.getProductName().isBlank()) continue;
                List<String> names = namesBySlip.computeIfAbsent(it.getSlipId(), k -> new java.util.ArrayList<>());
                if (!names.contains(it.getProductName())) names.add(it.getProductName());
            }
        }
        BigDecimal total = BigDecimal.ZERO;
        BigDecimal stampTotal = BigDecimal.ZERO;
        List<Map<String, Object>> out = new java.util.ArrayList<>();
        for (CashSpentService.Row r : rows) {
            total = total.add(r.amount());
            stampTotal = stampTotal.add(r.stampDeduction());
            Map<String, Object> m = new java.util.LinkedHashMap<>();
            m.put("ledgerId", r.ledgerId());
            m.put("slipId", r.slipId());
            m.put("slipNo", r.slipNo());
            m.put("time", r.confirmedAt() != null ? r.confirmedAt().toString() : null);
            m.put("customerName", r.customerName());
            // 疑似同一取引の印は (日, 顧客 id) で付く。名前だけだと前端で同名の別人が 1 人にまとまる。顧客の無い伝票は null（non_null 設定で JSON から欠けることがある —— 前端は欠けても名前で見分ける）
            m.put("customerId", r.customerId());
            m.put("itemsSummary", itemsSummary(namesBySlip.get(r.slipId())));
            m.put("operatorName", r.operatorName());
            m.put("paymentMethod", "CASH");
            m.put("ledgerAmount", r.ledgerAmount());
            m.put("stampDeduction", r.stampDeduction());
            m.put("amount", r.amount());
            Map<String, Object> bundle = new java.util.LinkedHashMap<>();
            bundle.put("headSlipId", r.headSlipId());
            bundle.put("size", r.bundleSize());
            bundle.put("bundleTotal", r.bundleTotal());
            m.put("bundle", bundle);
            if (r.suspectedSameTransaction()) {
                // 表示だけの印。同じ客・同じ日に続きで連ねていない別伝票があり、取引が 1 回なら印紙の回数が変わる
                Map<String, Object> suspect = new java.util.LinkedHashMap<>();
                suspect.put("bundles", r.sameCustomerDayBundles());
                suspect.put("total", r.sameCustomerDayTotal());
                m.put("suspectedSameTransaction", suspect);
            }
            out.add(m);
        }
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("date", date.toString());
        result.put("total", total);
        result.put("stampDeductionTotal", stampTotal);
        result.put("rows", out);
        return result;
    }

    /** 先頭 2 品名＋「他 N」（品目が無ければ空） */
    static String itemsSummary(List<String> names) {
        if (names == null || names.isEmpty()) return "";
        String head = names.size() == 1 ? names.get(0) : names.get(0) + "・" + names.get(1);
        return names.size() > 2 ? head + " 他" + (names.size() - 2) : head;
    }

    /** 同じ日の結算・補充を直列にする鍵（接頭辞つき。契約 CASH-API-CONTRACT の「同一の鎖」） */
    private static LocalDateTime latest(LocalDateTime... xs) {
        LocalDateTime best = null;
        for (LocalDateTime x : xs) if (x != null && (best == null || x.isAfter(best))) best = x;
        return best;
    }

    public static String dayLockKey(LocalDate date) {
        return "cash-day:" + date;
    }

    /** 結算の備考の上限（旧ページと同じ 200 字） */
    static final int COUNT_NOTES_MAX = 200;

    /**
     * 結算（正式な日結を落とす）。<b>サーバが権威的に再計算する</b>（新式・formula_version=2）。
     * 結算済みの日への再 POST は同じ日を上書きする（旧値は監査へ）。旧式の日は旧式のまま再計算する。
     *
     * <ul>
     *   <li>画面が見ていた理論残高（{@code expectedTotalSeen}）とサーバの再計算が違う → 409 EXPECTED_CHANGED</li>
     *   <li>差額≠0 で備考が空 → 400 NOTES_REQUIRED／備考 &gt; 200 字 → 400 NOTES_TOO_LONG</li>
     * </ul>
     */
    public DailyCashCount saveCashCount(LocalDate date, DailyCashCount input) {
        cashControlService.requireLegacyWriteAllowed();
        // 同日の補充・結算を直列にする（結算の再計算と同時に補充が入って expected がずれるのを防ぐ）
        cashCountMapper.lockDay(dayLockKey(date));
        DailyCashCount existing = cashCountMapper.findByDate(date);

        // 理論残高 = getDailySummary と同一の計算（computeDayCash）。決算済みの日を再保存するときは<b>決算した時の版のまま</b>
        // （旧式は版も組成項も書き換えない＝「歴史日は動かさない」・第 2 版は第 2 版で組み直す）。未結算の日は今の版（第 3 版）。
        final int version = existing != null ? formulaVersionOf(existing) : CURRENT_FORMULA_VERSION;
        final boolean legacyDay = version == 1;
        DayCash day = computeDayCash(date, version);
        BigDecimal openingBalance = day.openingBalance();
        BigDecimal expectedTotal = day.expectedRemaining();

        BigDecimal countedTotal = calculateCountedTotal(input);
        BigDecimal difference = countedTotal.subtract(expectedTotal);

        if (input.getExpectedTotalSeen() != null && input.getExpectedTotalSeen().compareTo(expectedTotal) != 0) {
            Map<String, Object> extras = new java.util.LinkedHashMap<>();
            extras.put("expectedTotal", expectedTotal);
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.CONFLICT,
                    "EXPECTED_CHANGED", "理論残高が変わりました。もう一度ご確認ください", extras);
        }
        String notes = input.getNotes() == null ? "" : input.getNotes().trim();
        if (notes.length() > COUNT_NOTES_MAX) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "NOTES_TOO_LONG", "備考は " + COUNT_NOTES_MAX + " 文字以内で入力してください");
        }
        if (difference.signum() != 0 && notes.isEmpty()) {
            throw new com.scrapmetalrecycling.config.CashCodedException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "NOTES_REQUIRED", "差額があるときは備考（理由）を入力してください");
        }

        if (existing != null) {
            String before = String.format("countedTotal=%s expectedTotal=%s difference=%s closedBy=%s closedAt=%s notes=%s"
                            + " formulaVersion=%s opening=%s midDeposits=%s purchaseSpent=%s",
                    existing.getCountedTotal(), existing.getExpectedTotal(), existing.getDifference(),
                    existing.getClosedBy(), existing.getClosedAt(), existing.getNotes(),
                    existing.getFormulaVersion(), existing.getOpeningAmount() != null
                            ? existing.getOpeningAmount() : existing.getOpeningBalance(),
                    existing.getMidDeposits(), existing.getPurchaseSpent());
            existing.setYen10000(input.getYen10000());
            existing.setYen5000(input.getYen5000());
            existing.setYen1000(input.getYen1000());
            existing.setYen500(input.getYen500());
            existing.setYen100(input.getYen100());
            existing.setYen50(input.getYen50());
            existing.setYen10(input.getYen10());
            existing.setYen5(input.getYen5());
            existing.setYen1(input.getYen1());
            existing.setCountedTotal(countedTotal);
            existing.setOpeningBalance(openingBalance);
            existing.setExpectedTotal(expectedTotal);
            existing.setDifference(difference);
            existing.setClosedBy(input.getClosedBy());
            existing.setClosedAt(LocalDateTime.now());
            existing.setNotes(notes.isEmpty() ? null : notes);
            if (!legacyDay) {
                existing.setFormulaVersion(version);
                existing.setOpeningAmount(openingBalance);
                existing.setMidDeposits(day.totalDeposits());
                existing.setPurchaseSpent(day.totalCashSlipPayments());
            }
            if (version >= 3) applyStampOut(existing, date, day);
            cashCountMapper.updateById(existing);

            // 既存の日結を上書き（訂正）した監査（過去日の随時訂正に対応するための唯一の痕跡）。
            // 初回作成（existing == null）は「記録」であって「訂正」ではないので対象外
            // （addDeposit/addExpense と同様、監査は UPDATE/DELETE のみに絞る既存方針を踏襲）
            cashAuditLogMapper.insert(CashAuditLog.builder()
                    .entityType("CASH_COUNT")
                    .entityId(existing.getId())
                    .action("UPDATE")
                    .entryDate(date)
                    .amount(countedTotal)
                    .detail("before: " + before)
                    .operatorName(input.getClosedBy())
                    .createdAt(LocalDateTime.now())
                    .build());
            log.info("日結を訂正: date={} {} -> countedTotal={} difference={} by={}",
                    date, before, countedTotal, difference, input.getClosedBy());
            return existing;
        } else {
            input.setCountDate(date);
            input.setCountedTotal(countedTotal);
            input.setOpeningBalance(openingBalance);
            input.setExpectedTotal(expectedTotal);
            input.setDifference(difference);
            input.setClosedAt(LocalDateTime.now());
            input.setNotes(notes.isEmpty() ? null : notes);
            input.setFormulaVersion(version);
            input.setOpeningAmount(openingBalance);
            input.setMidDeposits(day.totalDeposits());
            input.setPurchaseSpent(day.totalCashSlipPayments());
            applyStampOut(input, date, day);
            cashCountMapper.insert(input);
            return input;
        }
    }

    /**
     * 第 3 版の決算の行へ、その日の印紙代と STEP 1 の記録（誰・いつ）を写す。STEP 1 が今の額と一致するときだけ人と時刻を写す
     * （押した後に印紙代が変わった・押していない → null。再決算で一致しなくなっても、前に写した人と時刻は消さない）。
     */
    private void applyStampOut(DailyCashCount row, LocalDate date, DayCash day) {
        row.setStampTotal(day.stampDeduction());
        row.setStampCount(day.stampCount());
        DailyCashStampOut out = stampOutMapper.selectById(date);
        if (out != null && out.getAmount() != null && out.getAmount().compareTo(day.stampDeduction()) == 0) {
            row.setStampOutBy(out.getTakenBy());
            row.setStampOutAt(out.getTakenAt());
        }
    }

    public DailyCashCount getCashCount(LocalDate date) {
        cashControlService.requireLegacyAmountReadAllowed(date, date);
        return cashCountMapper.findByDate(date);
    }

    private BigDecimal calculateCountedTotal(DailyCashCount c) {
        long total = 0L;
        total += (long) c.getYen10000() * 10000;
        total += (long) c.getYen5000() * 5000;
        total += (long) c.getYen1000() * 1000;
        total += (long) c.getYen500() * 500;
        total += (long) c.getYen100() * 100;
        total += (long) c.getYen50() * 50;
        total += (long) c.getYen10() * 10;
        total += (long) c.getYen5() * 5;
        total += (long) c.getYen1();
        return BigDecimal.valueOf(total);
    }

    // ========== 出納帳の統計区（第二批 Step7） ==========

    /**
     * 品目別集計。口径の錨は {@link LedgerAnalyticsMapper} 参照 —
     * ここでは status/slip_type/VOID の絞り込みを一切足さない。
     */
    @Transactional(readOnly = true)
    public List<LedgerAnalyticsDTO.ProductSummaryRow> getLedgerProductSummary(LocalDate dateFrom, LocalDate dateTo) {
        List<Map<String, Object>> rows = ledgerAnalyticsMapper.findProductSummary(dateFrom, dateTo);
        Map<LedgerProductGroupKey, List<Map<String, Object>>> quantityRows = ledgerAnalyticsMapper
                .findProductQuantityAnalysis(dateFrom, dateTo).stream()
                .collect(java.util.stream.Collectors.groupingBy(row -> new LedgerProductGroupKey(
                        (String) row.get("product_name"), (String) row.get("legacy_unit"))));
        List<LedgerAnalyticsDTO.ProductSummaryRow> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            String unit = (String) row.get("unit");
            BigDecimal totalWeight = toBigDecimal(row.get("total_weight"));
            BigDecimal totalAmount = toBigDecimal(row.get("total_amount"));
            LedgerAnalyticsDTO.QuantitySummary analysis = buildLedgerQuantitySummary(quantityRows.getOrDefault(
                    new LedgerProductGroupKey((String) row.get("product_name"), unit), List.of()));
            // タイヤ（本）等 kg 以外の単位、または重量0（分母が立たない）は単価を出さない —
            // 本数を分母にした「円/kg」は捏造値になる（計画書の関鍵陷阱⑤）
            BigDecimal avgUnitPrice = ("kg".equals(unit) && totalWeight.compareTo(BigDecimal.ZERO) > 0)
                    ? totalAmount.divide(totalWeight, 2, java.math.RoundingMode.HALF_UP)
                    : null;
            out.add(LedgerAnalyticsDTO.ProductSummaryRow.builder()
                    .productName((String) row.get("product_name"))
                    .unit(unit)
                    .count(toInt(row.get("line_count")))
                    .totalWeight(totalWeight)
                    .totalAmount(totalAmount)
                    .avgUnitPrice(avgUnitPrice)
                    .slipIds(parseSlipIds((String) row.get("slip_ids")))
                    .quantityBreakdown(analysis.getQuantityBreakdown())
                    .unitAverages(analysis.getUnitAverages())
                    .excludedAmounts(analysis.getExcludedAmounts())
                    .build());
        }
        return out;
    }

    /** 全記帳仕入の明細数量。品名欠落も扱うが、現金・残高・伝票金額は算出しない。 */
    @Transactional(readOnly = true)
    public LedgerAnalyticsDTO.QuantitySummary getLedgerQuantitySummary(LocalDate dateFrom, LocalDate dateTo) {
        return buildLedgerQuantitySummary(ledgerAnalyticsMapper.findQuantitySummary(dateFrom, dateTo));
    }

    private record LedgerProductGroupKey(String productName, String legacyUnit) { }

    private LedgerAnalyticsDTO.QuantitySummary buildLedgerQuantitySummary(List<Map<String, Object>> rows) {
        Map<String, BigDecimal> quantities = new java.util.TreeMap<>();
        Map<String, BigDecimal> amountsWithQuantity = new java.util.TreeMap<>();
        long unknownRows = 0;
        long missingSlips = 0;
        BigDecimal zeroQuantityAmount = BigDecimal.ZERO;
        BigDecimal unknownUnitAmount = BigDecimal.ZERO;
        for (Map<String, Object> row : rows) {
            String unit = (String) row.get("unit");
            if (unit != null) {
                quantities.merge(unit, toBigDecimal(row.get("quantity")), BigDecimal::add);
                amountsWithQuantity.merge(unit, toBigDecimal(row.get("amount_with_quantity")), BigDecimal::add);
            }
            if (row.get("unknown_unit_rows") instanceof Number n) unknownRows += n.longValue();
            if (row.get("missing_detail_slips") instanceof Number n) missingSlips += n.longValue();
            zeroQuantityAmount = zeroQuantityAmount.add(toBigDecimal(row.get("zero_quantity_amount")));
            unknownUnitAmount = unknownUnitAmount.add(toBigDecimal(row.get("unknown_unit_amount")));
        }
        List<ReportStatsDTO.UnitAverage> unitAverages = quantities.entrySet().stream().map(entry -> {
            BigDecimal quantity = entry.getValue();
            BigDecimal amount = amountsWithQuantity.get(entry.getKey());
            return ReportStatsDTO.UnitAverage.builder()
                    .unit(entry.getKey()).quantity(quantity).amountWithQuantity(amount)
                    .avgUnitPrice(quantity.compareTo(BigDecimal.ZERO) > 0
                            ? amount.divide(quantity, 2, java.math.RoundingMode.HALF_UP) : null)
                    .build();
        }).toList();
        QuantityBreakdownDTO breakdown = QuantityBreakdownDTO.builder()
                .quantities(quantities.entrySet().stream()
                        .map(entry -> new QuantityBreakdownDTO.Quantity(entry.getKey(), entry.getValue())).toList())
                .unknownUnitRows(unknownRows).missingDetailSlips(missingSlips).build();
        return new LedgerAnalyticsDTO.QuantitySummary(breakdown, unitAverages,
                new ReportStatsDTO.ExcludedAmounts(zeroQuantityAmount, unknownUnitAmount));
    }

    /** {@code "101,102,103"} → {@code [101L,102L,103L]}。空/nullは空リスト */
    private List<Long> parseSlipIds(String csv) {
        if (csv == null || csv.isBlank()) {
            return List.of();
        }
        List<Long> out = new java.util.ArrayList<>();
        for (String part : csv.split(",")) {
            if (!part.isBlank()) {
                out.add(Long.valueOf(part.trim()));
            }
        }
        return out;
    }

    /**
     * 日別合計（毎日の推移・曜日別統計）。{@link #getLedgerEntriesByRange} を使い回さない理由は
     * {@link LedgerAnalyticsMapper#findDailyTotals} のJavadoc参照 — enrichLedgerSequences の
     * 追加クエリを避けるための専用の軽量パス。
     */
    @Transactional(readOnly = true)
    public List<LedgerAnalyticsDTO.DailyTotalRow> getLedgerDailyTotals(LocalDate dateFrom, LocalDate dateTo) {
        List<Map<String, Object>> rows = ledgerAnalyticsMapper.findDailyTotals(dateFrom, dateTo);
        List<LedgerAnalyticsDTO.DailyTotalRow> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            out.add(LedgerAnalyticsDTO.DailyTotalRow.builder()
                    .date(toLocalDate(row.get("entry_date")))
                    .count(toInt(row.get("count")))
                    .cashOut(toBigDecimal(row.get("cash_out")))
                    .nonCashOut(toBigDecimal(row.get("non_cash_out")))
                    .build());
        }
        return out;
    }

    /** {@link #getLedgerMisfiled} の理由: 伝票が既に売り。この行はそもそも存在してはいけない */
    public static final String MISFILED_SALE_IN_LEDGER = "SALE_IN_LEDGER";
    /** {@link #getLedgerMisfiled} の理由: 伝票は仕入だが相手が売り先。要人手確認 */
    public static final String MISFILED_SALES_PARTNER_AS_PURCHASE = "SALES_PARTNER_AS_PURCHASE";

    /**
     * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
     *
     * <p>一覧・集計・理論残高が仕入だけを見るようになった代わりに、外れた行を人へ返す窓。
     * 詳しい経緯は {@link com.scrapmetalrecycling.mapper.LedgerAnalyticsMapper#findMisfiled}。</p>
     *
     * <p><b>ここは判定するだけで、1 行も直さない。</b> 直すのは
     * {@code SlipService.reclassifyLedgeredSlipAsSale} を人が明示的に叩いたときだけ —
     * V19 が「立て過ぎ → 仕入が黙って売り扱いになり金額の2倍ずれる」と警告しているとおり、
     * 売り先フラグは既定であって断定ではない（いつも売る相手から一回買うこともある）。</p>
     *
     * <p>⚠️ <b>呼び出し元がもう1つある</b>（2026-09-02）:
     * {@code PurchaseMatrixService.misfiledWarning} が仕入記録の画面へ同じ判定を出すために
     * これを呼ぶ。判定を2箇所に書き写さないための意図的な共有なので、
     * <b>ここに門（残高開示の制限など）を足すと仕入記録の画面も巻き添えで止まる</b>。
     * 足すときは向こうの Javadoc も見ること。</p>
     */
    @Transactional(readOnly = true)
    public List<LedgerAnalyticsDTO.MisfiledRow> getLedgerMisfiled(LocalDate dateFrom, LocalDate dateTo) {
        List<Map<String, Object>> rows = ledgerAnalyticsMapper.findMisfiled(dateFrom, dateTo);
        List<LedgerAnalyticsDTO.MisfiledRow> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            String slipType = (String) row.get("slip_type");
            boolean salesPartner = Boolean.TRUE.equals(row.get("customer_sales_partner"));
            out.add(LedgerAnalyticsDTO.MisfiledRow.builder()
                    .entryId(toLong(row.get("entry_id")))
                    .entryDate(toLocalDate(row.get("entry_date")))
                    .slipId(toLong(row.get("slip_id")))
                    .slipNo(toInt(row.get("slip_no")))
                    .customerName((String) row.get("customer_name"))
                    .amount(toBigDecimal(row.get("amount")))
                    .paymentMethod((String) row.get("payment_method"))
                    .slipType(slipType)
                    .slipVersion(row.get("slip_version") instanceof Number n ? n.intValue() : null)
                    .customerSalesPartner(salesPartner)
                    // 売りが先。既に売りなら「相手が売り先かどうか」はもう論点ではない
                    .reason("SALE".equals(slipType)
                            ? MISFILED_SALE_IN_LEDGER
                            : MISFILED_SALES_PARTNER_AS_PURCHASE)
                    .build());
        }
        return out;
    }

    /** Map値 → Long 安全変換（id 系。0 に倒さず null を返す — 存在しない ID を捏造しない） */
    private Long toLong(Object obj) {
        return obj instanceof Number n ? n.longValue() : null;
    }

    /** Map値 → int 安全変換 */
    private int toInt(Object obj) {
        if (obj == null) return 0;
        if (obj instanceof Number) return ((Number) obj).intValue();
        return 0;
    }

    /** Map値 → BigDecimal 安全変換 */
    private BigDecimal toBigDecimal(Object obj) {
        if (obj instanceof BigDecimal) return (BigDecimal) obj;
        if (obj instanceof Number) return BigDecimal.valueOf(((Number) obj).doubleValue());
        return BigDecimal.ZERO;
    }

    /** Map値 → LocalDate 安全変換 */
    private LocalDate toLocalDate(Object obj) {
        if (obj instanceof java.sql.Date) return ((java.sql.Date) obj).toLocalDate();
        if (obj instanceof LocalDate) return (LocalDate) obj;
        return null;
    }

    /** Map値 → LocalDateTime 安全変換（{@code printed_at} 用） */
    private LocalDateTime toLocalDateTime(Object obj) {
        if (obj instanceof java.sql.Timestamp) return ((java.sql.Timestamp) obj).toLocalDateTime();
        if (obj instanceof LocalDateTime) return (LocalDateTime) obj;
        return null;
    }

    /**
     * まだ出納帳に届いていない・届いたら {@link #getLedgerMisfiled} と同じ形の事故になる伝票
     * （2026-08-22）。詳しい経緯は
     * {@link com.scrapmetalrecycling.mapper.LedgerAnalyticsMapper#findUnconfirmedSalesPartnerPurchases}。
     *
     * <p><b>ここも判定するだけで、1 行も直さない。</b> 直すのは
     * {@code PATCH /slips/{id}/slip-type}（既存の汎用エンドポイント）を人が明示的に叩いたとき。</p>
     */
    @Transactional(readOnly = true)
    public List<LedgerAnalyticsDTO.UnconfirmedSalesPartnerRow> getUnconfirmedSalesPartnerPurchases() {
        LocalDate floor = LocalDate.parse(pendingFloorDate);
        List<Map<String, Object>> rows = ledgerAnalyticsMapper.findUnconfirmedSalesPartnerPurchases(floor);
        List<LedgerAnalyticsDTO.UnconfirmedSalesPartnerRow> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            out.add(LedgerAnalyticsDTO.UnconfirmedSalesPartnerRow.builder()
                    .slipId(toLong(row.get("slip_id")))
                    .slipNo(toInt(row.get("slip_no")))
                    .customerName((String) row.get("customer_name"))
                    .amount(toBigDecimal(row.get("amount")))
                    .paymentMethod((String) row.get("payment_method"))
                    .printedAt(toLocalDateTime(row.get("printed_at")))
                    .slipVersion(row.get("slip_version") instanceof Number n ? n.intValue() : null)
                    .build());
        }
        return out;
    }

    /**
     * 印刷済み・出納帳未記入の伝票の崖（floor）。2024-05〜2026-03 の Excel 一括移行データ
     * （毎月700〜1600件・永久に PRINTED のまま）を未記入帯から外す境界で、
     * 従来は前端 {@code useLedgerStats.ts} に硬編碼されていた値を後端の設定に引き上げたもの。
     * 生産実測で 2026-04-01 と定めた経緯は {@link LedgerAnalyticsMapper} の Javadoc 参照。
     */
    @org.springframework.beans.factory.annotation.Value("${app.cash.pending-floor-date:2026-04-01}")
    private String pendingFloorDate = "2026-04-01";

    /**
     * 印刷済み・出納帳未記入の伝票一覧（未記入帯の母数）。
     * floor は {@code app.cash.pending-floor-date} から読む — 前端に日付を持たせない。
     *
     * @param nonCashOnly true なら現金以外（月結・振込）だけを返す
     */
    @Transactional(readOnly = true)
    public List<LedgerAnalyticsDTO.PendingPrintedRow> getLedgerPendingPrinted(boolean nonCashOnly) {
        LocalDate floor = LocalDate.parse(pendingFloorDate);
        List<Map<String, Object>> rows = ledgerAnalyticsMapper.findPendingPrintedPurchases(floor, nonCashOnly);
        List<LedgerAnalyticsDTO.PendingPrintedRow> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            out.add(LedgerAnalyticsDTO.PendingPrintedRow.builder()
                    .id(toLong(row.get("id")))
                    .slipNo(toInt(row.get("slip_no")))
                    .customerName((String) row.get("customer_name"))
                    .plateNo((String) row.get("plate_no"))
                    .totalAmount(toBigDecimal(row.get("total_amount")))
                    .paymentMethod((String) row.get("payment_method"))
                    .status((String) row.get("status"))
                    .slipType((String) row.get("slip_type"))
                    .printedAt(toLocalDateTime(row.get("printed_at")))
                    .version(row.get("version") instanceof Number n ? n.intValue() : null)
                    .fromExcel(Boolean.TRUE.equals(row.get("from_excel")))
                    .transactionDate(toLocalDateTime(row.get("transaction_date")))
                    .build());
        }
        return out;
    }
}
