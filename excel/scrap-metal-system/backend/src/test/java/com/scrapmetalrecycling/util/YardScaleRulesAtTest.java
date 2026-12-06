package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.YardScaleRules.AtShot;
import com.scrapmetalrecycling.util.YardScaleRules.AtState;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleAt;
import com.scrapmetalrecycling.util.YardScaleRules.Trip;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 量った時刻の車（scaleAt）—— 前の車を借りない・迷ったら書かない。
 * 車番は偽（1234／5678）。
 */
class YardScaleRulesAtTest {

    /** 量った時刻（秤が安定した時刻）。 */
    private static final LocalDateTime T = LocalDateTime.of(2026, 11, 24, 10, 0, 0);
    /** 上秤の時刻（T の 15 秒前）。 */
    private static final LocalDateTime TRIP = T.minusSeconds(15);

    private static AtShot full(long id, String cam, String serial, int secFromT) {
        return new AtShot(id, cam, "DONE", serial, "湘南", "330", "す", "truck", T.plusSeconds(secFromT), true);
    }

    private static AtShot serialOnly(long id, String cam, String serial, int secFromT) {
        return new AtShot(id, cam, "DONE", serial, null, null, null, "truck", T.plusSeconds(secFromT), false);
    }

    private static AtShot noPlate(long id, String cam, String type, int secFromT) {
        return new AtShot(id, cam, "DONE", null, null, null, null, type, T.plusSeconds(secFromT), false);
    }

    private static AtShot status(long id, String cam, String st, int secFromT) {
        return new AtShot(id, cam, st, null, null, null, null, null, T.plusSeconds(secFromT), false);
    }

    private static ScaleAt at(LocalDateTime trip, AtShot... shots) {
        return YardScaleRules.decideAt(new ArrayList<>(List.of(shots)), Set.of(), T, trip);
    }

    /** 上秤 T−15・降り始め T+sec。 */
    private static Trip end(int sec) {
        return new Trip(TRIP, T.plusSeconds(sec), false, null);
    }

    private static ScaleAt trip(Trip trip, AtShot... shots) {
        return YardScaleRules.decideAt(new ArrayList<>(List.of(shots)), Set.of(), T, trip);
    }

    @Test
    void 上秤から量るまでに二台が同じ番号_四要素_SOLID() {
        ScaleAt r = at(TRIP, full(1, "nvr-ch6", "1234", -12), full(2, "nvr-ch7", "1234", -8));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.cameras()).isEqualTo(2);
        assertThat(r.eventId()).isEqualTo(2L);
        assertThat(r.vehicleType()).isEqualTo("truck");
    }

    @Test
    void 上秤より前の車は窓の外_前の車を借りない() {
        // 前の車（5678）は上秤の 2 分前。今の車はカメラが拾っていない
        ScaleAt r = at(TRIP, full(1, "nvr-ch6", "5678", -135), full(2, "nvr-ch7", "5678", -130));
        assertThat(r.state()).isEqualTo(AtState.NONE);
        assertThat(r.plateNo()).isNull();
    }

    @Test
    void 上秤の5秒前までは時計のずれとして拾う_ただし上秤以後の写りが無ければSOLIDにしない() {
        ScaleAt r = at(TRIP, full(1, "nvr-ch6", "1234", -20), full(2, "nvr-ch7", "1234", -15));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        ScaleAt leadOnly = at(TRIP, full(1, "nvr-ch6", "1234", -20), full(2, "nvr-ch7", "1234", -16));
        assertThat(leadOnly.state()).as("余白だけでは前の車かもしれない").isEqualTo(AtState.WEAK);
        ScaleAt out = at(TRIP, full(1, "nvr-ch6", "1234", -21), full(2, "nvr-ch7", "1234", -21));
        assertThat(out.state()).isEqualTo(AtState.NONE);
    }

    @Test
    void 量った後の写りは_秤に乗っている間だけ() {
        // 前に 1234（2 台）、後に 5678（降りて次の車が来た）→ 降りた時刻が分からなければ量った時刻までを見る
        ScaleAt r = at(TRIP, full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch7", "1234", -5),
                full(3, "nvr-ch6", "5678", 20));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        // 量った後も 25 秒乗っていた → その間の写りは今の車
        ScaleAt late = trip(end(25), full(3, "nvr-ch6", "1234", 10), full(4, "nvr-ch7", "1234", 30));
        assertThat(late.state()).isEqualTo(AtState.SOLID);
        // 降りて 5 秒より先は見ない
        ScaleAt tooLate = trip(end(25), full(3, "nvr-ch6", "1234", 31), full(4, "nvr-ch7", "1234", 40));
        assertThat(tooLate.state()).isEqualTo(AtState.NONE);
    }

    @Test
    void 人だけの写りは車として数えない_後の車の写りへ進む() {
        ScaleAt r = trip(end(20), noPlate(1, "nvr-ch6", "none", -10),
                full(2, "nvr-ch6", "1234", 5), full(3, "nvr-ch7", "1234", 8));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
    }

    @Test
    void フォークリフトとナンバーの見えないトラックは_UNPLATED() {
        ScaleAt fork = at(TRIP, noPlate(1, "nvr-ch6", "forklift", -10), noPlate(2, "nvr-ch7", "forklift", -6));
        assertThat(fork.state()).isEqualTo(AtState.UNPLATED);
        assertThat(fork.vehicleType()).isEqualTo("forklift");
        assertThat(fork.plateNo()).isNull();
        ScaleAt truck = at(TRIP, noPlate(1, "nvr-ch6", "truck", -10));
        assertThat(truck.state()).isEqualTo(AtState.UNPLATED);
    }

    @Test
    void 種類の無い旧い読みは_ナンバーの無い車と言い切らない() {
        ScaleAt r = at(TRIP, noPlate(1, "nvr-ch6", null, -10));
        assertThat(r.state()).isEqualTo(AtState.NONE);
    }

    @Test
    void まだ読んでいない_読まなかった写りしか無ければ_UNREAD() {
        assertThat(at(TRIP, status(1, "nvr-ch6", "PENDING", -10)).state()).isEqualTo(AtState.UNREAD);
        assertThat(at(TRIP, status(1, "nvr-ch6", "SKIPPED", -10)).state()).isEqualTo(AtState.UNREAD);
        assertThat(at(TRIP, status(1, "nvr-ch6", "FAILED", -10)).state()).isEqualTo(AtState.UNREAD);
        // 読めていない写りがあればフォークリフトより UNREAD（まだ変わりうる）
        assertThat(at(TRIP, noPlate(1, "nvr-ch6", "forklift", -10), status(2, "nvr-ch7", "PENDING", -8)).state())
                .isEqualTo(AtState.UNREAD);
    }

    @Test
    void 読んでいる最中の写りが残れば_揃っていても_UNREAD_読めなかった写りは揃っていれば妨げない() {
        ScaleAt weakPending = at(TRIP, full(1, "nvr-ch6", "1234", -10), status(2, "nvr-ch7", "PENDING", -8));
        assertThat(weakPending.state()).isEqualTo(AtState.UNREAD);
        ScaleAt solid = at(TRIP, full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch7", "1234", -9),
                status(3, "nvr-ch6", "PENDING", -2));
        assertThat(solid.state()).isEqualTo(AtState.UNREAD);
        for (String st : List.of("FAILED", "SKIPPED")) {
            assertThat(at(TRIP, full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch7", "1234", -9),
                    status(3, "nvr-ch6", st, -2)).state()).as(st).isEqualTo(AtState.SOLID);
            assertThat(at(TRIP, full(1, "nvr-ch6", "1234", -10), status(3, "nvr-ch6", st, -2)).state())
                    .as("弱い読み＋" + st).isEqualTo(AtState.UNREAD);
        }
    }

    @Test
    void 一台でも二枚で四要素が揃えば_SOLID_一枚だけ_または四要素が欠けると_WEAK() {
        // 大王 2026-11-24 問答卡「一台读全就填」: カメラの台数は問わない。詳細は 2 票の多数決のまま
        ScaleAt one = at(TRIP, full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch6", "1234", -5));
        assertThat(one.state()).isEqualTo(AtState.SOLID);
        assertThat(one.plateNo()).isEqualTo("1234");
        assertThat(one.cameras()).isEqualTo(1);
        ScaleAt single = at(TRIP, full(1, "nvr-ch6", "1234", -10));
        assertThat(single.state()).isEqualTo(AtState.WEAK);
        assertThat(single.full()).isFalse();
        ScaleAt part = at(TRIP, serialOnly(1, "nvr-ch6", "1234", -10), serialOnly(2, "nvr-ch7", "1234", -5));
        assertThat(part.state()).isEqualTo(AtState.WEAK);
        assertThat(part.full()).isFalse();
        assertThat(part.region()).isNull();
    }

    @Test
    void 違う番号が二つなら_AMBIGUOUS() {
        ScaleAt r = at(TRIP, full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch7", "5678", -5));
        assertThat(r.state()).isEqualTo(AtState.AMBIGUOUS);
        assertThat(r.plateNo()).isNull();
    }

    @Test
    void 不要にした番号は居なかったことにする() {
        ScaleAt r = YardScaleRules.decideAt(List.of(full(1, "nvr-ch6", "1234", -10), full(2, "nvr-ch7", "1234", -5)),
                Set.of("1234"), T, TRIP);
        assertThat(r.state()).isEqualTo(AtState.NONE);
    }

    @Test
    void 上秤が分からなければ_いちばん新しい車の束だけ_後の車が前の車を消す() {
        // 4 分前に 5678、20 秒前から 1234 → 1234 の束だけ
        ScaleAt r = at(null, full(1, "nvr-ch6", "5678", -240), full(2, "nvr-ch7", "5678", -236),
                full(3, "nvr-ch6", "1234", -20), full(4, "nvr-ch7", "1234", -15));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        // 5 分より前は見ない
        assertThat(at(null, full(1, "nvr-ch6", "1234", -301), full(2, "nvr-ch7", "1234", -301)).state())
                .isEqualTo(AtState.NONE);
        // 上秤が量った時刻より後（記録の誤り）も、分からないのと同じ扱い
        assertThat(YardScaleRules.decideAt(List.of(full(1, "nvr-ch6", "1234", -200), full(2, "nvr-ch7", "1234", -200)),
                Set.of(), T, T.plusSeconds(5)).state()).isEqualTo(AtState.SOLID);
    }

    @Test
    void 上秤が分からず前に写りが無いときは_後の最初の束だけ() {
        ScaleAt r = at(null, full(1, "nvr-ch6", "1234", 5), full(2, "nvr-ch7", "1234", 10));
        assertThat(r.state()).as("後の車かもしれないので SOLID にしない").isEqualTo(AtState.WEAK);
        assertThat(r.plateNo()).isEqualTo("1234");
    }

    @Test
    void 量った時刻が無い_写りが無ければ_NONE() {
        assertThat(YardScaleRules.decideAt(List.of(full(1, "nvr-ch6", "1234", 0)), Set.of(), null, TRIP).state())
                .isEqualTo(AtState.NONE);
        assertThat(at(TRIP).state()).isEqualTo(AtState.NONE);
    }

    // ───── 前の車・後の車を借りない（A 審 #1858 の 4 場面・2.6 窓の追加）─────
    // 上秤 10:00:00（= BOARD）・量った 10:01:00（= T）。前の車 5678・今の車 1234。

    private static final LocalDateTime BOARD = T.minusSeconds(60);
    private static final Trip LONG = new Trip(BOARD, T.plusSeconds(5), false, null);

    @Test
    void 場面1_前の車が上秤25秒前と20秒前に一台で二枚_今の車は未読_確かめない() {
        for (String st : List.of("PENDING", "FAILED", "SKIPPED")) {
            ScaleAt r = trip(LONG, full(1, "nvr-ch6", "5678", -85), full(2, "nvr-ch6", "5678", -80), status(3, "nvr-ch6", st, -30));
            assertThat(r.state()).as(st).isEqualTo(AtState.UNREAD);
            assertThat(r.plateNo()).isNull();
        }
    }

    @Test
    void 場面2_前の車が二台で一枚ずつ_今の車は未読_確かめない() {
        for (String st : List.of("PENDING", "FAILED", "SKIPPED")) {
            ScaleAt r = trip(LONG, full(1, "nvr-ch6", "5678", -85), full(2, "nvr-ch7", "5678", -80), status(3, "nvr-ch6", st, -30));
            assertThat(r.state()).as(st).isEqualTo(AtState.UNREAD);
        }
    }

    @Test
    void 余白の5秒に前の車が二枚_今の車は未読でも確かめない() {
        for (String st : List.of("PENDING", "FAILED", "SKIPPED")) {
            assertThat(trip(LONG, full(1, "nvr-ch6", "5678", -64), full(2, "nvr-ch7", "5678", -63), status(3, "nvr-ch6", st, -30))
                    .state()).as(st).isEqualTo(AtState.UNREAD);
        }
    }

    @Test
    void 場面3_量る前の写りが無く_後の車が降りた後に二枚_確かめない() {
        // 10 秒後・20 秒後に次の車。今の車は量って 2 秒で降り始め
        Trip left = new Trip(BOARD, T.plusSeconds(2), false, null);
        assertThat(trip(left, full(1, "nvr-ch6", "5678", 10), full(2, "nvr-ch6", "5678", 20)).state()).isEqualTo(AtState.NONE);
        // 降りた時刻が分からなくても借りない
        assertThat(trip(Trip.startingAt(BOARD), full(1, "nvr-ch6", "5678", 10), full(2, "nvr-ch6", "5678", 20)).state())
                .isEqualTo(AtState.NONE);
        // 次の車が乗った時刻が降り始めの 5 秒以内でも、そこで切る
        Trip tight = new Trip(BOARD, T.plusSeconds(2), false, T.plusSeconds(4));
        assertThat(trip(tight, full(1, "nvr-ch6", "5678", 4), full(2, "nvr-ch7", "5678", 6)).state()).isEqualTo(AtState.NONE);
    }

    @Test
    void 場面4_前の車が二枚_今の車は別の番号で読めた_前の車は数えない() {
        ScaleAt r = trip(LONG, full(1, "nvr-ch6", "5678", -85), full(2, "nvr-ch6", "5678", -80),
                full(3, "nvr-ch6", "1234", -30), full(4, "nvr-ch7", "1234", -20));
        assertThat(r.state()).isEqualTo(AtState.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        // 今の車が 1 枚だけなら候補（WEAK）。前の車の番号にはしない
        ScaleAt one = trip(LONG, full(1, "nvr-ch6", "5678", -85), full(2, "nvr-ch6", "5678", -80), full(3, "nvr-ch6", "1234", -30));
        assertThat(one.state()).isEqualTo(AtState.WEAK);
        assertThat(one.plateNo()).isEqualTo("1234");
    }

    @Test
    void まだ秤の上に居れば_確かでない答えは_UNREAD_にして聞き直してもらう() {
        Trip on = new Trip(BOARD, T, true, null);
        assertThat(trip(on).state()).as("写りなし").isEqualTo(AtState.UNREAD);
        assertThat(trip(on, full(1, "nvr-ch6", "1234", -30)).state()).as("弱い").isEqualTo(AtState.UNREAD);
        assertThat(trip(on, noPlate(1, "nvr-ch6", "truck", -30)).state()).as("ナンバーなし").isEqualTo(AtState.UNREAD);
        assertThat(trip(on, full(1, "nvr-ch6", "1234", -30), full(2, "nvr-ch6", "1234", 45)).state())
                .as("居る間は量った後の写りも今の車").isEqualTo(AtState.SOLID);
        // 連写（11-25）では 1 対 1 に割れても次の写りで決まる。居る間は確定にせず聞き直してもらう
        assertThat(trip(on, full(1, "nvr-ch6", "1234", -30), full(2, "nvr-ch6", "5678", 45)).state())
                .as("割れ・まだ居る").isEqualTo(AtState.UNREAD);
        assertThat(trip(LONG, full(1, "nvr-ch6", "1234", -30), full(2, "nvr-ch6", "5678", -10)).state())
                .as("割れ・もう居ない").isEqualTo(AtState.AMBIGUOUS);
    }

    // ───────── 連写（2026-11-25）─────────

    @Test
    void 欠けた読みは裏づけにも反対にもなる_番号だけなら_UNPLATED_のまま() {
        AtShot ok = new AtShot(2, "nvr-ch2", "DONE", null, null, null, null, "truck", T.plusSeconds(-8), false, "?234");
        AtShot no = new AtShot(2, "nvr-ch2", "DONE", null, null, null, null, "truck", T.plusSeconds(-8), false, "?239");
        assertThat(at(TRIP, serialOnly(1, "nvr-ch2", "1234", -10), ok).state()).isEqualTo(AtState.WEAK);
        assertThat(at(TRIP, serialOnly(1, "nvr-ch2", "1234", -10), no).state()).isEqualTo(AtState.AMBIGUOUS);
        assertThat(at(TRIP, ok).state()).isEqualTo(AtState.UNPLATED);
    }

    @Test
    void 割れていても_読んでいる最中の写りが残れば_UNREAD() {
        assertThat(at(TRIP, serialOnly(1, "nvr-ch2", "1234", -10), serialOnly(2, "nvr-ch6", "5678", -8),
                status(3, "nvr-ch2", "PENDING", -5)).state()).isEqualTo(AtState.UNREAD);
        assertThat(at(TRIP, serialOnly(1, "nvr-ch2", "1234", -10), serialOnly(2, "nvr-ch6", "5678", -8),
                status(3, "nvr-ch2", "FAILED", -5)).state()).isEqualTo(AtState.AMBIGUOUS);
    }
}
