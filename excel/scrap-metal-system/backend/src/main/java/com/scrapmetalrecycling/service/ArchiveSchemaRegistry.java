package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 履歴退避スキーマ（{@code archive_YYYYMMDD}）の有無と退避日を答える。
 *
 * <p>退避日 = 名前の最大日付。「翌月初 ≤ 退避日」の月は丸ごと退避済み（= 凍結月）。
 * 本番では {@code archive_20260901} だけが在り、2026-08 以前が凍結月になる。
 * 開発・CI には退避スキーマが無いので凍結月は 1 つも無い。</p>
 *
 * <p>読むだけ・fail-soft: 問い合わせに失敗したら「退避なし」として扱い WARN を 1 行出す
 * （守りの分岐が黙ると防御が隠蔽装置になる — PinPolicy の教訓）。成功した結果は
 * 起動中ずっと使い回す（退避は年に 1 回で、その運用は後端の再起動を伴う）。</p>
 *
 * <p>🔴 <b>「退避が無い」と「確かめられなかった」は別物</b>。読みは fail-soft のままでよいが、
 * <b>永続化する書き込みの判断にそのまま使ってはいけない</b> — 一過性の照会失敗が
 * 「退避なし」に化けると、旧来のふるまい（{@code TaxReportService.getStatus} の
 * CHANGED_AFTER_SENT 書き込み）が一瞬だけ蘇り、書かれた 1 行は凍結分岐のせいで
 * 画面から戻せなくなる。{@link #probeFailed()} で分けること。</p>
 */
@Component
@Slf4j
public class ArchiveSchemaRegistry {

    private static final Pattern SCHEMA = Pattern.compile("^archive_(\\d{8})$");
    private static final DateTimeFormatter YMD = DateTimeFormatter.BASIC_ISO_DATE;

    private final JdbcTemplate jdbc;
    private volatile List<String> cached;
    /** 直近の照会が例外で終わったか。<b>成功して 0 件は失敗ではない</b>（開発・CI の正常系） */
    private volatile boolean probeFailed;

    public ArchiveSchemaRegistry(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 実在する退避スキーマを日付昇順で。無ければ空 */
    public List<String> schemas() {
        List<String> local = cached;
        if (local != null) return local;
        try {
            List<String> names = jdbc.queryForList(
                    "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'archive%' ORDER BY nspname",
                    String.class);
            local = names.stream().filter(n -> SCHEMA.matcher(n).matches()).sorted().toList();
            cached = local;
            probeFailed = false;
            return local;
        } catch (RuntimeException e) {
            probeFailed = true;
            log.warn("退避スキーマを確かめられなかった（{}）— 退避なしとして続行する", e.getMessage());
            return List.of();
        }
    }

    /**
     * 直近の照会が失敗して「退避が在るのか分からない」ままか。
     *
     * <p><b>読みには使わない</b>（読みは従来どおり fail-soft）。<b>永続化する書き込みの手前でだけ</b>
     * 問い、true なら書かない。成功した照会が 0 件だったとき（退避スキーマが本当に無い環境）は
     * <b>false</b> を返す — そこは今までどおり書いてよい。</p>
     *
     * <p>⚠️ 自分では照会しない（記録された結果を答えるだけ）。呼ぶ前に
     * {@link #isArchivedMonth(int, int)} か {@link #schemas()} を通しておくこと。
     * 自分で照会すると、退避の有無を被せた（stub した）試験まで巻き込んで挙動が変わる。</p>
     */
    public boolean probeFailed() {
        return probeFailed;
    }

    /** 最新の退避日。無ければ empty */
    public Optional<LocalDate> cutoffDate() {
        List<String> names = schemas();
        if (names.isEmpty()) return Optional.empty();
        Matcher m = SCHEMA.matcher(names.get(names.size() - 1));
        return m.matches() ? Optional.of(LocalDate.parse(m.group(1), YMD)) : Optional.empty();
    }

    /** その月が丸ごと退避済みか（翌月初 ≤ 退避日） */
    public boolean isArchivedMonth(int year, int month) {
        LocalDate nextMonthStart = YearMonth.of(year, month).plusMonths(1).atDay(1);
        return cutoffDate().map(c -> !nextMonthStart.isAfter(c)).orElse(false);
    }

    public void refresh() {
        cached = null;
    }
}
