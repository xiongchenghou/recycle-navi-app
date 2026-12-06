package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDateTime;

/**
 * 電話番号で探したことの監査（裁定 210〔仮番〕「電話で探したら誰がいつを監査へ・番号の原文は残さない・90 日」）。
 *
 * <p>🔴 <b>番号はこのクラスから先へ渡らない。</b> 受け取るのは「電話で探したか」の判定のためだけで、
 * SQL の引数にも WARN にも載せない。原文だけでなくハッシュ・下数桁・桁数も持たない
 * （10〜11 桁の数字のハッシュは総当たりで元に戻せる）。検索結果の件数も記さない。</p>
 *
 * <p>🔴 <b>書けなくても検索は止めない</b>（大王の最高指示「宁可记错，也不能挡营业」）。例外は全部ここで受けて WARN にする。
 * 呼ぶのは Controller（検索の読み取り専用の取引が閉じた後）で、{@code NOT_SUPPORTED} により
 * 誰かの取引の中から呼ばれても相乗りしない。書くのは INSERT 1 本で、操作員の login_code もその中で引く。</p>
 *
 * <p>記すのは「1 頁目で size が 2 以上の一覧」だけ。2 頁目以降・size=1（件数の預検・0 件の出口）・統計の帯は記さない。
 * ⚠️ 判定は 1 回の要求しか見ていないので、1 頁目のままの並び替え・読み直しは見分けられず、その度に 1 行になる。</p>
 */
@Slf4j
@Service
public class PhoneSearchAuditService {

    static final String SCREEN_HISTORY = "HISTORY";
    static final String SCREEN_CUSTOMER_LIST = "CUSTOMER_LIST";
    /** 固定（設定項目にしない・裁定 210） */
    static final int RETENTION_DAYS = 90;

    /** {@code login_code} は書いた時点の控え。操作員が居なければ NULL（無記名でも探された事実は残す） */
    private static final String INSERT = "INSERT INTO phone_search_audit "
            + "(operator_id, operator_login_code, screen, searched_at) "
            + "VALUES (?, (SELECT login_code FROM operators WHERE id = ?), ?, ?)";

    private final JdbcTemplate jdbc;
    private final Clock clock;

    @Autowired
    public PhoneSearchAuditService(JdbcTemplate jdbc) {
        this(jdbc, Clock.system(JstBusinessDate.ZONE));
    }

    PhoneSearchAuditService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** 取引履歴の一覧（{@code GET /slips/search}）を返した後に呼ぶ。{@code phone} は検索条件の値のまま */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void recordHistorySearch(String phone, int page, int size, HttpServletRequest request) {
        try {
            if (!isListSearch(page, size) || SlipSearchConditions.normalizePhone(phone) == null) return;
            write(SCREEN_HISTORY, request);
        } catch (RuntimeException ex) {
            warnNotRecorded(SCREEN_HISTORY, ex);
        }
    }

    /** 顧客管理の一覧（{@code GET /customers/search}）を返した後に呼ぶ。{@code keyword} は検索欄の値のまま */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void recordCustomerListSearch(String keyword, int page, int size, HttpServletRequest request) {
        try {
            if (!isListSearch(page, size) || !isPhoneKeyword(keyword)) return;
            write(SCREEN_CUSTOMER_LIST, request);
        } catch (RuntimeException ex) {
            warnNotRecorded(SCREEN_CUSTOMER_LIST, ex);
        }
    }

    /** 毎時 40 分（JST）に、90 日を過ぎた行を消す */
    @Scheduled(cron = "0 40 * * * *", zone = "Asia/Tokyo")
    public void purgeExpired() {
        try {
            LocalDateTime cutoff = LocalDateTime.now(clock).minusDays(RETENTION_DAYS);
            int n = jdbc.update("DELETE FROM phone_search_audit WHERE searched_at < ?", Timestamp.valueOf(cutoff));
            if (n > 0) log.info("phone search audit purge: deleted {} rows older than {} days", n, RETENTION_DAYS);
        } catch (RuntimeException ex) {
            log.warn("phone search audit purge failed: {}", ex.toString());
        }
    }

    /** 1 頁目（Page は 0 以下を 1 頁目として返す）で、size=1 の件数の預検ではない一覧 */
    private static boolean isListSearch(int page, int size) {
        return page <= 1 && size > 1;
    }

    /**
     * 顧客一覧が電話でも比べる語（{@link CustomerService#searchPhoneDigits}）のうち、
     * 電話の口径（{@link SlipSearchConditions#normalizePhone} と同じ 10〜11 桁）に入るもの。
     * normalizePhone だけで判定しないのは、数字以外を黙って捨てるので「T1234567890」も電話に見えるから。
     */
    private static boolean isPhoneKeyword(String keyword) {
        String digits = CustomerService.searchPhoneDigits(keyword);
        return digits != null && digits.length() >= 10 && digits.length() <= 11;
    }

    private void write(String screen, HttpServletRequest request) {
        Long operatorId = request.getAttribute("operatorId") instanceof Long id ? id : null;
        jdbc.update(INSERT, operatorId, operatorId, screen, Timestamp.valueOf(LocalDateTime.now(clock)));
    }

    /** 番号を出さない: ここへ来る例外は番号を受け取っていない SQL か判定のものだけ */
    private static void warnNotRecorded(String screen, RuntimeException ex) {
        log.warn("phone search audit not recorded: screen={} cause={}", screen, ex.toString());
    }
}
