package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PaymentMethodReminderDTO;
import com.scrapmetalrecycling.dto.PaymentMethodReminderDTO.History;
import com.scrapmetalrecycling.dto.PaymentMethodReminderDTO.MethodCount;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * 支払選択を変更せず、PC が明示選択した取引相手だけを見る。
 * 主档 NULL は「未設定」。旧伝票の CASH 回填・Web の既定値と明示選択は
 * 区別できないので、履歴からの推薦は行わない。
 */
@Service
public class PaymentMethodReminderService {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Tokyo");
    private static final int HISTORY_DAYS = 90;
    private static final int HISTORY_LIMIT = 100;
    private static final List<String> METHODS = List.of("CASH", "MONTHLY", "TRANSFER", "PAY_LATER");
    private static final Set<String> MASTER_METHODS = Set.of("CASH", "MONTHLY", "TRANSFER");

    private final JdbcTemplate jdbc;
    private final Clock clock;

    @Autowired
    public PaymentMethodReminderService(JdbcTemplate jdbc) {
        this(jdbc, Clock.system(BUSINESS_ZONE));
    }

    public PaymentMethodReminderService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock.withZone(BUSINESS_ZONE);
    }

    private record Master(String method, LocalDateTime updatedAt, Long mergedInto, boolean mergedHistory, boolean test) {}
    private record Bundle(LocalDateTime date, String method, boolean coherent, boolean mirrorConflict) {}

    // 主档と履歴が顧客統合をまたいで別々の相手にならないよう、同一 PG snapshot を読む。
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PaymentMethodReminderDTO read(long customerId, String slipType) {
        if (customerId <= 0 || !("PURCHASE".equals(slipType) || "SALE".equals(slipType))) {
            throw new IllegalArgumentException("顧客IDと取引種別 PURCHASE / SALE を指定してください");
        }
        List<Master> rows = jdbc.query("""
                SELECT c.default_payment_method, c.updated_at, c.merged_into_customer_id,
                       COALESCE(c.is_test, FALSE) AS is_test,
                       (EXISTS (SELECT 1 FROM public.customers former WHERE former.merged_into_customer_id = c.id)
                        OR EXISTS (SELECT 1 FROM public.customer_merges m WHERE m.target_customer_id = c.id)) AS merged_history
                FROM public.customers c WHERE c.id = ?
                """, (rs, row) -> new Master(rs.getString("default_payment_method"),
                time(rs, "updated_at"), rs.getObject("merged_into_customer_id", Long.class),
                rs.getBoolean("merged_history"), rs.getBoolean("is_test")), customerId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("取引相手が見つかりません");
        Master master = rows.getFirst();
        if (master.mergedInto() != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "取引相手は統合されています。現在の顧客を選び直してください");
        }

        LocalDateTime observed = LocalDateTime.now(clock);
        LocalDate to = observed.toLocalDate();
        LocalDate from = to.minusDays(HISTORY_DAYS - 1L);
        List<String> limitations = new ArrayList<>();
        limitations.add("PAYMENT_CHOICE_PROVENANCE_UNAVAILABLE");
        boolean applicable = master.method() != null && MASTER_METHODS.contains(master.method()) && !master.test();
        if (master.method() != null && !MASTER_METHODS.contains(master.method())) limitations.add("INVALID_MASTER_METHOD");
        if ("SALE".equals(slipType) && master.method() != null && !"CASH".equals(master.method())) {
            applicable = false;
            limitations.add("MASTER_NOT_APPLICABLE_TO_SALE");
        }
        History history;
        if (master.test() || master.mergedHistory()) {
            limitations.add(master.test() ? "TEST_CUSTOMER_EXCLUDED" : "MERGED_HISTORY_UNATTRIBUTABLE");
            history = history(from, to, false, false, 0, 0, null, List.of());
        } else {
            List<Bundle> bundles = bundles(customerId, slipType, from, to);
            boolean truncated = bundles.size() > HISTORY_LIMIT;
            if (truncated) limitations.add("HISTORY_LIMIT_REACHED");
            List<Bundle> included = bundles.subList(0, Math.min(bundles.size(), HISTORY_LIMIT));
            int unknown = (int) included.stream().filter(b -> !b.coherent()).count();
            if (unknown > 0) limitations.add("UNKNOWN_TRANSACTION_BUNDLES");
            if (included.stream().anyMatch(Bundle::mirrorConflict)) limitations.add("PAYMENT_TYPE_MISMATCH");
            List<MethodCount> counts = new ArrayList<>();
            for (String method : METHODS) {
                List<Bundle> matching = included.stream().filter(b -> b.coherent() && method.equals(b.method())).toList();
                if (!matching.isEmpty()) counts.add(new MethodCount(method, matching.size(), matching.getFirst().date()));
            }
            history = history(from, to, true, truncated, included.size(), unknown,
                    included.isEmpty() ? null : included.getFirst().date(), List.copyOf(counts));
        }
        return new PaymentMethodReminderDTO(customerId, slipType, observed, master.method(), applicable, master.updatedAt(),
                applicable ? master.method() : null, applicable ? "MASTER" : null, history, List.copyOf(limitations));
    }

    private History history(LocalDate from, LocalDate to, boolean available, boolean truncated,
                            int count, int unknown, LocalDateTime latest, List<MethodCount> counts) {
        return new History("PUBLIC_SLIPS_POSTED_TRANSACTION_BUNDLES", from, to, BUSINESS_ZONE.getId(),
                HISTORY_LIMIT, truncated, available, count, unknown, latest, counts);
    }

    private List<Bundle> bundles(long customerId, String type, LocalDate from, LocalDate to) {
        // SALE の計上は sale_confirmed_at が正本。SAVED でも計上済・未印刷なら履歴に入る。
        // SlipMapper と同じ旧伝票の口径: NULL type は PURCHASE。支払方法は推定しない。
        String posted = "((COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND s.status = 'LEDGER_CONFIRMED') "
                + "OR (COALESCE(s.slip_type,'PURCHASE') = 'SALE' AND s.sale_confirmed_at IS NOT NULL AND s.status IS DISTINCT FROM 'VOID'))";
        String sql = """
                WITH recent_roots AS (
                    SELECT s.id, s.customer_id, COALESCE(s.slip_type,'PURCHASE') AS slip_type, s.transaction_date
                    FROM public.slips s
                    WHERE s.customer_id = ? AND COALESCE(s.slip_type,'PURCHASE') = ? AND s.continuation_of_slip_id IS NULL
                      AND s.transaction_date >= ? AND s.transaction_date < ? AND
                """ + SlipTestScope.NOT_TEST_S + " AND " + posted + """
                    ORDER BY s.transaction_date DESC, s.id DESC LIMIT ?
                )
                SELECT r.id, r.transaction_date, MIN(s.payment_method) AS method,
                    (BOOL_AND(COALESCE(
                        s.customer_id = r.customer_id AND COALESCE(s.slip_type,'PURCHASE') = r.slip_type AND
                """ + SlipTestScope.NOT_TEST_S + " AND " + posted + """
                        AND s.payment_method IN ('CASH','MONTHLY','TRANSFER','PAY_LATER')
                        AND (r.slip_type <> 'SALE' OR s.payment_method = 'CASH'), FALSE))
                     AND COUNT(DISTINCT s.payment_method) = 1) AS coherent,
                    BOOL_OR(s.payment_method IN ('CASH','MONTHLY','TRANSFER')
                        AND s.payment_type IS NOT NULL AND s.payment_type <> s.payment_method) AS mirror_conflict
                FROM recent_roots r JOIN public.slips s ON s.id = r.id OR s.continuation_of_slip_id = r.id
                WHERE s.status IS DISTINCT FROM 'VOID'
                GROUP BY r.id, r.transaction_date
                ORDER BY r.transaction_date DESC, r.id DESC
                """;
        return jdbc.query(sql, (rs, row) -> new Bundle(time(rs, "transaction_date"), rs.getString("method"),
                        rs.getBoolean("coherent"), rs.getBoolean("mirror_conflict")),
                customerId, type, from.atStartOfDay(), to.plusDays(1).atStartOfDay(), HISTORY_LIMIT + 1);
    }

    private static LocalDateTime time(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toLocalDateTime();
    }
}
