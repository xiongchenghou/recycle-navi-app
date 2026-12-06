package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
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
import java.util.List;

/**
 * 本人確認書を「探して選ぶ」で探したことの監査（大王 2026-11-21 問答卡「要记」・V224〔仮番〕）。
 *
 * <p>🔴 <b>探した値はこのクラスへ渡さない。</b> 受け取るのは条件の<b>種類</b>（{@link HonninKakuninSearchService#fields}）と
 * 当たった件数だけ。電話・生年月日・番号・氏名は原文もハッシュも下数桁も持たない（裁定 210 と同じ向き）。</p>
 *
 * <p>🔴 <b>書けなくても検索は止めない</b>（「宁可记错，也不能挡营业」）。例外は全部ここで受けて WARN にする。
 * {@code NOT_SUPPORTED} で、検索の読み取り専用の取引へ相乗りしない。</p>
 */
@Slf4j
@Service
public class HonninSearchAuditService {

    /** 固定（{@link PhoneSearchAuditService} と同じ 90 日） */
    static final int RETENTION_DAYS = 90;

    private static final String INSERT = "INSERT INTO honnin_search_audit "
            + "(operator_id, operator_login_code, fields, hits, searched_at) "
            + "VALUES (?, (SELECT login_code FROM operators WHERE id = ?), ?, ?, ?)";

    private final JdbcTemplate jdbc;
    private final Clock clock;

    @Autowired
    public HonninSearchAuditService(JdbcTemplate jdbc) {
        this(jdbc, Clock.system(JstBusinessDate.ZONE));
    }

    HonninSearchAuditService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** 検索を返した後に呼ぶ。{@code fields} は条件の種類の名前だけ（値を入れない） */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void record(Long operatorId, List<String> fields, int hits) {
        try {
            String joined = String.join(",", fields);
            if (!joined.matches("[A-Z_,]{0,200}")) throw new IllegalArgumentException("条件の種類の形が違う");
            jdbc.update(INSERT, operatorId, operatorId, joined, hits, Timestamp.valueOf(LocalDateTime.now(clock)));
        } catch (RuntimeException ex) {
            log.warn("honnin search audit not recorded: cause={}", ex.toString());
        }
    }

    /** 毎時 45 分（JST）に、90 日を過ぎた行を消す */
    @Scheduled(cron = "0 45 * * * *", zone = "Asia/Tokyo")
    public void purgeExpired() {
        try {
            LocalDateTime cutoff = LocalDateTime.now(clock).minusDays(RETENTION_DAYS);
            int n = jdbc.update("DELETE FROM honnin_search_audit WHERE searched_at < ?", Timestamp.valueOf(cutoff));
            if (n > 0) log.info("honnin search audit purge: deleted {} rows older than {} days", n, RETENTION_DAYS);
        } catch (RuntimeException ex) {
            log.warn("honnin search audit purge failed: {}", ex.toString());
        }
    }
}
