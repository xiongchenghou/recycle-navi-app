package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashDeposit;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashDepositMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 今日の精算「今日の変更」（v3 ⑥・見るだけ・大王 2026-10-18 草稿 案A）。
 *
 * <p>その日の初期資金・補充・出納帳の取消／補記・手書き経費の訂正／取消・精算（入れ直し）を、
 * 監査表（cash_audit_log）と日結の行から<b>時刻順</b>に組み立てる。伝票ごとの通常の記入は出さない。
 * 何も書かない・何も直さない —— ここは読むだけ。</p>
 *
 * <p>{@code expectedDelta} は「その変更であるべき残高がいくら動いたか」。新式の式
 * （初期資金 ＋ 補充 − 実付額）に入るものだけ数字を返し、入らないもの（経費・精算）と
 * 記録から確かに言えないもの（旧い取消・旧い金額修正）は null —— 画面はその行に「あるべき残高」を出さない。</p>
 */
@Service
@RequiredArgsConstructor
public class CashChangeTimelineService {

    private final CashAuditLogMapper cashAuditLogMapper;
    private final CashDepositMapper depositMapper;
    private final DailyCashCountMapper cashCountMapper;
    private final CashControlService cashControlService;

    /** 同じ人が続けて初期資金を直した記録はこの間隔までを 1 件にまとめる（入力中の自動保存で行が増えないように） */
    static final Duration OPENING_MERGE_WINDOW = Duration.ofMinutes(5);

    // readOnly にしない: 読む権限の確認（requireLegacyAmountReadAllowed）が口座の行を FOR UPDATE で押さえる
    @Transactional
    public Map<String, Object> timeline(LocalDate date) {
        cashControlService.requireLegacyAmountReadAllowed(date, date);
        DailyCashCount count = cashCountMapper.findByDate(date);
        int formulaVersion = count != null && (count.getFormulaVersion() == null || count.getFormulaVersion() == 1) ? 1 : 2;
        // 消した行も渡す（V167）: 監査の無い旧い補充は行の時刻で「足した」を出すので、消した後も行が要る ——
        // 無いと「消した」だけが残って、あるべき残高の動きが −金額 になる（足した＋消した＋戻した で合うように）
        return assemble(cashAuditLogMapper.findDayTimeline(date), depositMapper.findByDateWithDeleted(date), count, formulaVersion, date);
    }

    // ------------------------------------------------------------------ 純関数（単体テストの対象）

    static Map<String, Object> assemble(List<CashAuditLog> audits, List<CashDeposit> deposits,
                                        DailyCashCount count, int formulaVersion) {
        return assemble(audits, deposits, count, formulaVersion, null);
    }

    /** @param date 見ている日。旧ページで別の日へ移された補充（この日から出て行った分）を見分けるのに使う */
    static Map<String, Object> assemble(List<CashAuditLog> audits, List<CashDeposit> deposits,
                                        DailyCashCount count, int formulaVersion, LocalDate date) {
        List<CashAuditLog> rows = audits == null ? List.of() : audits;
        Map<Long, CashDeposit> depositById = new HashMap<>();
        if (deposits != null) for (CashDeposit d : deposits) if (d.getId() != null) depositById.put(d.getId(), d);
        // 入金の種類（経費用の財布か）。行が後で消えても、削除・訂正の記録に残した type から引けるようにする
        Map<Long, String> depositType = new HashMap<>();
        for (CashAuditLog a : rows) {
            if (!"DEPOSIT".equals(a.getEntityType()) || a.getEntityId() == null || a.getDetail() == null) continue;
            String t = group("DELETE".equals(a.getAction()) || "RESTORE".equals(a.getAction())
                    ? DEPOSIT_TYPE : LEGACY_DEPOSIT_TYPE, a.getDetail());
            if (t != null && !t.isEmpty()) depositType.putIfAbsent(a.getEntityId(), t);
        }
        for (CashDeposit d : depositById.values()) if (d.getDepositType() != null) depositType.put(d.getId(), d.getDepositType());

        List<Item> items = new ArrayList<>();
        Set<Long> replenishAudited = new HashSet<>();
        List<CashAuditLog> countUpdates = new ArrayList<>();
        for (CashAuditLog a : rows) {
            String key = a.getEntityType() + ":" + a.getAction();
            if ("DEPOSIT:REPLENISH".equals(key) && a.getEntityId() != null) replenishAudited.add(a.getEntityId());
            if ("CASH_COUNT:UPDATE".equals(key)) { countUpdates.add(a); continue; }
            Item it = fromAudit(a, depositType, formulaVersion, date);
            if (it != null) items.add(it);
        }
        // 監査の無い補充の追加（旧ページの「入金」など）は入金の行そのものの時刻で並べる
        if (deposits != null) {
            for (CashDeposit d : deposits) {
                if (d.getId() == null || replenishAudited.contains(d.getId()) || isExpenseFund(d.getDepositType())) continue;
                Item it = new Item(d.getDepositTime(), d.getOperatorName(), "REPLENISH", "REPLENISH_ADD");
                it.amount = d.getAmount();
                it.after = d.getAmount();
                it.expectedDelta = d.getAmount();
                items.add(it);
            }
        }
        items.addAll(settleItems(count, countUpdates));
        items.sort(Comparator.comparing((Item i) -> i.at, Comparator.nullsFirst(Comparator.naturalOrder())));

        // 決算の境目 = 最初の精算の時刻（草稿「ここから決算後」）。精算そのものの行は境目の前に置く
        LocalDateTime closeAt = null;
        for (Item i : items) if ("SETTLE".equals(i.kind)) { closeAt = i.at; break; }
        for (Item i : items) {
            i.afterClose = closeAt != null && i.at != null && i.at.isAfter(closeAt) && !"SETTLE".equals(i.kind);
        }
        List<Item> merged = mergeOpeningEdits(items);

        List<Map<String, Object>> out = new ArrayList<>();
        int afterClose = 0;
        for (Item i : merged) {
            out.add(i.toMap());
            if (i.afterClose) afterClose++;
        }
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("closedAt", closeAt != null ? closeAt.toString() : null);
        res.put("afterCloseCount", afterClose);
        res.put("items", out);
        return res;
    }

    private static Item fromAudit(CashAuditLog a, Map<Long, String> depositType, int formulaVersion, LocalDate date) {
        String detail = a.getDetail() == null ? "" : a.getDetail();
        String reason = CashReplenishService.reasonOf(detail);
        Item it;
        switch (a.getEntityType() + ":" + a.getAction()) {
            case "LEDGER:CANCEL" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "LEDGER", "LEDGER_CANCEL");
                it.removal = true;
                it.amount = a.getAmount();
                it.slipNo = group(SLIP_NO, detail);
                it.expectedDelta = decimal(group(EXPECTED_DELTA, detail)); // 10-18 より前の取消は記録が無い → null
            }
            case "LEDGER:ADD" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "LEDGER", "LEDGER_ADD");
                it.amount = a.getAmount();
                it.slipNo = group(SLIP_NO, detail);
                it.expectedDelta = decimal(group(EXPECTED_DELTA, detail));
            }
            case "LEDGER:AFTER_CHANGE" -> {
                // 事後の支払方法・売買の訂正（裁定 266）。伝票の日の行が出入りした分を、束の前後の差で記録してある
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "LEDGER", "LEDGER_AFTER_CHANGE");
                it.amount = a.getAmount();
                it.slipNo = group(SLIP_NO, detail);
                it.expectedDelta = decimal(group(EXPECTED_DELTA, detail));
            }
            case "LEDGER:AMOUNT_EDIT" -> {
                // 旧い出納帳の金額修正（10-16 晩で停止）。印紙控除の変化が記録に無いので残高への効果は言わない
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "LEDGER", "LEDGER_AMOUNT");
                it.before = decimal(group(JSON_BEFORE, detail));
                it.after = decimal(group(JSON_AFTER, detail));
                it.amount = it.after != null ? it.after : a.getAmount();
            }
            case "LEDGER:MOVE" -> {
                // 別の日へ移す（第 7 批）。元の日と移した先の日に 1 行ずつ。あるべき残高の動きは記録した束の差（元 +・先 −）
                Matcher m = MOVE.matcher(detail);
                boolean out = m.find() && "to".equals(m.group(1));
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "LEDGER", out ? "LEDGER_MOVE_OUT" : "LEDGER_MOVE_IN");
                it.amount = a.getAmount();
                if (out) it.before = a.getAmount(); else it.after = a.getAmount();
                it.otherDate = safeGroup(m, 2);
                it.slipNo = blankToNull(group(MOVE_SLIP_NOS, detail));
                it.expectedDelta = decimal(group(EXPECTED_DELTA, detail));
            }
            case "DEPOSIT:REPLENISH" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "REPLENISH", "REPLENISH_ADD");
                it.amount = a.getAmount();
                it.after = a.getAmount();
                it.expectedDelta = a.getAmount();
            }
            case "DEPOSIT:UPDATE" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "REPLENISH", "REPLENISH_EDIT");
                it.after = a.getAmount();
                it.amount = a.getAmount();
                Matcher v3 = REPLENISH_EDIT.matcher(detail);
                Matcher legacy = LEGACY_DEPOSIT_BEFORE.matcher(detail);
                if (v3.find()) {
                    it.before = decimal(v3.group(1));
                    it.expectedDelta = a.getAmount() == null || it.before == null ? null : a.getAmount().subtract(it.before);
                } else if (legacy.find()) {
                    if (isExpenseFund(depositType.get(a.getEntityId()))) return null; // 経費用の財布は手元の残高と別
                    if (date != null && date.toString().equals(legacy.group(1))
                            && a.getEntryDate() != null && !a.getEntryDate().equals(date)) {
                        // この日から別の日へ移した訂正: この日の分はまるごと無くなった（移した先の日は label で示す）
                        it.before = decimal(legacy.group(2));
                        it.after = null;
                        it.removal = true;
                        it.label = a.getEntryDate().toString();
                        it.expectedDelta = it.before == null ? null : it.before.negate();
                        break;
                    }
                    boolean sameDay = a.getEntryDate() != null && a.getEntryDate().toString().equals(legacy.group(1));
                    // 別の日から移してきた訂正は、この日には「増えた」だけ
                    it.before = sameDay ? decimal(legacy.group(2)) : null;
                    BigDecimal base = sameDay ? it.before : BigDecimal.ZERO;
                    it.expectedDelta = a.getAmount() == null || base == null ? null : a.getAmount().subtract(base);
                }
            }
            case "DEPOSIT:DELETE" -> {
                if (isExpenseFund(group(DEPOSIT_TYPE, detail))) return null;
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "REPLENISH", "REPLENISH_DELETE");
                it.removal = true;
                it.amount = a.getAmount();
                it.before = a.getAmount();
                it.expectedDelta = a.getAmount() == null ? null : a.getAmount().negate();
            }
            case "DEPOSIT:RESTORE" -> {
                // 取り消した補充を戻した（V167）。消したときの金額のまま足し戻る
                if (isExpenseFund(group(DEPOSIT_TYPE, detail))) return null;
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "REPLENISH", "REPLENISH_RESTORE");
                it.amount = a.getAmount();
                it.after = a.getAmount();
                it.expectedDelta = a.getAmount();
            }
            case "CASH_OPENING:SET", "CASH_OPENING:UPDATE" -> {
                boolean set = "SET".equals(a.getAction());
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "OPENING", set ? "OPENING_SET" : "OPENING_EDIT");
                it.after = a.getAmount();
                it.amount = a.getAmount();
                BigDecimal carried = decimal(group(OPENING_CARRIED, detail));
                if (set) {
                    // 新式は手で決めなければ 0、旧式は前回の実測を引き継いでいた
                    it.before = formulaVersion == 1 ? carried : null;
                    BigDecimal base = formulaVersion == 1 ? carried : BigDecimal.ZERO;
                    it.expectedDelta = a.getAmount() == null || base == null ? null : a.getAmount().subtract(base);
                } else {
                    it.before = decimal(group(OPENING_BEFORE, detail));
                    it.expectedDelta = a.getAmount() == null || it.before == null ? null : a.getAmount().subtract(it.before);
                }
            }
            case "CASH_OPENING:DELETE" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "OPENING", "OPENING_CLEAR");
                it.removal = true;
                it.before = a.getAmount();
                it.amount = a.getAmount();
                // 新式は外すと 0 へ戻る。旧式は前回の実測へ戻るが、その額が記録に無いので言わない
                it.expectedDelta = formulaVersion == 1 || a.getAmount() == null ? null : a.getAmount().negate();
            }
            case "EXPENSE:UPDATE" -> {
                // 経費は小口現金の財布 —— あるべき残高の式に入らない（expectedDelta は null）
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "EXPENSE", "EXPENSE_EDIT");
                it.after = a.getAmount();
                it.amount = a.getAmount();
                Matcher v3 = EXPENSE_AMEND.matcher(detail);
                Matcher legacy = LEGACY_EXPENSE_BEFORE.matcher(detail);
                if (v3.find()) {
                    it.before = decimal(v3.group(1));
                } else if (legacy.find()) {
                    it.before = decimal(legacy.group(1));
                    it.label = blankToNull(legacy.group(3)) != null ? legacy.group(3).strip() : blankToNull(legacy.group(2));
                }
            }
            case "EXPENSE:DELETE" -> {
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "EXPENSE", "EXPENSE_DELETE");
                it.removal = true;
                it.amount = a.getAmount();
                it.before = a.getAmount();
                Matcher m = EXPENSE_DELETE.matcher(detail);
                if (m.find()) {
                    String description = blankToNull(m.group(2));
                    it.label = description != null ? description : blankToNull(m.group(1));
                }
            }
            case "EXPENSE:MOVE" -> {
                // 経費は小口現金の財布 —— あるべき残高の式に入らない（expectedDelta は null）
                Matcher m = MOVE.matcher(detail);
                boolean out = m.find() && "to".equals(m.group(1));
                it = new Item(a.getCreatedAt(), a.getOperatorName(), "EXPENSE", out ? "EXPENSE_MOVE_OUT" : "EXPENSE_MOVE_IN");
                it.amount = a.getAmount();
                if (out) it.before = a.getAmount(); else it.after = a.getAmount();
                it.otherDate = safeGroup(m, 2);
                it.label = blankToNull(group(MOVE_CATEGORY, detail));
            }
            default -> {
                return null;
            }
        }
        it.reason = reason;
        return it;
    }

    /**
     * 精算の行。最初の精算は日結の行に監査が無い（記録であって訂正ではない）ので、入れ直しの監査の before から
     * 最初の時刻と差額を読む。入れ直しが無ければ今の日結の行がそのまま最初の精算
     */
    static List<Item> settleItems(DailyCashCount count, List<CashAuditLog> updates) {
        List<Item> out = new ArrayList<>();
        if (count == null || count.getClosedAt() == null) return out;
        if (updates.isEmpty()) {
            Item s = new Item(count.getClosedAt(), count.getClosedBy(), "SETTLE", "SETTLE");
            s.difference = count.getDifference();
            out.add(s);
            return out;
        }
        Matcher first = COUNT_BEFORE.matcher(updates.get(0).getDetail() == null ? "" : updates.get(0).getDetail());
        if (first.find()) {
            LocalDateTime at = dateTime(first.group(3));
            if (at != null) {
                Item s = new Item(at, blankToNull(first.group(2)), "SETTLE", "SETTLE");
                s.difference = decimal(first.group(1));
                out.add(s);
            }
        }
        for (int k = 0; k < updates.size(); k++) {
            CashAuditLog u = updates.get(k);
            // 入れ直しの記録の時刻 = 入れ直した時刻。差額はその入れ直しの結果（次の入れ直しの before、最後は今の行）
            Item r = new Item(u.getCreatedAt(), u.getOperatorName(), "SETTLE", "RESETTLE");
            if (k + 1 < updates.size()) {
                Matcher next = COUNT_BEFORE.matcher(updates.get(k + 1).getDetail() == null ? "" : updates.get(k + 1).getDetail());
                r.difference = next.find() ? decimal(next.group(1)) : null;
            } else {
                r.difference = count.getDifference();
            }
            out.add(r);
        }
        return out;
    }

    /** 同じ人が続けて直した初期資金（理由なし・決算の前後をまたがない）を 1 件に。最初の前の値と最後の値を残す */
    static List<Item> mergeOpeningEdits(List<Item> items) {
        List<Item> out = new ArrayList<>();
        for (Item i : items) {
            Item prev = out.isEmpty() ? null : out.get(out.size() - 1);
            boolean mergeable = prev != null && "OPENING".equals(prev.area) && "OPENING".equals(i.area)
                    && !prev.removal && !i.removal && prev.reason == null && i.reason == null
                    && prev.afterClose == i.afterClose
                    && java.util.Objects.equals(prev.by, i.by)
                    && prev.at != null && i.at != null
                    && !Duration.between(prev.at, i.at).minus(OPENING_MERGE_WINDOW).isPositive();
            if (mergeable) {
                prev.at = i.at;
                prev.after = i.after;
                prev.amount = i.amount;
                prev.expectedDelta = prev.expectedDelta == null || i.expectedDelta == null
                        ? null : prev.expectedDelta.add(i.expectedDelta);
                continue;
            }
            out.add(i);
        }
        return out;
    }

    // ------------------------------------------------------------------ 内部

    static final class Item {
        LocalDateTime at;
        String by;
        final String area;
        final String kind;
        boolean removal;
        BigDecimal before;
        BigDecimal after;
        BigDecimal amount;
        BigDecimal difference;
        BigDecimal expectedDelta;
        String slipNo;
        String label;
        String reason;
        boolean afterClose;
        /** 別の日へ移した行の相手の日（移した先／移してきた元） */
        String otherDate;

        Item(LocalDateTime at, String by, String area, String kind) {
            this.at = at; this.by = by; this.area = area; this.kind = kind;
        }

        Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("at", at != null ? at.toString() : null);
            m.put("by", by);
            m.put("area", area);
            m.put("kind", kind);
            m.put("removal", removal);
            m.put("before", before);
            m.put("after", after);
            m.put("amount", amount);
            m.put("difference", difference);
            m.put("expectedDelta", expectedDelta);
            m.put("slipNo", slipNo);
            m.put("label", label);
            m.put("reason", reason);
            m.put("afterClose", afterClose);
            m.put("otherDate", otherDate);
            return m;
        }
    }

    private static final Pattern SLIP_NO = Pattern.compile("(?:^|\\s)slipNo=(\\S+)");
    private static final Pattern EXPECTED_DELTA = Pattern.compile("(?:^|\\s)expectedDelta=(\\S+)");
    private static final Pattern JSON_BEFORE = Pattern.compile("\"before\"\\s*:\\s*\"?(-?[0-9.]+)");
    private static final Pattern JSON_AFTER = Pattern.compile("\"after\"\\s*:\\s*\"?(-?[0-9.]+)");
    private static final Pattern REPLENISH_EDIT = Pattern.compile("^replenish-edit .*?beforeAmount=(\\S+)");
    private static final Pattern LEGACY_DEPOSIT_BEFORE = Pattern.compile("^before: date=(\\S+) amount=(\\S+)");
    private static final Pattern DEPOSIT_TYPE = Pattern.compile("^type=(\\S*)");
    /** 旧ページの入金訂正の before に 10-18 から足した type（それより前の記録には無い） */
    private static final Pattern LEGACY_DEPOSIT_TYPE = Pattern.compile("^before: date=\\S+ amount=\\S+ type=(\\S+)");
    private static final Pattern OPENING_CARRIED = Pattern.compile("(?:^|\\s)carried=(\\S+)");
    private static final Pattern OPENING_BEFORE = Pattern.compile("(?:^|\\s)before=(-?[0-9.]+)");
    private static final Pattern EXPENSE_AMEND = Pattern.compile("^expense-amend beforeAmount=(\\S+)");
    private static final Pattern LEGACY_EXPENSE_BEFORE = Pattern.compile(
            "^before: date=\\S* receiptDate=\\S* amount=(\\S+) category=(.*?) description=(.*?)$", Pattern.DOTALL);
    private static final Pattern EXPENSE_DELETE = Pattern.compile(
            "^category=(.*?) description=(.*?) operator=", Pattern.DOTALL);
    private static final Pattern MOVE = Pattern.compile("^move (to|from)=(\\d{4}-\\d{2}-\\d{2})");
    private static final Pattern MOVE_SLIP_NOS = Pattern.compile("(?:^|\\s)slipNos=(\\S+)");
    private static final Pattern MOVE_CATEGORY = Pattern.compile("(?:^|\\s)category=(.*?) reason=", Pattern.DOTALL);
    private static final Pattern COUNT_BEFORE = Pattern.compile(
            "difference=(\\S+) closedBy=(.*?) closedAt=(\\S+)");

    /** find() が当たっていなければ null */
    private static String safeGroup(Matcher m, int g) {
        try {
            return m.group(g);
        } catch (IllegalStateException e) {
            return null;
        }
    }

    private static String group(Pattern p, String s) {
        Matcher m = p.matcher(s);
        return m.find() ? m.group(1) : null;
    }

    private static BigDecimal decimal(String s) {
        if (s == null || s.isBlank() || "null".equals(s)) return null;
        try {
            return new BigDecimal(s.strip());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static LocalDateTime dateTime(String s) {
        if (s == null || "null".equals(s)) return null;
        try {
            return LocalDateTime.parse(s);
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() || "null".equals(s.strip()) ? null : s.strip();
    }

    private static boolean isExpenseFund(String type) {
        return "EXPENSE_FUND".equals(type);
    }
}
