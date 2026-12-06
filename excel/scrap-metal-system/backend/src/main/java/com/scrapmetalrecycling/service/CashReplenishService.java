package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashDeposit;
import com.scrapmetalrecycling.entity.DailyCashOpening;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashDepositMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import com.scrapmetalrecycling.mapper.DailyCashOpeningMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.CRC32;

/**
 * 現金補充の「今日の累計枚数」（1b・大王 2026-10-08）。
 *
 * <p>画面は「いまの総枚数」を送る。サーバは同日の advisory lock（結算と同じ鍵）を取り、最新の累計との差を
 * <b>1 行の流水（正負可）</b>として {@code cash_deposits} に記録する。減らす操作は負の増分で、流水は消さない。
 * 同じ冪等キーの再送は最初の結果をそのまま返す。</p>
 *
 * <p>草稿 v3（大王 2026-10-19 点頭）から: 格子は見るだけ。お金を動かしたら「記録を追加」で 1 件ずつ —— 入れる／取り出す／両替
 * （{@link #record}）。記録の中は面額ごとの行で、行ごとに直す・消す・戻す（{@link #editLine}・{@link #deleteLine}・{@link #restoreLine}）。
 * 理由は任意。<b>負になる面額があっても止めない</b>（{@code negative} で知らせ、画面が赤くする）。
 * 「今日の変更」（{@code changes}）の 1 件ずつに取り消す（{@link #undo}）がある。行の形は {@link CashReplenishLines}。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CashReplenishService {

    /** 面額（2000 円札は退役）。{@code CashManagementService.DENOMINATIONS} と同じ並び */
    static final String[] KEYS = {"yen10000", "yen5000", "yen1000", "yen500", "yen100", "yen50", "yen10", "yen5", "yen1"};
    static final int[] VALUES = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};
    static final int MAX_COUNT = 999_999;

    private final CashDepositMapper depositMapper;
    private final DailyCashCountMapper cashCountMapper;
    private final DailyCashOpeningMapper openingMapper;
    private final CashAuditLogMapper cashAuditLogMapper;
    private final CashControlService cashControlService;
    /** まるごとの取消・戻す（取り消すの逆操作）。CashManagementService は本クラスを注入しない（循環なし） */
    private final CashManagementService cashManagementService;

    // ------------------------------------------------------------------ 読み

    @Transactional(readOnly = true)
    public Map<String, Object> today(LocalDate date) {
        return render(date, rowsOf(date));
    }

    // ------------------------------------------------------------------ 書き

    @Transactional
    public Map<String, Object> replenish(LocalDate date, Map<String, ?> target, String idempotencyKey,
                                         Long baseVersion, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 64) {
            throw new IllegalArgumentException("idempotencyKey は必須です（64 文字以内）");
        }
        if (target == null) {
            throw new IllegalArgumentException("target は必須です");
        }
        int[] want = parseTarget(target);
        // 結算と同じ鍵: 補充と結算の再計算が同時に走って expected がずれるのを防ぐ
        cashCountMapper.lockDay(CashManagementService.dayLockKey(date));

        List<CashDeposit> rows = rowsOf(date);
        CashDeposit sameKey = depositMapper.findByIdempotencyKey(idempotencyKey);
        if (sameKey != null) {
            if (!date.equals(sameKey.getDepositDate())) {
                // 鍵は全体で一意（V140）。別の日の更新に使い回された鍵は再送ではない
                throw new IllegalArgumentException("idempotencyKey は別の日の更新で使われています");
            }
            return render(date, rows); // 再送 — 最初の結果（いまの状態）をそのまま返す
        }
        if (baseVersion != null && baseVersion != versionOf(rows)) {
            throw new CashCodedException(HttpStatus.CONFLICT, "REPLENISH_STALE",
                    "補充の内容が変わりました。最新の枚数をご確認ください", Map.of("current", render(date, rows)));
        }
        int[] have = totalsOf(rows);
        int[] delta = new int[KEYS.length];
        long amount = 0;
        boolean any = false;
        for (int i = 0; i < KEYS.length; i++) {
            if (want[i] < 0) {
                // 未指定（-1）は「変えない」
                delta[i] = 0;
            } else {
                delta[i] = want[i] - have[i];
            }
            if (delta[i] != 0) any = true;
            amount += (long) delta[i] * VALUES[i];
        }
        if (!any) {
            return render(date, rows); // 差が無い — 何も書かない
        }
        CashDeposit row = CashDeposit.builder()
                .depositDate(date)
                .depositTime(LocalDateTime.now())
                .amount(BigDecimal.valueOf(amount))
                .depositType("ADDITIONAL")
                .operatorName(operatorName)
                .notes("現金補充の累計更新")
                .idempotencyKey(idempotencyKey)
                .build();
        List<CashReplenishLines.Line> lines = CashReplenishLines.fromDelta(delta);
        CashReplenishLines.apply(row, lines);
        row.setEntryKind(CashReplenishLines.kindOf(row, lines));
        depositMapper.insert(row);
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("REPLENISH")
                .entryDate(date)
                .amount(row.getAmount())
                .detail("delta=" + java.util.Arrays.toString(delta))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("現金補充の累計を更新: date={} delta={} amount={} by={}", date, java.util.Arrays.toString(delta), amount, operatorName);
        return render(date, rowsOf(date));
    }

    /**
     * 「＋ 補充する」（v3・大王 2026-10-16）: 入れた枚数（増分・0 以上）を 1 件の「入れる」記録として足す。
     * 開単頁の「現金補充」が使う（書き方・監査・取消の履歴は {@link #record} と 1 本）。
     */
    @Transactional
    public Map<String, Object> add(LocalDate date, Map<String, ?> add, String notes, String idempotencyKey,
                                   String operatorName) {
        if (add == null) {
            throw new IllegalArgumentException("add は必須です");
        }
        String memo = notes == null || notes.isBlank() ? null : notes.trim();
        if (memo != null && memo.length() > 40) {
            throw new IllegalArgumentException("メモは 40 文字以内で入力してください");
        }
        return record(date, CashReplenishLines.IN, add, Map.of(), memo != null ? memo : ADD_NOTE, idempotencyKey, operatorName);
    }

    /**
     * 「記録を追加」（草稿 v3）: 入れる（IN）／取り出す（OUT）／両替（EXCHANGE・入れると取り出すの両方）を 1 件の記録として足す。
     * 入れるは {@code in} だけ・取り出すは {@code out} だけを読む。両替の差し引きが ¥0 でなくても保存する（画面が差を知らせる）。
     * 理由は任意（100 文字まで）。取り出した結果その日の面額が負になっても止めない。
     */
    @Transactional
    public Map<String, Object> record(LocalDate date, String kind, Map<String, ?> in, Map<String, ?> out, String reason,
                                      String idempotencyKey, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 64) {
            throw new IllegalArgumentException("idempotencyKey は必須です（64 文字以内）");
        }
        if (!CashReplenishLines.IN.equals(kind) && !CashReplenishLines.OUT.equals(kind) && !CashReplenishLines.EXCHANGE.equals(kind)) {
            throw new IllegalArgumentException("kind は IN / OUT / EXCHANGE のどれかです");
        }
        int[] inN = positive(CashReplenishLines.OUT.equals(kind) ? null : in);
        int[] outN = positive(CashReplenishLines.IN.equals(kind) ? null : out);
        List<CashReplenishLines.Line> lines = CashReplenishLines.fromInOut(inN, outN);
        if (lines.isEmpty()) {
            throw new IllegalArgumentException("枚数を入れてください");
        }
        if (CashReplenishLines.EXCHANGE.equals(kind)
                && (java.util.Arrays.stream(inN).noneMatch(n -> n > 0) || java.util.Arrays.stream(outN).noneMatch(n -> n > 0))) {
            // 片側だけの両替は入れる／取り出すと同じ動き。種類だけ「両替」と残ると後で読み違える（Codex 査読 #984）
            throw new IllegalArgumentException("両替は入れる・取り出すの両方に枚数を入れてください");
        }
        String why = recordReason(reason);
        cashCountMapper.lockDay(CashManagementService.dayLockKey(date));
        CashDeposit sameKey = depositMapper.findByIdempotencyKey(idempotencyKey);
        if (sameKey != null) {
            if (!date.equals(sameKey.getDepositDate())) {
                throw new IllegalArgumentException("idempotencyKey は別の日の更新で使われています");
            }
            return render(date, rowsOf(date)); // 再送
        }
        CashDeposit row = CashDeposit.builder()
                .depositDate(date)
                .depositTime(LocalDateTime.now())
                .depositType("ADDITIONAL")
                .operatorName(operatorName)
                .notes(why)
                .idempotencyKey(idempotencyKey)
                .entryKind(kind)
                .build();
        CashReplenishLines.apply(row, lines);
        depositMapper.insert(row);
        int[] delta = countsOf(row);
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("REPLENISH")
                .entryDate(date)
                .amount(row.getAmount())
                .detail("delta=" + java.util.Arrays.toString(delta) + " kind=" + kind)
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
        log.info("② の記録を追加: date={} kind={} delta={} amount={} by={}", date, kind, java.util.Arrays.toString(delta), row.getAmount(), operatorName);
        return render(date, rowsOf(date));
    }

    /** 記録の理由（任意・100 文字まで・改行は空白へ）。空なら null */
    static String recordReason(String reason) {
        String why = reason == null ? "" : reason.strip();
        if (why.isEmpty()) return null;
        if (why.length() > 100) {
            throw new IllegalArgumentException("理由は 100 文字以内で入力してください");
        }
        return why.replaceAll("[\\r\\n]+", " ");
    }

    /** 入れる／取り出すの枚数（0 以上・未指定は 0）。null は全部 0 */
    private static int[] positive(Map<String, ?> counts) {
        int[] out = new int[KEYS.length];
        if (counts == null) return out;
        int[] c = parseTarget(counts);
        for (int i = 0; i < KEYS.length; i++) out[i] = Math.max(0, c[i]);
        return out;
    }

    /**
     * 補充 1 件の枚数をまとめて直す（旧い経路・理由は任意）。行は消さずに書き換え、前後の枚数と理由を監査（DEPOSIT UPDATE）に残す。
     * 記録の行（V168）は直した後の枚数から作り直す。負になる面額があっても止めない（草稿 v3）。
     * 草稿 v3 の画面は行ごとの {@link #editLine} を使う。
     */
    @Transactional
    public Map<String, Object> edit(Long id, Map<String, ?> counts, String reason, String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        String why = optionalReason(reason);
        if (counts == null) {
            throw new IllegalArgumentException("counts は必須です");
        }
        LocalDate date = requireReplenishRow(id).getDepositDate();
        int[] after = parseSigned(counts);
        long amount = 0;
        boolean any = false;
        for (int i = 0; i < KEYS.length; i++) {
            if (after[i] != 0) any = true;
            amount += (long) after[i] * VALUES[i];
        }
        if (!any) {
            throw new IllegalArgumentException("枚数が全部 0 になります。この補充を取り消すときは「取り消す」を使ってください");
        }
        cashCountMapper.lockDay(CashManagementService.dayLockKey(date));
        // 日の鍵を取ってから読み直す: 鍵待ちの間に別端末が同じ行を直した／消した場合、古い行で上書きしたり消えた行へ監査を書いたりしない（#878 Codex P1）
        CashDeposit row = requireReplenishRow(id);
        int[] before = countsOf(row);
        BigDecimal beforeAmount = row.getAmount();
        if (java.util.Arrays.equals(before, after)) {
            return render(date, rowsOf(date)); // 変わっていない — 何も書かない
        }
        List<CashReplenishLines.Line> lines = CashReplenishLines.fromDelta(after);
        writeLines(row, lines, CashReplenishLines.kindOf(row, lines));
        auditEdit(row, date, before, beforeAmount, after, BigDecimal.valueOf(amount), "", why, operatorName);
        log.info("現金補充を訂正: id={} {} -> {} by={}", id, java.util.Arrays.toString(before), java.util.Arrays.toString(after), operatorName);
        return render(date, rowsOf(date));
    }

    // ------------------------------------------------------------------ 行ごとの操作（草稿 v3）

    static final String OP_EDIT = "EDIT";
    static final String OP_LINE_DELETE = "LINE_DELETE";
    static final String OP_LINE_RESTORE = "LINE_RESTORE";

    /** 記録の 1 行の枚数を直す（1 以上・0 にするなら {@link #deleteLine}）。理由は任意 */
    @Transactional
    public Map<String, Object> editLine(Long id, int line, Integer count, String reason, Long undoOf, String operatorName) {
        if (count == null || count < 1) {
            throw new IllegalArgumentException("枚数は 1 以上で入れてください（0 にするときは「削除」）");
        }
        if (count > MAX_COUNT) {
            throw new IllegalArgumentException("枚数が大きすぎます");
        }
        return lineOp(id, line, OP_EDIT, count, reason, undoOf, operatorName);
    }

    /** 記録の 1 行を消す（隠すだけ・{@link #restoreLine} で戻せる）。理由は任意 */
    @Transactional
    public Map<String, Object> deleteLine(Long id, int line, String reason, Long undoOf, String operatorName) {
        return lineOp(id, line, OP_LINE_DELETE, null, reason, undoOf, operatorName);
    }

    /** 消した 1 行を戻す */
    @Transactional
    public Map<String, Object> restoreLine(Long id, int line, String reason, Long undoOf, String operatorName) {
        return lineOp(id, line, OP_LINE_RESTORE, null, reason, undoOf, operatorName);
    }

    private Map<String, Object> lineOp(Long id, int line, String op, Integer count, String reason, Long undoOf,
                                       String operatorName) {
        cashControlService.requireLegacyWriteAllowed();
        String why = optionalReason(reason);
        LocalDate date = requireReplenishRow(id).getDepositDate();
        cashCountMapper.lockDay(CashManagementService.dayLockKey(date));
        CashDeposit row = requireReplenishRow(id); // 鍵を取ってから読み直す（edit と同じ）
        List<CashReplenishLines.Line> lines = CashReplenishLines.of(row);
        if (line < 0 || line >= lines.size()) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "REPLENISH_LINE_NOT_FOUND",
                    "この行は見つかりません（画面を開き直してください）", Map.of());
        }
        CashReplenishLines.Line l = lines.get(line);
        int from = l.n;
        switch (op) {
            case OP_EDIT -> {
                if (!l.live()) {
                    throw new CashCodedException(HttpStatus.CONFLICT, "REPLENISH_LINE_DELETED",
                            "この行は削除済みです。先に「元に戻す」を押してください", Map.of());
                }
                if (l.n == count) return render(date, rowsOf(date)); // 変わっていない
                l.n = count;
            }
            case OP_LINE_DELETE -> {
                if (!l.live()) return render(date, rowsOf(date)); // 既に消した（二重押し）
                l.deletedAt = LocalDateTime.now().toString();
                l.deletedBy = operatorName;
            }
            case OP_LINE_RESTORE -> {
                if (l.live()) return render(date, rowsOf(date)); // 既に戻した
                l.deletedAt = null;
                l.deletedBy = null;
            }
            default -> throw new IllegalArgumentException("op: " + op);
        }
        int[] before = countsOf(row);
        BigDecimal beforeAmount = row.getAmount();
        writeLines(row, lines, CashReplenishLines.kindOf(row, lines));
        int[] after = CashReplenishLines.net(lines);
        auditEdit(row, date, before, beforeAmount, after, BigDecimal.valueOf(CashReplenishLines.amountOf(after)),
                " line=" + line + " op=" + op + " from=" + from + " to=" + l.n + (undoOf != null ? " undo=" + undoOf : ""),
                why, operatorName);
        log.info("② の記録の行を操作: id={} line={} op={} by={}", id, line, op, operatorName);
        return render(date, rowsOf(date));
    }

    /** 行・差し引きの枚数・金額・種類を書く（消した行は書けない＝404） */
    private void writeLines(CashDeposit row, List<CashReplenishLines.Line> lines, String kind) {
        CashReplenishLines.apply(row, lines);
        int[] c = countsOf(row);
        var uw = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>()
                .eq("id", row.getId()).isNull("deleted_at")
                .set("amount", row.getAmount())
                .set("yen_10000", c[0]).set("yen_5000", c[1]).set("yen_1000", c[2])
                .set("yen_500", c[3]).set("yen_100", c[4]).set("yen_50", c[5])
                .set("yen_10", c[6]).set("yen_5", c[7]).set("yen_1", c[8])
                .set("entry_lines", row.getEntryLines())
                .set("entry_kind", kind);
        if (depositMapper.update(null, uw) != 1) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "REPLENISH_NOT_FOUND",
                    "この補充は見つかりません（既に取り消された可能性があります）", Map.of());
        }
    }

    /** 訂正の監査（DEPOSIT UPDATE）。形は {@link #EDIT_DETAIL}・「今日の変更」の時系列（CashChangeTimelineService）も読む */
    private void auditEdit(CashDeposit row, LocalDate date, int[] before, BigDecimal beforeAmount, int[] after,
                           BigDecimal amount, String lineSuffix, String reason, String operatorName) {
        cashAuditLogMapper.insert(CashAuditLog.builder()
                .entityType("DEPOSIT")
                .entityId(row.getId())
                .action("UPDATE")
                .entryDate(date)
                .amount(amount)
                .detail("replenish-edit before=" + java.util.Arrays.toString(before)
                        + " beforeAmount=" + beforeAmount
                        + " after=" + java.util.Arrays.toString(after)
                        + lineSuffix
                        + " reason=" + (reason == null ? "" : reason))
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build());
    }

    // ------------------------------------------------------------------ 今日の変更の取り消す（草稿 v3）

    /** 取り消すとき何をするか（{@link #planUndo}・実行は {@link #undo}） */
    public record UndoPlan(LocalDate date, String action, Long depositId, Integer line, Integer count) {
        public static final String DELETE_ENTRY = "DELETE_ENTRY";
        public static final String RESTORE_ENTRY = "RESTORE_ENTRY";
        public static final String RESTORE_LINE = "RESTORE_LINE";
        public static final String SET_COUNT = "SET_COUNT";
    }

    /**
     * 「今日の変更」の 1 件を取り消すときの逆の操作を決める。取り消せない（既に取り消した・戻す系・旧い形・
     * 補充以外）なら 409 REPLENISH_UNDO_UNAVAILABLE。記録を追加→その記録を消す／まるごと削除→戻す／
     * 行の削除→行を戻す／行の枚数→元の枚数へ。
     */
    @Transactional(readOnly = true)
    public UndoPlan planUndo(Long auditId) {
        CashAuditLog a = auditId == null ? null : cashAuditLogMapper.selectById(auditId);
        if (a == null || !"DEPOSIT".equals(a.getEntityType()) || a.getEntryDate() == null || a.getEntityId() == null) {
            throw undoUnavailable();
        }
        for (Map<String, Object> c : changesOf(a.getEntryDate())) {
            if (!auditId.equals(c.get("id"))) continue;
            if (!Boolean.TRUE.equals(c.get("undoable"))) throw undoUnavailable();
            String type = (String) c.get("type");
            Long dep = a.getEntityId();
            return switch (type) {
                case "ADD" -> new UndoPlan(a.getEntryDate(), UndoPlan.DELETE_ENTRY, dep, null, null);
                case "DELETE" -> new UndoPlan(a.getEntryDate(), UndoPlan.RESTORE_ENTRY, dep, null, null);
                case "LINE_DELETE" -> new UndoPlan(a.getEntryDate(), UndoPlan.RESTORE_LINE, dep, (Integer) c.get("line"), null);
                case "LINE_EDIT" -> new UndoPlan(a.getEntryDate(), UndoPlan.SET_COUNT, dep, (Integer) c.get("line"), (Integer) c.get("from"));
                default -> throw undoUnavailable();
            };
        }
        throw undoUnavailable();
    }

    /**
     * 「今日の変更」の 1 件を取り消す（{@link #planUndo} の逆操作を実行）。逆操作の監査に {@code undo=<auditId>} が残り、
     * 元の変更は「取り消し済み」になる。応答はその日の補充の最新
     */
    @Transactional
    public Map<String, Object> undo(Long auditId, String operatorName) {
        UndoPlan plan = planUndo(auditId);
        switch (plan.action()) {
            case UndoPlan.DELETE_ENTRY -> cashManagementService.deleteDeposit(plan.depositId(), operatorName, null, auditId);
            case UndoPlan.RESTORE_ENTRY -> cashManagementService.restoreDeposit(plan.depositId(), operatorName, null, auditId);
            case UndoPlan.RESTORE_LINE -> restoreLine(plan.depositId(), plan.line(), null, auditId, operatorName);
            case UndoPlan.SET_COUNT -> editLine(plan.depositId(), plan.line(), plan.count(), null, auditId, operatorName);
            default -> throw new IllegalStateException(plan.action());
        }
        return today(plan.date());
    }

    private static CashCodedException undoUnavailable() {
        return new CashCodedException(HttpStatus.CONFLICT, "REPLENISH_UNDO_UNAVAILABLE",
                "この変更は取り消せません（既に取り消したか、取り消せない種類です）", Map.of());
    }

    private static final java.util.regex.Pattern UNDO_MARK = java.util.regex.Pattern.compile("(?:^|\\s)undo=(\\d+)(?:\\s|$)");

    /**
     * 今日の変更（新しい順）: 記録の追加・行の枚数・行の削除と戻す・まるごと削除と戻す。経費用の入金は出さない。
     * {@code undone}＝取り消し済み（後の監査が {@code undo=この id} を持つ／消したものが後で戻された）。
     * {@code undoable}＝いま取り消せる（追加・まるごと削除・行の削除・行の枚数。戻す系と旧い形は取り消さない）。
     * 行の枚数は、その行の今の枚数がこの直しの後の値のときだけ（＝その行の最新の直し）。
     */
    private List<Map<String, Object>> changesOf(LocalDate date) {
        Map<Long, CashDeposit> current = new java.util.HashMap<>(); // いまの状態（消した行も）
        for (CashDeposit d : depositMapper.findByDateWithDeleted(date)) {
            if (isReplenishRow(d)) current.put(d.getId(), d);
        }
        List<CashAuditLog> audits = cashAuditLogMapper.findDepositAudits(date);
        if (audits == null) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        java.util.Set<Long> undoneIds = new java.util.HashSet<>();
        for (CashAuditLog a : audits) {
            java.util.regex.Matcher u = UNDO_MARK.matcher(a.getDetail() == null ? "" : a.getDetail());
            if (u.find()) undoneIds.add(Long.parseLong(u.group(1)));
        }
        for (int i = 0; i < audits.size(); i++) {
            CashAuditLog a = audits.get(i);
            CashDeposit now = a.getEntityId() == null ? null : current.get(a.getEntityId());
            if (now == null) continue;
            boolean live = now.getDeletedAt() == null;
            String detail = a.getDetail() == null ? "" : a.getDetail();
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("id", a.getId());
            c.put("at", a.getCreatedAt() == null ? null : a.getCreatedAt().toString());
            c.put("by", a.getOperatorName());
            c.put("depositId", a.getEntityId());
            c.put("amount", a.getAmount());
            String type;
            Integer line = null, from = null, to = null;
            boolean undoable;
            switch (a.getAction() == null ? "" : a.getAction()) {
                case "REPLENISH" -> {
                    type = "ADD";
                    undoable = live; // 取り消す＝その記録を消す（もう消えていれば無い）
                }
                case "DELETE" -> {
                    type = "DELETE";
                    undoable = !live; // 取り消す＝戻す
                }
                case "RESTORE" -> {
                    type = "RESTORE";
                    undoable = false;
                }
                case "UPDATE" -> {
                    java.util.regex.Matcher m = EDIT_DETAIL.matcher(detail);
                    if (m.matches() && m.group(4) != null) {
                        line = Integer.parseInt(m.group(4));
                        from = Integer.parseInt(m.group(6));
                        to = Integer.parseInt(m.group(7));
                        type = switch (m.group(5)) {
                            case OP_LINE_DELETE -> "LINE_DELETE";
                            case OP_LINE_RESTORE -> "LINE_RESTORE";
                            default -> "LINE_EDIT";
                        };
                        List<CashReplenishLines.Line> ls = CashReplenishLines.of(now);
                        boolean lineLive = line < ls.size() && ls.get(line).live();
                        undoable = live && switch (type) {
                            case "LINE_DELETE" -> line < ls.size() && !lineLive;
                            // 今の枚数がこの直しの後の値のときだけ（後で直し直した行の古い直しを取り消すと、後の直しを黙って上書きする）
                            case "LINE_EDIT" -> lineLive && ls.get(line).n == to;
                            default -> false;
                        };
                    } else {
                        type = "EDIT"; // まとめての訂正・旧ページの訂正（取り消すは無い）
                        undoable = false;
                    }
                }
                default -> {
                    continue;
                }
            }
            boolean undone = undoneIds.contains(a.getId()) || laterReverses(audits, i, type, line);
            java.util.regex.Matcher own = UNDO_MARK.matcher(detail);
            Long undoOf = own.find() ? Long.parseLong(own.group(1)) : null;
            if (undoOf != null) undoable = false; // 取り消した操作そのもの（取り消すの取り消すは出さない）
            c.put("undoOf", undoOf);
            c.put("type", type);
            c.put("line", line);
            c.put("from", from);
            c.put("to", to);
            c.put("reason", reasonOf(detail));
            c.put("undone", undone);
            c.put("undoable", undoable && !undone);
            out.add(c);
        }
        java.util.Collections.reverse(out);
        return out;
    }

    /** 削除系の取り消し済み: 後で同じ記録（同じ行）が戻されていれば、取り消すはもう要らない */
    private static boolean laterReverses(List<CashAuditLog> audits, int i, String type, Integer line) {
        CashAuditLog a = audits.get(i);
        for (int k = i + 1; k < audits.size(); k++) {
            CashAuditLog b = audits.get(k);
            if (!a.getEntityId().equals(b.getEntityId())) continue;
            if ("DELETE".equals(type) && "RESTORE".equals(b.getAction())) return true;
            if ("LINE_DELETE".equals(type) && "UPDATE".equals(b.getAction())) {
                java.util.regex.Matcher m = EDIT_DETAIL.matcher(b.getDetail() == null ? "" : b.getDetail());
                if (m.matches() && OP_LINE_RESTORE.equals(m.group(5)) && String.valueOf(line).equals(m.group(4))) return true;
            }
        }
        return false;
    }

    /** 取消の前の確認: 補充の行であること（理由は任意・草稿 v3）。取消そのものは {@code CashManagementService.deleteDeposit} */
    @Transactional(readOnly = true)
    public LocalDate checkDeletable(Long id, String reason) {
        optionalReason(reason);
        return requireReplenishRow(id).getDepositDate();
    }

    /**
     * 戻す前の確認: 消した（隠した）補充の行であること。戻すそのものは {@code CashManagementService.restoreDeposit}。
     * V167 より前に物理削除した行・経費用の行・生きている行は 404 REPLENISH_NOT_FOUND
     */
    @Transactional(readOnly = true)
    public LocalDate checkRestorable(Long id) {
        CashDeposit row = id == null ? null : depositMapper.findDeletedById(id);
        if (row == null || !isReplenishRow(row) || row.getDepositDate() == null) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "REPLENISH_NOT_FOUND",
                    "戻せる補充が見つかりません（既に戻したか、戻せない古い取消です）", Map.of());
        }
        return row.getDepositDate();
    }

    /** 戻すときの任意の理由（空なら null・200 文字まで・改行は空白へ） */
    public static String optionalReason(String reason) {
        String why = reason == null ? "" : reason.strip();
        return why.isEmpty() ? null : requireReason(why);
    }

    /** 監査に書く形の理由（前後の空白・改行を落とす）。必須の確認は {@link #requireReason} */
    public static String cleanReason(String reason) {
        return requireReason(reason);
    }

    static String requireReason(String reason) {
        String why = reason == null ? "" : reason.strip();
        if (why.isEmpty()) {
            throw new IllegalArgumentException("理由を入力してください");
        }
        if (why.length() > 200) {
            throw new IllegalArgumentException("理由は 200 文字以内で入力してください");
        }
        return why.replaceAll("[\\r\\n]+", " ");
    }

    private CashDeposit requireReplenishRow(Long id) {
        CashDeposit row = id == null ? null : depositMapper.findLiveById(id);
        if (row == null || !isReplenishRow(row) || row.getDepositDate() == null) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "REPLENISH_NOT_FOUND",
                    "この補充は見つかりません（既に取り消された可能性があります）", Map.of());
        }
        return row;
    }

    /** 監査 detail から理由を読む（出納帳の金額修正は JSON の reason、他は末尾の {@code reason=}）。無ければ null */
    public static String reasonOf(String detail) {
        if (detail == null || detail.isEmpty()) return null;
        if (detail.startsWith("{")) {
            java.util.regex.Matcher j = JSON_REASON.matcher(detail);
            return j.find() ? j.group(1).replace("\\\"", "\"").replace("\\\\", "\\") : null;
        }
        java.util.regex.Matcher m = TAIL_REASON.matcher(detail);
        if (!m.find()) return null;
        String r = m.group(1).strip();
        return r.isEmpty() ? null : r;
    }

    private static final java.util.regex.Pattern JSON_REASON =
            java.util.regex.Pattern.compile("\"reason\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
    private static final java.util.regex.Pattern TAIL_REASON =
            java.util.regex.Pattern.compile("(?:^|\\s)reason=(.*)$", java.util.regex.Pattern.DOTALL);

    /** 補充の記録の既定のメモ（開単頁でメモを書かなかったとき） */
    static final String ADD_NOTE = "現金補充";

    // ------------------------------------------------------------------ 純関数

    /** 補充の対象（仕入用の入金。経費用 EXPENSE_FUND は別の財布） */
    static boolean isReplenishRow(CashDeposit d) {
        return !"EXPENSE_FUND".equals(d.getDepositType());
    }

    /** 各面額の累計枚数（内訳の無い旧行は金額にだけ効き、枚数には出ない） */
    static int[] totalsOf(List<CashDeposit> rows) {
        int[] t = new int[KEYS.length];
        for (CashDeposit d : rows) {
            int[] c = countsOf(d);
            for (int i = 0; i < t.length; i++) t[i] += c[i];
        }
        return t;
    }

    static int[] countsOf(CashDeposit d) {
        Integer[] v = {d.getYen10000(), d.getYen5000(), d.getYen1000(), d.getYen500(), d.getYen100(),
                d.getYen50(), d.getYen10(), d.getYen5(), d.getYen1()};
        int[] out = new int[v.length];
        for (int i = 0; i < v.length; i++) out[i] = v[i] == null ? 0 : v[i];
        return out;
    }

    static void setCounts(CashDeposit d, int[] c) {
        d.setYen10000(c[0]); d.setYen5000(c[1]); d.setYen1000(c[2]); d.setYen500(c[3]); d.setYen100(c[4]);
        d.setYen50(c[5]); d.setYen10(c[6]); d.setYen5(c[7]); d.setYen1(c[8]);
    }

    /** その日の補充流水の世代（行の id・金額・内訳から作る。編集・削除・追加のどれでも変わる） */
    static long versionOf(List<CashDeposit> rows) {
        CRC32 crc = new CRC32();
        for (CashDeposit d : rows) {
            StringBuilder sb = new StringBuilder().append(d.getId()).append(':').append(d.getAmount());
            for (int x : countsOf(d)) sb.append(',').append(x);
            sb.append(';');
            crc.update(sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        return crc.getValue();
    }

    /** {@code remaining} の累計が負になる面額のキー（無ければ空）。止めずに画面へ知らせる（草稿 v3） */
    static List<String> negativeKeys(List<CashDeposit> remaining) {
        int[] t = totalsOf(remaining);
        List<String> neg = new ArrayList<>();
        for (int i = 0; i < t.length; i++) if (t[i] < 0) neg.add(KEYS[i]);
        return neg;
    }

    /** 取消の監査 detail 末尾に付ける面額の増減。内訳の無い旧行（全面額が null）には付けない（0 枚と区別する） */
    static String deleteDeltaSuffix(CashDeposit d) {
        boolean hasBreakdown = d.getYen10000() != null || d.getYen5000() != null || d.getYen1000() != null
                || d.getYen500() != null || d.getYen100() != null || d.getYen50() != null
                || d.getYen10() != null || d.getYen5() != null || d.getYen1() != null;
        return hasBreakdown ? " delta=" + java.util.Arrays.toString(countsOf(d)) : "";
    }

    private static final java.util.regex.Pattern DELETE_DETAIL = java.util.regex.Pattern.compile(
            "^type=(\\S*) time=(\\S*) operator=(.*?) notes=(.*?)(?: delta=\\[([-0-9, ]*)\\])?(?: undo=(\\d+))?(?: reason=(.*))?$", java.util.regex.Pattern.DOTALL);

    /**
     * 取り消された補充の痕跡（新しい順）。旧い記録（面額なし）は delta が null。経費資金の削除は含めない。
     * V167 から: 戻した行（いま生きている）は出さない。同じ行を消す→戻す→消すと監査が 2 本あるので、最後の 1 本だけ出す。
     * {@code restorable}＝いま隠れていて戻せる（V167 より前に物理削除した行は false）。
     */
    private List<Map<String, Object>> cancelledOf(LocalDate date) {
        List<Map<String, Object>> out = new ArrayList<>();
        java.util.Set<Long> hidden = new java.util.HashSet<>(nzIds(depositMapper.findDeletedIdsByDate(date)));
        java.util.Set<Long> live = new java.util.HashSet<>();
        for (CashDeposit d : depositMapper.findByDate(date)) live.add(d.getId());
        java.util.Set<Long> seen = new java.util.HashSet<>();
        List<CashAuditLog> deletes = new ArrayList<>(cashAuditLogMapper.findDepositDeletes(date));
        java.util.Collections.reverse(deletes); // 新しい順に見て、同じ行は最後の取消だけ残す
        for (CashAuditLog a : deletes) {
            if (a.getEntityId() != null && (live.contains(a.getEntityId()) || !seen.add(a.getEntityId()))) continue;
            String detail = a.getDetail() == null ? "" : a.getDetail();
            java.util.regex.Matcher m = DELETE_DETAIL.matcher(detail);
            String type = null, time = null, operator = null;
            Map<String, Integer> delta = null;
            if (!m.matches()) continue; // 読めない形式の記録は補充の取消とは言い切れないので出さない
            {
                type = m.group(1); time = m.group(2); operator = m.group(3);
                if (m.group(5) != null) {
                    String[] p = m.group(5).split(",");
                    if (p.length == KEYS.length) {
                        delta = new LinkedHashMap<>();
                        for (int k = 0; k < KEYS.length; k++) delta.put(KEYS[k], Integer.parseInt(p[k].trim()));
                    }
                }
            }
            if ("EXPENSE_FUND".equals(type)) continue;
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("id", a.getEntityId());
            r.put("time", time == null || time.equals("null") ? null : time);
            r.put("operator", operator);
            r.put("delta", delta);
            r.put("amount", a.getAmount());
            r.put("cancelledAt", a.getCreatedAt() == null ? null : a.getCreatedAt().toString());
            r.put("cancelledBy", a.getOperatorName());
            r.put("reason", m.group(7) == null || m.group(7).isBlank() ? null : m.group(7).strip());
            r.put("restorable", a.getEntityId() != null && hidden.contains(a.getEntityId()));
            out.add(r);
        }
        return out; // 既に新しい順
    }

    private static List<Long> nzIds(List<Long> ids) {
        return ids == null ? List.of() : ids;
    }

    // ------------------------------------------------------------------ 内部
    private static final java.util.regex.Pattern EDIT_DETAIL = java.util.regex.Pattern.compile(
            "^replenish-edit before=\\[([-0-9, ]*)\\] beforeAmount=(\\S*) after=\\[([-0-9, ]*)\\]"
                    + "(?: line=(\\d+) op=(\\S+) from=(\\d+) to=(\\d+))?(?: undo=(\\d+))? reason=(.*)$",
            java.util.regex.Pattern.DOTALL);

    /** 補充 1 行ごとの訂正の履歴（古い順）: いつ・誰が・前後の枚数と金額・理由。旧ページの訂正は前後の枚数なし */
    private Map<Long, List<Map<String, Object>>> historyByRow(LocalDate date) {
        Map<Long, List<Map<String, Object>>> out = new java.util.HashMap<>();
        List<CashAuditLog> audits = cashAuditLogMapper.findDepositAudits(date);
        if (audits == null) return out;
        for (CashAuditLog a : audits) {
            if (!"UPDATE".equals(a.getAction()) || a.getEntityId() == null) continue;
            Map<String, Object> h = new LinkedHashMap<>();
            h.put("at", a.getCreatedAt() == null ? null : a.getCreatedAt().toString());
            h.put("by", a.getOperatorName());
            h.put("amount", a.getAmount());
            String detail = a.getDetail() == null ? "" : a.getDetail();
            java.util.regex.Matcher m = EDIT_DETAIL.matcher(detail);
            if (m.matches()) {
                h.put("before", denomMap(m.group(1)));
                h.put("beforeAmount", m.group(2).equals("null") ? null : new BigDecimal(m.group(2)));
                h.put("after", denomMap(m.group(3)));
                String why = m.group(9).strip();
                h.put("reason", why.isEmpty() ? null : why);
            } else {
                h.put("before", null);
                h.put("beforeAmount", null);
                h.put("after", null);
                h.put("reason", null);
            }
            out.computeIfAbsent(a.getEntityId(), k -> new ArrayList<>()).add(h);
        }
        return out;
    }

    private static Map<String, Integer> denomMap(String csv) {
        String[] p = csv.split(",");
        if (p.length != KEYS.length) return null;
        Map<String, Integer> m = new LinkedHashMap<>();
        for (int k = 0; k < KEYS.length; k++) m.put(KEYS[k], Integer.parseInt(p[k].trim()));
        return m;
    }


    private List<CashDeposit> rowsOf(LocalDate date) {
        List<CashDeposit> rows = new ArrayList<>();
        for (CashDeposit d : depositMapper.findByDate(date)) {
            if (isReplenishRow(d)) rows.add(d);
        }
        return rows;
    }

    /** target を読む。未指定の面額は -1（変えない）。負の値は 409 REPLENISH_NEGATIVE、yen2000 は 422、他は 400 */
    private static int[] parseTarget(Map<String, ?> target) {
        if (target.containsKey("yen2000")) {
            throw new RetiredCashDenominationException("yen2000");
        }
        int[] out = new int[KEYS.length];
        java.util.Arrays.fill(out, -1);
        for (Map.Entry<String, ?> e : target.entrySet()) {
            int idx = java.util.Arrays.asList(KEYS).indexOf(e.getKey());
            if (idx < 0) throw new IllegalArgumentException("未知の面額です: " + e.getKey());
            Object raw = e.getValue();
            if (!(raw instanceof Number n) || n.doubleValue() != Math.rint(n.doubleValue())) {
                throw new IllegalArgumentException(e.getKey() + " は整数で指定してください");
            }
            long v = n.longValue();
            if (v < 0) {
                throw new CashCodedException(HttpStatus.CONFLICT, "REPLENISH_NEGATIVE",
                        "枚数に負の値は指定できません（" + e.getKey() + "）", Map.of("denominations", List.of(e.getKey())));
            }
            if (v > MAX_COUNT) throw new IllegalArgumentException(e.getKey() + " が大きすぎます");
            out[idx] = (int) v;
        }
        return out;
    }

    /** 1 行の枚数（正負可・全面額）。未指定は 0。yen2000 は 422、他の不正は 400 */
    private static int[] parseSigned(Map<String, ?> counts) {
        if (counts.containsKey("yen2000")) {
            throw new RetiredCashDenominationException("yen2000");
        }
        int[] out = new int[KEYS.length];
        for (Map.Entry<String, ?> e : counts.entrySet()) {
            int idx = java.util.Arrays.asList(KEYS).indexOf(e.getKey());
            if (idx < 0) throw new IllegalArgumentException("未知の面額です: " + e.getKey());
            Object raw = e.getValue();
            if (raw == null) continue;
            if (!(raw instanceof Number n) || n.doubleValue() != Math.rint(n.doubleValue())) {
                throw new IllegalArgumentException(e.getKey() + " は整数で指定してください");
            }
            long v = n.longValue();
            if (Math.abs(v) > MAX_COUNT) throw new IllegalArgumentException(e.getKey() + " が大きすぎます");
            out[idx] = (int) v;
        }
        return out;
    }

    private Map<String, Object> render(LocalDate date, List<CashDeposit> rows) {
        int[] t = totalsOf(rows);
        Map<String, Integer> totals = new LinkedHashMap<>();
        for (int i = 0; i < KEYS.length; i++) totals.put(KEYS[i], t[i]);

        DailyCashOpening manual = openingMapper.selectById(date);
        Map<Long, List<Map<String, Object>>> history = historyByRow(date);
        int[] ins = new int[KEYS.length];
        int[] outs = new int[KEYS.length];
        BigDecimal total = BigDecimal.ZERO;
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = rows.size() - 1; i >= 0; i--) { // 新しい順
            CashDeposit d = rows.get(i);
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("id", d.getId());
            r.put("time", d.getDepositTime() == null ? null : d.getDepositTime().toString());
            r.put("operator", d.getOperatorName());
            int[] c = countsOf(d);
            Map<String, Integer> delta = new LinkedHashMap<>();
            for (int k = 0; k < KEYS.length; k++) delta.put(KEYS[k], c[k]);
            r.put("delta", delta);
            r.put("amount", d.getAmount());
            r.put("notes", d.getNotes());
            List<CashReplenishLines.Line> ls = CashReplenishLines.of(d);
            r.put("kind", CashReplenishLines.kindOf(d, ls));
            List<Map<String, Object>> lineOut = new ArrayList<>();
            for (int k = 0; k < ls.size(); k++) {
                CashReplenishLines.Line l = ls.get(k);
                int idx = l.index();
                if (idx < 0) continue;
                Map<String, Object> lm = new LinkedHashMap<>();
                lm.put("line", k);
                lm.put("denomination", KEYS[idx]);
                lm.put("direction", l.s > 0 ? "IN" : "OUT");
                lm.put("count", l.n);
                lm.put("deleted", !l.live());
                lm.put("deletedAt", l.deletedAt);
                lm.put("deletedBy", l.deletedBy);
                lineOut.add(lm);
                if (l.live()) {
                    if (l.s > 0) ins[idx] += l.n;
                    else outs[idx] += l.n;
                }
            }
            r.put("lines", lineOut);
            r.put("history", history.getOrDefault(d.getId(), List.of()));
            out.add(r);
        }
        for (CashDeposit d : rows) {
            // 旧「開始残高の修正」入金は、手填の初期資金がある日は開始残高の一部（式から外れる）
            boolean legacyAdjust = manual != null && "ADDITIONAL".equals(d.getDepositType())
                    && com.scrapmetalrecycling.mapper.CashDepositMapper.LEGACY_OPENING_ADJUST_NOTE.equals(d.getNotes());
            if (!legacyAdjust && d.getAmount() != null) total = total.add(d.getAmount());
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("date", date.toString());
        body.put("version", versionOf(rows));
        body.put("totals", totals);
        body.put("totalAmount", total);
        Map<String, Integer> inTotals = new LinkedHashMap<>();
        Map<String, Integer> outTotals = new LinkedHashMap<>();
        for (int i = 0; i < KEYS.length; i++) {
            inTotals.put(KEYS[i], ins[i]);
            outTotals.put(KEYS[i], outs[i]);
        }
        body.put("inTotals", inTotals);
        body.put("outTotals", outTotals);
        body.put("negative", negativeKeys(rows)); // 負の面額（止めない・画面が赤で知らせる）
        body.put("rows", out);
        body.put("cancelled", cancelledOf(date));
        body.put("changes", changesOf(date));
        return body;
    }
}
