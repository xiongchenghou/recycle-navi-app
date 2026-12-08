package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleNow;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * 車牌読み取りの試行の成績（大王 2026-11-25 問答卡「先写连拍，后台试跑」：開単へは出さず、毎日、本物の伝票と突き合わせる）。
 *
 * <p>大秤の取り入れ（F8／F9）1 回ごとに「押して 40 秒後に開単が聞いたら何と答えたか」を再現し、
 * その取り入れが入った伝票の車牌と比べる。<b>ログへは件数と取り入れの番号だけ</b>を書く（車牌は書かない）。</p>
 */
@Service
@Slf4j
public class YardPlateTrialReport {

    /** 開単が待つ上限（前端 useYardScalePress の 40 秒）。 */
    static final int ASK_AFTER_SECONDS = 40;

    /**
     * @param presses      伝票に入り、車牌の在る大秤の取り入れ
     * @param noPlate      伝票に車牌が無いので比べられない取り入れ（presses に含まない）
     * @param solidRight   SOLID（直接書く）で四つとも一致
     * @param solidWrong   SOLID でどれか違う
     * @param filledRight  過去の伝票で補った候補が四つとも一致
     * @param filledWrong  補った候補がどれか違う
     * @param serialRight  番号だけの候補が一致
     * @param serialWrong  番号だけの候補が違う
     * @param none         答えなし（NONE／AMBIGUOUS／READING）
     * @param wrongTakeIds 違った取り入れの番号
     */
    public record Result(int presses, int noPlate, int solidRight, int solidWrong, int filledRight, int filledWrong,
                         int serialRight, int serialWrong, int none, List<Long> wrongTakeIds) {}

    private record Press(long takeId, LocalDateTime takenAt, long slipId, String plate, String region,
                         String classNo, String kana) {}

    private final JdbcTemplate jdbc;
    private final YardArrivalService arrivals;
    private final boolean readEnabled;

    public YardPlateTrialReport(JdbcTemplate jdbc, YardArrivalService arrivals,
                                @Value("${app.yard.read.enabled:false}") boolean readEnabled) {
        this.jdbc = jdbc;
        this.arrivals = arrivals;
        this.readEnabled = readEnabled;
    }

    @Scheduled(cron = "0 0 21 * * *", zone = "Asia/Tokyo")
    public void nightly() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("車番の夜報")) return;
        if (!readEnabled) return;
        try {
            LocalDate day = JstBusinessDate.today();
            Result r = score(day);
            log.info("yard plate trial day={} presses={} noPlate={} solidRight={} solidWrong={} filledRight={} "
                            + "filledWrong={} serialRight={} serialWrong={} none={} wrongTakeIds={}",
                    day, r.presses(), r.noPlate(), r.solidRight(), r.solidWrong(), r.filledRight(),
                    r.filledWrong(), r.serialRight(), r.serialWrong(), r.none(), r.wrongTakeIds());
        } catch (RuntimeException e) {
            log.warn("yard plate trial report failed type={}", e.getClass().getSimpleName());
        }
    }

    /** その日（JST）の成績。 */
    public Result score(LocalDate day) {
        int noPlate = 0, solidRight = 0, solidWrong = 0, filledRight = 0, filledWrong = 0;
        int serialRight = 0, serialWrong = 0, none = 0, presses = 0;
        List<Long> wrong = new ArrayList<>();
        for (Press p : presses(day)) {
            if (p.plate().isEmpty()) {
                noPlate++;
                continue;
            }
            presses++;
            ScaleNow a = arrivals.replay(p.takenAt(), p.takenAt().plusSeconds(ASK_AFTER_SECONDS), p.slipId());
            if (a.plateNo() == null) {
                none++;
                continue;
            }
            boolean serial = a.plateNo().equals(p.plate());
            // 伝票に詳細が無い物は番号だけで比べる（人が入れなかっただけで、カメラの誤りではない）
            boolean all = serial && same(a.region(), p.region()) && same(a.classNo(), p.classNo()) && same(a.kana(), p.kana());
            boolean right = a.full() ? all : serial;
            if (!right) wrong.add(p.takeId());
            switch (a.state()) {
                case SOLID -> {
                    if (right) solidRight++; else solidWrong++;
                }
                case WEAK -> {
                    if (a.full() && right) filledRight++;
                    else if (a.full()) filledWrong++;
                    else if (right) serialRight++;
                    else serialWrong++;
                }
                default -> none++;
            }
        }
        return new Result(presses, noPlate, solidRight, solidWrong, filledRight, filledWrong,
                serialRight, serialWrong, none, wrong);
    }

    private static boolean same(String answer, String slip) {
        return slip.isEmpty() || slip.equals(answer);
    }

    /** その日の大秤の取り入れのうち、作廃でない伝票に入った物。 */
    private List<Press> presses(LocalDate day) {
        Timestamp from = Timestamp.valueOf(day.atStartOfDay());
        Timestamp to = Timestamp.valueOf(day.plusDays(1).atStartOfDay());
        return jdbc.query(
                "SELECT t.id, t.taken_at, s.id AS slip_id, TRIM(COALESCE(s.plate_no, '')) AS p, "
                        + "TRIM(COALESCE(s.plate_region, '')) AS r, TRIM(COALESCE(s.plate_class, '')) AS c, "
                        + "TRIM(COALESCE(s.plate_kana, '')) AS k "
                        + "FROM scale_takes t "
                        // 取り入れの印は保存の瞬間に明細へ写る。無ければ取り入れたときに開いていた伝票
                        + "JOIN slips s ON s.id = COALESCE((SELECT MIN(i.slip_id) FROM slip_items i "
                        + "WHERE i.gross_scale_take_id = t.id OR i.tare_scale_take_id = t.id), t.target_slip_id) "
                        + "WHERE t.source = 'truck' AND t.discarded_at IS NULL AND t.taken_at >= ? AND t.taken_at < ? "
                        + "AND (s.status IS NULL OR s.status <> 'VOID') AND COALESCE(s.is_test, false) = false "
                        + "ORDER BY t.taken_at",
                (rs, i) -> new Press(rs.getLong("id"), rs.getTimestamp("taken_at").toLocalDateTime(),
                        rs.getLong("slip_id"), rs.getString("p"), rs.getString("r"), rs.getString("c"), rs.getString("k")),
                from, to);
    }
}
