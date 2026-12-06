package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * 秤の読数を履歴へ残す（裁定 229〔仮番〕）。判断は {@link ScaleHistoryTracker}、ここは順番と書き込みだけ。
 *
 * <p>🔴 宁可记错，也不能挡营业：{@link #observe} は箱へ入れて戻るだけで、DB を待たず例外も投げない。
 * 書き込みは専用の 1 本の糸。DB が止まれば数回やり直して捨て、WARN を残す。箱があふれても捨てるだけ。</p>
 *
 * <p>開関（{@code scale_settings}）とは関係なく残す —— 開関は画面へ入れるかの話で、
 * 秤に何が載ったかの事実は開関が OFF でも変わらない。</p>
 */
@Service
public class ScaleHistoryRecorder {
    private static final Logger log = LoggerFactory.getLogger(ScaleHistoryRecorder.class);
    /** 読数は最多 5 回/秒。約 30 分ぶん */
    private static final int QUEUE_SIZE = 10_000;
    private static final int WRITE_TRIES = 3;
    private static final long WARN_INTERVAL_MS = 60_000;
    /** 大秤は 10kg 刻みで、空でも 10〜20kg を行き来する。小秤は 0 だけ */
    static final Map<String, BigDecimal> ZERO_BAND =
            Map.of("truck", new BigDecimal("20"), "small", BigDecimal.ZERO);

    record Observation(String source, BigDecimal value, boolean stable, long seq, Instant at, String agentId) {}

    private final ScaleReadingHub hub;
    private final JdbcTemplate jdbc;
    private final BlockingQueue<Observation> queue = new ArrayBlockingQueue<>(QUEUE_SIZE);
    private final Map<String, ScaleHistoryTracker> trackers = new HashMap<>();
    private final Map<String, Long> openSpan = new HashMap<>();
    private final Map<String, Long> openEvent = new HashMap<>();
    private final Map<String, String> lastAgent = new HashMap<>();
    private volatile boolean running;
    private volatile long lastDropWarnAt;
    private long lastTickAt;
    private Thread worker;

    public ScaleHistoryRecorder(ScaleReadingHub hub, JdbcTemplate jdbc) {
        this.hub = hub;
        this.jdbc = jdbc;
        for (String s : ScaleReadingHub.SOURCES) trackers.put(s, new ScaleHistoryTracker(ZERO_BAND.get(s)));
    }

    /** 読数の受け口。待たない・投げない */
    public void observe(ScaleReadingHub.Reading r) {
        // この期は大秤だけ（裁定 229〔仮番〕）
        if (!"truck".equals(r.source())) return;
        try {
            if (!queue.offer(new Observation(r.source(), r.value(), r.stable(), r.seq(), r.beatAt(), r.agentId()))) {
                long now = System.currentTimeMillis();
                if (now - lastDropWarnAt >= WARN_INTERVAL_MS) {
                    lastDropWarnAt = now;
                    log.warn("秤の履歴: 書き込みが追いつかず読数を捨てています");
                }
            }
        } catch (RuntimeException e) {
            log.warn("秤の履歴: 受け取れませんでした {}", e.toString());
        }
    }

    @PostConstruct
    void start() {
        running = true;
        worker = new Thread(this::loop, "scale-history");
        worker.setDaemon(true);
        worker.start();
    }

    @PreDestroy
    void stop() throws InterruptedException {
        running = false;
        worker.interrupt();
        worker.join(3000);
        // tracker と openSpan/openEvent は 1 本の糸の物。JDBC で止まった糸がまだ生きている間は触らない（次の起動までは「繋がっていない」に見えるだけ）
        if (worker.isAlive()) {
            log.warn("秤の履歴: 書き込みの糸が止まらないので、残りを書かずに終わります");
            return;
        }
        drain();
        shutdownAll();
    }

    private void loop() {
        while (running) {
            try {
                Observation o = queue.poll(1, TimeUnit.SECONDS);
                if (o != null) process(o);
                // 片方の秤の読数が流れていても、黙ったもう片方の切断を見逃さない。積み残しがある間は時刻が先へ行きすぎるので見ない
                long nowMs = System.currentTimeMillis();
                if (queue.isEmpty() && nowMs - lastTickAt >= 1000) {
                    lastTickAt = nowMs;
                    tickAll(hub.now());
                }
            } catch (InterruptedException e) {
                return;
            } catch (RuntimeException e) {
                // この糸が死ぬと以後何も残らない。1 件捨てて続ける
                log.warn("秤の履歴: 処理に失敗 {}", e.toString());
            }
        }
    }

    void drain() {
        Observation o;
        while ((o = queue.poll()) != null) process(o);
    }

    void tickAll(Instant now) {
        for (var e : trackers.entrySet()) apply(e.getKey(), e.getValue().tick(jst(now)));
    }

    void shutdownAll() {
        for (var e : trackers.entrySet()) apply(e.getKey(), e.getValue().shutdown());
    }

    void process(Observation o) {
        if (o.agentId() != null) lastAgent.put(o.source(), o.agentId());
        apply(o.source(), trackers.get(o.source()).observe(
                o.value(), o.stable(), jst(o.at()), hub.bootId(), o.seq(), o.agentId()));
    }

    private void apply(String source, List<ScaleHistoryTracker.Op> ops) {
        for (ScaleHistoryTracker.Op op : ops) {
            for (int tryNo = 1; ; tryNo++) {
                try {
                    write(source, op);
                    break;
                } catch (DataAccessException e) {
                    if (tryNo >= WRITE_TRIES) {
                        log.warn("秤の履歴: 書けなかったので捨てます {} {}", op.getClass().getSimpleName(), e.toString());
                        break;
                    }
                    try {
                        Thread.sleep(500L * tryNo);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            }
        }
    }

    private void write(String source, ScaleHistoryTracker.Op op) {
        switch (op) {
            case ScaleHistoryTracker.OpenSpan o -> openSpan.put(source, insert(
                    "INSERT INTO scale_history_spans (source, started_at, ended_at, agent_id) VALUES (?, ?, ?, ?)",
                    source, ts(o.at()), ts(o.at()), o.agentId()));
            case ScaleHistoryTracker.TouchSpan o -> touchSpan(source, o.at());
            case ScaleHistoryTracker.CloseSpan o -> {
                touchSpan(source, o.at());
                openSpan.remove(source);
            }
            case ScaleHistoryTracker.InsertStable o -> openEvent.put(source, insert(
                    "INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, boot_id, reading_seq, agent_id) "
                            + "VALUES (?, 'STABLE', ?, ?, ?, ?, ?, ?)",
                    source, o.value(), ts(o.tripStartedAt()), ts(o.at()), o.bootId(), o.seq(), o.agentId()));
            case ScaleHistoryTracker.CloseStable o -> {
                Long id = openEvent.get(source);
                if (id != null) jdbc.update("UPDATE scale_history_events SET ended_at = ? WHERE id = ?", ts(o.at()), id);
                openEvent.remove(source);
            }
            case ScaleHistoryTracker.InsertPeak o -> jdbc.update(
                    "INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id) "
                            + "VALUES (?, 'PEAK', ?, ?, ?, ?, ?)",
                    source, o.value(), ts(o.tripStartedAt()), ts(o.tripStartedAt()), ts(o.endedAt()), o.agentId());
        }
    }

    private void touchSpan(String source, LocalDateTime at) {
        Long id = openSpan.get(source);
        if (id == null) {
            // 始まりの行を書けずに捨てた後（DB の一時停止）。ここから先の繋がりを残す。始まりは今の時刻で、推測で遡らない
            openSpan.put(source, insert(
                    "INSERT INTO scale_history_spans (source, started_at, ended_at, agent_id) VALUES (?, ?, ?, ?)",
                    source, ts(at), ts(at), lastAgent.get(source)));
            return;
        }
        jdbc.update("UPDATE scale_history_spans SET ended_at = ? WHERE id = ?", ts(at), id);
    }

    private Long insert(String sql, Object... args) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(c -> {
            PreparedStatement ps = c.prepareStatement(sql, new String[] {"id"});
            for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
            return ps;
        }, keys);
        Number key = keys.getKey();
        return key == null ? null : key.longValue();
    }

    private static LocalDateTime jst(Instant at) {
        return LocalDateTime.ofInstant(at, JstBusinessDate.ZONE);
    }

    private static Timestamp ts(LocalDateTime at) {
        return Timestamp.valueOf(at);
    }
}
