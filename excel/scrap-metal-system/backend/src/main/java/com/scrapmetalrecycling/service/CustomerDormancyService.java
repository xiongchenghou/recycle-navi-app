package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

/**
 * 老客の「休眠」（V149・大王 2026-10-13 裁定）。個人・証件写しなし・Web で開単したことなし・最近 12 か月無取引・未結清なし。
 *
 * <p>休眠＝既定の候補／検索／車号補全／一覧／待補全に出さないだけ（行も伝票も消さない）。<b>判定は {@link #ELIGIBLE_SQL} の 1 か所</b>で、
 * plan（読むだけ）と execute（書く）が同じものを実行時刻で現算する。execute は先に控え表を作って行数を照合し、
 * restore で一括して戻せる。また来た客（伝票・証件の新規）は DB のトリガーが自動で休眠を解く。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class CustomerDormancyService {

    public static final int INACTIVE_MONTHS = 12;
    /** Web 経路の伝票番号の下限（VBA 経路は 4.9 万番台、Web は 9 万番台〜）。これ以上の非作廃伝票がある客は休眠にしない */
    public static final long WEB_SLIP_NO_FROM = 90_000L;
    private static final String LOCK_NAME = "customer_dormancy";
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMddHHmmssSSS");

    private final JdbcTemplate jdbc;
    private final PlatformTransactionManager transactionManager;

    /** 未結清（買掛未払・発票未収・前受金・月結・出荷の入金待ち）を持つか。顧客の削除の提醒（{@link CustomerService#deleteCheck}）も同じ式を読む */
    static final String OUTSTANDING =
            "(EXISTS (SELECT 1 FROM purchase_payables p WHERE p.customer_id = c.id AND p.status IN ('UNPAID','PARTIAL') "
                    + "AND p.amount - COALESCE(p.paid_amount, 0) > 0) "
                    + "OR EXISTS (SELECT 1 FROM invoices i WHERE i.customer_id = c.id AND i.status NOT IN ('PAID','CANCELLED') "
                    + "AND COALESCE(i.total_amount, 0) - COALESCE(i.paid_amount, 0) > 0) "
                    + "OR EXISTS (SELECT 1 FROM customer_prepaid_balances b WHERE b.customer_id = c.id AND COALESCE(b.balance, 0) <> 0) "
                    + "OR EXISTS (SELECT 1 FROM shipments sh WHERE sh.customer_id = c.id AND sh.status = 'awaiting_payment') "
                    + "OR COALESCE(c.default_payment_method, '') = 'MONTHLY')";

    /** 最後の取引日（累計列の最終取引日・最後の非作廃伝票日・アーカイブ最終日の最大。全部空なら 1900-01-01） */
    static final String LAST_ACTIVITY =
            "COALESCE(GREATEST(c.last_transaction_at::date, "
                    + "(SELECT max(s.transaction_date)::date FROM slips s WHERE s.customer_id = c.id AND COALESCE(s.status,'SAVED') <> 'VOID'), "
                    + "c.archived_last_transaction_at::date), DATE '1900-01-01')";

    /** 休眠の条件（法人の除外だけ Java 側）。{@code %s} に未結清の条件（NOT / 無し）を入れる。パラメータ: ①12 か月前の日付 */
    static final String ELIGIBLE_BASE =
            "SELECT c.id, c.name, c.plate_no, c.customer_kind, c.invoice_registration, " + LAST_ACTIVITY + " AS last_activity, "
                    + "COALESCE(c.total_transactions, 0) AS tx, c.default_payment_method, "
                    + "COALESCE((SELECT sum(p.amount - COALESCE(p.paid_amount, 0)) FROM purchase_payables p WHERE p.customer_id = c.id "
                    + "AND p.status IN ('UNPAID','PARTIAL')), 0) AS payable_remaining "
                    + "FROM customers c WHERE c.merged_into_customer_id IS NULL AND COALESCE(c.is_test, false) = false "
                    + "AND c.dormant_at IS NULL AND c.id_document_copied_at IS NULL "
                    + "AND NOT EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND COALESCE(d.is_test, false) = false) "
                    + "AND NOT EXISTS (SELECT 1 FROM slips s WHERE s.customer_id = c.id AND s.slip_no >= " + WEB_SLIP_NO_FROM
                    + " AND COALESCE(s.status,'SAVED') <> 'VOID') "
                    + "AND " + LAST_ACTIVITY + " < ? ";

    public record Candidate(long id, String name, String plateNo, LocalDate lastActivity, int transactions,
                            String defaultPaymentMethod, java.math.BigDecimal payableRemaining) {}

    /** eligible＝休眠にする候補の数。outstandingReview＝条件は満たすが未結清があるので休眠にしない客（大王が最後に見る） */
    public record Plan(LocalDate asOf, LocalDate cutoff, int eligible, List<Candidate> outstandingReview, List<Long> eligibleIds) {}

    public record ExecuteResult(long batchId, String backupTable, int dormantCount, LocalDateTime at) {}

    public record RestoreResult(long batchId, int restored, int alreadyAwake) {}

    // ───────────────────────── 読むだけ ─────────────────────────

    public Plan plan() {
        LocalDate asOf = LocalDate.now(JstBusinessDate.ZONE);
        LocalDate cutoff = asOf.minusMonths(INACTIVE_MONTHS);
        List<Candidate> eligible = candidates(cutoff, false);
        List<Candidate> review = candidates(cutoff, true);
        return new Plan(asOf, cutoff, eligible.size(), review,
                eligible.stream().map(Candidate::id).toList());
    }

    private List<Candidate> candidates(LocalDate cutoff, boolean outstandingOnly) {
        String sql = ELIGIBLE_BASE + "AND " + (outstandingOnly ? "" : "NOT ") + OUTSTANDING + " ORDER BY c.id";
        List<Candidate> out = new ArrayList<>();
        jdbc.query(sql, rs -> {
            if (CustomerCategoryResolver.isCorporate(rs.getString("customer_kind"), rs.getString("name"), rs.getString("invoice_registration"))) return;
            java.sql.Date la = rs.getDate("last_activity");
            out.add(new Candidate(rs.getLong("id"), rs.getString("name"), rs.getString("plate_no"),
                    la == null ? null : la.toLocalDate(), rs.getInt("tx"), rs.getString("default_payment_method"),
                    rs.getBigDecimal("payable_remaining")));
        }, java.sql.Date.valueOf(cutoff));
        return out;
    }

    // ───────────────────────── 書く ─────────────────────────

    /** 実行時刻で現算 → 控え表 → 一括で休眠 → 行数を照合。いずれかが合わなければ全体を戻す。同時に 1 回だけ。 */
    public ExecuteResult execute(String operator) {
        LocalDate cutoff = LocalDate.now(JstBusinessDate.ZONE).minusMonths(INACTIVE_MONTHS);
        return new TransactionTemplate(transactionManager).execute(status -> {
            jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtext(?))", LOCK_NAME);
            List<Long> ids = candidates(cutoff, false).stream().map(Candidate::id).toList();
            if (ids.isEmpty()) throw new IllegalStateException("休眠にする客がいません（条件を満たす客が 0）");
            LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
            String backup = "customers_dormant_backup_" + now.format(STAMP);
            String list = ids.stream().map(String::valueOf).collect(Collectors.joining(","));
            jdbc.execute("CREATE TABLE " + backup + " AS SELECT id, dormant_at, dormant_batch_id, updated_at FROM customers WHERE id IN (" + list + ")");
            Long copied = jdbc.queryForObject("SELECT count(*) FROM " + backup, Long.class);
            if (copied == null || copied != ids.size()) {
                throw new IllegalStateException("控え表の行数が合いません（控え " + copied + " / 対象 " + ids.size() + "）。休眠にしていません");
            }
            Long batchId = jdbc.queryForObject("INSERT INTO customer_dormancy_batches (created_at, created_by, rule, customer_count, backup_table) "
                            + "VALUES (?, ?, ?, ?, ?) RETURNING id", Long.class, java.sql.Timestamp.valueOf(now), operator,
                    "個人・証明書写しなし・Web 開単なし・" + INACTIVE_MONTHS + " か月無取引（基準日 " + cutoff + " より前）・未結清なし", ids.size(), backup);
            int updated = jdbc.update("UPDATE customers SET dormant_at = ?, dormant_batch_id = ? WHERE id IN (" + list + ") AND dormant_at IS NULL",
                    java.sql.Timestamp.valueOf(now), batchId);
            if (updated != ids.size()) {
                throw new IllegalStateException("休眠にした行数が合いません（更新 " + updated + " / 対象 " + ids.size() + "）。全体を戻します");
            }
            jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) "
                    + "SELECT id, 'DORMANT_SET', '{\"batchId\":" + batchId + "}', ?, ? FROM customers WHERE dormant_batch_id = ?",
                    operator, java.sql.Timestamp.valueOf(now), batchId);
            log.info("顧客を休眠に: batch={} count={} by={}", batchId, updated, operator);
            return new ExecuteResult(batchId, backup, updated, now);
        });
    }

    /** その批次で休眠にした客を戻す（既に起きている客はそのまま）。批次は戻した印を付けて残す */
    public RestoreResult restore(long batchId, String operator) {
        return new TransactionTemplate(transactionManager).execute(status -> {
            jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtext(?))", LOCK_NAME);
            Integer exists = jdbc.queryForObject("SELECT count(*) FROM customer_dormancy_batches WHERE id = ? AND restored_at IS NULL", Integer.class, batchId);
            if (exists == null || exists == 0) throw new IllegalArgumentException("その批次は無い、または既に戻してあります: " + batchId);
            Integer total = jdbc.queryForObject("SELECT customer_count FROM customer_dormancy_batches WHERE id = ?", Integer.class, batchId);
            LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
            List<Long> ids = jdbc.queryForList("SELECT id FROM customers WHERE dormant_batch_id = ? AND dormant_at IS NOT NULL", Long.class, batchId);
            int restored = 0;
            if (!ids.isEmpty()) {
                String list = ids.stream().map(String::valueOf).collect(Collectors.joining(","));
                restored = jdbc.update("UPDATE customers SET dormant_at = NULL, dormant_batch_id = NULL WHERE id IN (" + list + ")");
                jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) "
                        + "SELECT id, 'DORMANT_RESTORE', '{\"batchId\":" + batchId + "}', ?, ? FROM customers WHERE id IN (" + list + ")",
                        operator, java.sql.Timestamp.valueOf(now));
            }
            jdbc.update("UPDATE customer_dormancy_batches SET restored_at = ?, restored_by = ? WHERE id = ?", java.sql.Timestamp.valueOf(now), operator, batchId);
            log.info("休眠を戻す: batch={} restored={} by={}", batchId, restored, operator);
            return new RestoreResult(batchId, restored, Math.max(0, (total == null ? 0 : total) - restored));
        });
    }

    /** 手動で 1 件を休眠／解除（管理者）。法人は休眠にできない。事件を残す */
    public void setDormant(long customerId, boolean dormant, String operator) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            var row = jdbc.queryForList("SELECT name, customer_kind, invoice_registration, dormant_at FROM customers WHERE id = ? "
                    + "AND merged_into_customer_id IS NULL FOR UPDATE", customerId);
            if (row.isEmpty()) throw new IllegalArgumentException("顧客が見つかりません: " + customerId);
            var r = row.get(0);
            if (dormant && CustomerCategoryResolver.isCorporate((String) r.get("customer_kind"), (String) r.get("name"), (String) r.get("invoice_registration"))) {
                throw new IllegalArgumentException("法人は休眠にできません");
            }
            boolean now = r.get("dormant_at") != null;
            if (now == dormant) return;
            LocalDateTime t = LocalDateTime.now(JstBusinessDate.ZONE);
            if (dormant) jdbc.update("UPDATE customers SET dormant_at = ?, dormant_batch_id = NULL WHERE id = ?", java.sql.Timestamp.valueOf(t), customerId);
            else jdbc.update("UPDATE customers SET dormant_at = NULL, dormant_batch_id = NULL WHERE id = ?", customerId);
            jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, ?, '{\"manual\":true}', ?, ?)",
                    customerId, dormant ? "DORMANT_SET" : "DORMANT_WAKE", operator, java.sql.Timestamp.valueOf(t));
        });
    }

    public List<java.util.Map<String, Object>> recentBatches() {
        // 画面向けに camelCase で返す（Map のキーはそのまま JSON になる）
        return jdbc.queryForList("SELECT id, created_at AS \"createdAt\", created_by AS \"createdBy\", rule, customer_count AS \"customerCount\", "
                + "backup_table AS \"backupTable\", restored_at AS \"restoredAt\", restored_by AS \"restoredBy\", "
                + "(SELECT count(*) FROM customers c WHERE c.dormant_batch_id = b.id AND c.dormant_at IS NOT NULL) AS \"stillDormant\" "
                + "FROM customer_dormancy_batches b ORDER BY id DESC LIMIT 20");
    }
}
