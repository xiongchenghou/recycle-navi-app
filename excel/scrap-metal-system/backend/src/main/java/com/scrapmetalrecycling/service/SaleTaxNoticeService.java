package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * 売鉄記録 第 3 便 B: 「この月はもう税理士資料を作ってある」の注意（裁定 261: 税理士へ渡した月は注意して記録に残す）。
 *
 * <p><b>止めない。</b>この注意は直すのを禁じない —— 画面が 1 度だけ聞き、押した事実（{@value #ACK_ACTION}）を伝票の監査へ残すだけ。
 * 後端は「分かった」が無いことを理由に訂正を断らない（宁可记错，也不能挡营业）。</p>
 *
 * <p><b>何を「作ってある」とするか</b>: その月の税理士資料の<b>最新の版が作られた時刻</b>より前の日時の伝票。
 * 「送付済」を待たない —— 本番では 8〜10 月とも「作成」止まりで、送付の印は一度も押されていない（11-11 実測）。
 * 作った後の日時の伝票は、その版に入りようが無いので対象にしない（月の途中で試しに作っても、その後の伝票は静かなまま）。</p>
 *
 * <p><b>新しい表は作らない。</b>「分かった」も「作った後に直した」も、既に在る {@code slip_audit_log} から読む。
 * 税理士資料を作り直せば最新の版の時刻が進み、どちらも自然に白紙へ戻る（次に直すとき、もう一度聞く）。</p>
 */
@Service
@RequiredArgsConstructor
public class SaleTaxNoticeService {

    /** 「税理士資料を作った後だと分かった上で直す」を押した印（伝票の監査の動作名） */
    public static final String ACK_ACTION = "SALE_TAX_ACK";

    /**
     * 売上記録 CSV の中身を変え得る動作（明細・金額・区分・計入・作廃・後から足した伝票）。印刷・写真・確定の印・入金は入れない。
     * 🔴 {@link #TAX_ACTIONS_SQL} と同じ並び（片方だけ足さない・{@code SaleTaxNoticeServiceTest} が突き合わせる）。
     */
    public static final List<String> TAX_ACTIONS = List.of("SALE_CORRECT", "UPDATE", "VBA_UPDATE", "VBA_UPDATE_AFTER_LEDGER",
            "VOID", "RESTORE", "SALE_CONFIRM", "CANCEL_SALE_CONFIRM", "CORRECT_SLIP_TYPE", "CREATE");

    /** {@link #TAX_ACTIONS} を SQL の IN (...) の中身にしたもの（MyBatis の注解は定数しか取れない） */
    public static final String TAX_ACTIONS_SQL = "'SALE_CORRECT','UPDATE','VBA_UPDATE','VBA_UPDATE_AFTER_LEDGER',"
            + "'VOID','RESTORE','SALE_CONFIRM','CANCEL_SALE_CONFIRM','CORRECT_SLIP_TYPE','CREATE'";

    static final int MAX_SLIPS = 200;
    private static final DateTimeFormatter YM = DateTimeFormatter.ofPattern("yyyy-MM");

    private final JdbcTemplate jdbc;
    private final SlipMapper slipMapper;
    private final SlipAuditService slipAuditService;

    /** その月の最新の税理士資料 */
    public record Report(String yearMonth, int version, LocalDateTime generatedAt) {}

    /** 伝票 1 枚の印。acked＝その版の後に「分かった」を押してある／touched＝その版の後に売上記録の中身を変えた */
    public record SlipNotice(boolean acked, boolean touched) {}

    public static String monthOf(LocalDateTime at) {
        return at.format(YM);
    }

    /** 月（yyyy-MM）→ 最新の版。作っていない月は載らない */
    @Transactional(readOnly = true)
    public Map<String, Report> latestReports(Collection<String> months) {
        Map<String, Report> out = new LinkedHashMap<>();
        if (months == null || months.isEmpty()) return out;
        new NamedParameterJdbcTemplate(jdbc).query(
                "SELECT DISTINCT ON (year_month) year_month, version, generated_at FROM monthly_tax_reports "
                        + " WHERE year_month IN (:months) AND generated_at IS NOT NULL ORDER BY year_month, version DESC",
                new MapSqlParameterSource("months", new LinkedHashSet<>(months)),
                rs -> {
                    out.put(rs.getString(1), new Report(rs.getString(1), rs.getInt(2), rs.getTimestamp(3).toLocalDateTime()));
                });
        return out;
    }

    /** この伝票の日時に効く版（無ければ null）。版を作った後の日時の伝票には効かない */
    public static Report applicable(LocalDateTime transactionDate, Map<String, Report> reports) {
        if (transactionDate == null) return null;
        Report r = reports.get(monthOf(transactionDate));
        return r != null && transactionDate.isBefore(r.generatedAt()) ? r : null;
    }

    /**
     * 伝票 id → 印。版が効く伝票だけ載る（載っていない伝票＝注意なし）。
     *
     * @param dates 伝票 id → 取引日時
     */
    @Transactional(readOnly = true)
    public Map<Long, SlipNotice> notices(Map<Long, LocalDateTime> dates, Map<String, Report> reports) {
        Map<Long, Report> hit = new LinkedHashMap<>();
        LocalDateTime since = null;
        for (Map.Entry<Long, LocalDateTime> e : dates.entrySet()) {
            Report r = applicable(e.getValue(), reports);
            if (r == null) continue;
            hit.put(e.getKey(), r);
            if (since == null || r.generatedAt().isBefore(since)) since = r.generatedAt();
        }
        Map<Long, SlipNotice> out = new LinkedHashMap<>();
        if (hit.isEmpty()) return out;
        List<String> actions = new ArrayList<>(TAX_ACTIONS);
        actions.add(ACK_ACTION);
        Map<Long, LocalDateTime[]> latest = new LinkedHashMap<>();
        new NamedParameterJdbcTemplate(jdbc).query(
                "SELECT a.slip_id, MAX(a.created_at) FILTER (WHERE a.action = :ack) AS ack_at, "
                        + "       MAX(a.created_at) FILTER (WHERE a.action <> :ack) AS touched_at "
                        + "  FROM slip_audit_log a WHERE a.slip_id IN (:ids) AND a.action IN (:actions) AND a.created_at > :since "
                        + " GROUP BY a.slip_id",
                new MapSqlParameterSource("ids", hit.keySet()).addValue("actions", actions)
                        .addValue("ack", ACK_ACTION).addValue("since", since),
                rs -> {
                    latest.put(rs.getLong(1), new LocalDateTime[] {
                            rs.getTimestamp(2) == null ? null : rs.getTimestamp(2).toLocalDateTime(),
                            rs.getTimestamp(3) == null ? null : rs.getTimestamp(3).toLocalDateTime() });
                });
        for (Map.Entry<Long, Report> e : hit.entrySet()) {
            LocalDateTime[] at = latest.get(e.getKey());
            LocalDateTime made = e.getValue().generatedAt();
            out.put(e.getKey(), new SlipNotice(at != null && at[0] != null && at[0].isAfter(made),
                    at != null && at[1] != null && at[1].isAfter(made)));
        }
        return out;
    }

    /**
     * 「分かった、直す」を押した事実を、その仕切の伝票へ残す。版が効いていて、まだ押していない売り伝票だけに書く。
     * 監査へ書けなければ失敗で返す（画面は「記録できなかった」と言える。握りつぶして「記録した」ことにしない）。
     *
     * @return 書いた枚数（0＝もう押してある・この月は資料を作っていない・売り伝票が無い）
     */
    @Transactional
    public int ack(List<Long> slipIds, String by) {
        if (slipIds == null || slipIds.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        List<Long> ids = new ArrayList<>(new LinkedHashSet<>(slipIds));
        if (ids.size() > MAX_SLIPS) throw new IllegalArgumentException("一度に扱えるのは " + MAX_SLIPS + " 枚までです");
        List<Slip> slips = new ArrayList<>();
        Map<Long, LocalDateTime> dates = new LinkedHashMap<>();
        for (Slip s : slipMapper.selectBatchIds(ids)) {
            if (!"SALE".equals(s.getSlipType()) || "VOID".equals(s.getStatus()) || s.getTransactionDate() == null) continue;
            slips.add(s);
            dates.put(s.getId(), s.getTransactionDate());
        }
        if (slips.isEmpty()) return 0;
        java.util.Set<String> months = new LinkedHashSet<>();
        for (LocalDateTime d : dates.values()) months.add(monthOf(d));
        Map<Long, SlipNotice> notices = notices(dates, latestReports(months));
        int n = 0;
        for (Slip s : slips) {
            SlipNotice notice = notices.get(s.getId());
            if (notice == null || notice.acked()) continue;
            slipAuditService.logActionRequired(s, ACK_ACTION, null, by);
            n++;
        }
        return n;
    }
}
