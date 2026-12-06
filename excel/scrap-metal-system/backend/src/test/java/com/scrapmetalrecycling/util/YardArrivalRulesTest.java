package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.YardArrivalRules.Arrival;
import com.scrapmetalrecycling.util.YardArrivalRules.Sighting;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;

/** まだ伝票になっていない来車の決め方 —— 迷ったら出さない。 */
class YardArrivalRulesTest {

    private static final LocalDateTime T = LocalDateTime.of(2026, 11, 10, 10, 0);

    private static Sighting full(long id, String serial, int minute) {
        return new Sighting(id, serial, "湘南", "330", "す", T.plusMinutes(minute), false);
    }

    private static Sighting serialOnly(long id, String serial, int minute) {
        return new Sighting(id, serial, null, null, null, T.plusMinutes(minute), false);
    }

    private static List<Arrival> waiting(List<Sighting> sightings) {
        return YardArrivalRules.waiting(sightings, Set.of(), Map.of());
    }

    @Test
    void 同じ一連番号の読みは一台にまとめ_新しい読みの時刻と最初の時刻を持つ() {
        List<Arrival> out = waiting(List.of(full(1, "1234", 0), full(3, "1234", 12), full(2, "1234", 5)));

        assertThat(out).hasSize(1);
        Arrival a = out.get(0);
        assertThat(a.id()).isEqualTo(3L);
        assertThat(a.plateNo()).isEqualTo("1234");
        assertThat(a.firstSeenAt()).isEqualTo(T);
        assertThat(a.seenAt()).isEqualTo(T.plusMinutes(12));
        assertThat(a.full()).isTrue();
        assertThat(a.region()).isEqualTo("湘南");
        assertThat(a.classNo()).isEqualTo("330");
        assertThat(a.kana()).isEqualTo("す");
    }

    @Test
    void 新しく写った車が先() {
        List<Arrival> out = waiting(List.of(full(1, "1111", 0), full(2, "2222", 9), full(3, "3333", 4)));

        assertThat(out).extracting(Arrival::plateNo).containsExactly("2222", "3333", "1111");
    }

    @Test
    void 一回だけ読めた要素では埋めない_一連番号はすぐ出す() {
        // 2026-11-23 大王 問答卡「先改程序再开」: 1 枚だけの地名は 4 回に 1 回ほど幻だった
        List<Arrival> out = waiting(List.of(full(1, "1234", 0), serialOnly(2, "1234", 5)));

        assertThat(out.get(0).id()).isEqualTo(2L);
        assertThat(out.get(0).plateNo()).isEqualTo("1234");
        assertThat(out.get(0).full()).isFalse();
        assertThat(out.get(0).region()).isNull();
    }

    @Test
    void 二回そろって読めた要素は_読めなかった読みが混じっても採る() {
        List<Arrival> out = waiting(List.of(full(1, "1234", 0), serialOnly(2, "1234", 3), full(3, "1234", 5)));

        assertThat(out.get(0).full()).isTrue();
        assertThat(out.get(0).region()).isEqualTo("湘南");
    }

    @Test
    void 読みの間で食い違った要素は空にして_車号だけにする() {
        Sighting other = new Sighting(2, "1234", "横浜", "330", "す", T.plusMinutes(5), false);

        List<Arrival> out = waiting(List.of(full(1, "1234", 0), other));

        assertThat(out).hasSize(1);
        assertThat(out.get(0).region()).isNull();
        assertThat(out.get(0).classNo()).isEqualTo("330");
        assertThat(out.get(0).full()).isFalse();
    }

    @Test
    void 二対一なら多いほうを採る() {
        Sighting yokohama = new Sighting(2, "1234", "横浜", "330", "す", T.plusMinutes(5), false);

        List<Arrival> out = waiting(List.of(full(1, "1234", 0), yokohama, full(3, "1234", 8)));

        assertThat(out.get(0).region()).isEqualTo("湘南");
        assertThat(out.get(0).full()).isTrue();
    }

    @Test
    void 三対二のような僅差は空() {
        Sighting y1 = new Sighting(4, "1234", "横浜", "330", "す", T.plusMinutes(9), false);
        Sighting y2 = new Sighting(5, "1234", "横浜", "330", "す", T.plusMinutes(10), false);

        List<Arrival> out = waiting(List.of(full(1, "1234", 0), full(2, "1234", 3), full(3, "1234", 6), y1, y2));

        assertThat(out.get(0).region()).isNull();
        assertThat(out.get(0).classNo()).isEqualTo("330");
    }

    @Test
    void 多数決の境目は_二票以上かつ他の合計の二倍以上() {
        // 定数で書かず裁定の数字そのまま: 4 対 2 は採る・2 対 0 は採る・1 対 0 は採らない・3 対 2 は採らない
        Function<String, Sighting> s = r -> new Sighting(1, "1", r, null, null, T, false);
        assertThat(YardArrivalRules.majority(List.of(s.apply("A"), s.apply("A"), s.apply("A"), s.apply("A"),
                s.apply("B"), s.apply("C")), Sighting::region)).isEqualTo("A");
        assertThat(YardArrivalRules.majority(List.of(s.apply("A"), s.apply("A"), s.apply(null)), Sighting::region))
                .isEqualTo("A");
        assertThat(YardArrivalRules.majority(List.of(s.apply("A"), s.apply(null)), Sighting::region)).isNull();
        assertThat(YardArrivalRules.majority(List.of(s.apply("A"), s.apply("A"), s.apply("A"),
                s.apply("B"), s.apply("B")), Sighting::region)).isNull();
    }

    // ── 居座り（店の車・朝から停めている車）──

    @Test
    void 今日の最初の写りが境より前で_その後に伝票が無ければ出さない() {
        List<Arrival> out = YardArrivalRules.waiting(List.of(full(1, "1234", 0), full(2, "5678", 0)), Set.of(),
                Map.of(), Map.of("1234", T.minusHours(4)), T.minusHours(3));

        assertThat(out).extracting(Arrival::plateNo).containsExactly("5678");
    }

    @Test
    void 最初の写りの後に伝票を切っていれば_居座りではない() {
        List<Arrival> out = YardArrivalRules.waiting(List.of(full(1, "1234", 0)), Set.of(),
                Map.of("1234", T.minusHours(3).minusMinutes(50)), Map.of("1234", T.minusHours(4)), T.minusHours(3));

        assertThat(out).extracting(Arrival::plateNo).containsExactly("1234");
    }

    @Test
    void 境より後から写った車は_伝票が無くても出す() {
        List<Arrival> out = YardArrivalRules.waiting(List.of(full(1, "1234", 0)), Set.of(),
                Map.of(), Map.of("1234", T.minusHours(2)), T.minusHours(3));

        assertThat(out).hasSize(1);
    }

    @Test
    void 今日の写りが分からなくても_窓の中の最初の写りで居座りを見る() {
        List<Arrival> out = YardArrivalRules.waiting(List.of(full(1, "1234", 0), full(2, "1234", 200)), Set.of(),
                Map.of(), Map.of(), T.plusMinutes(10));

        assertThat(out).isEmpty();
    }

    @Test
    void 外した車号は出さない() {
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0), full(2, "5678", 1)), Set.of("1234"), Map.of());

        assertThat(out).extracting(Arrival::plateNo).containsExactly("5678");
    }

    @Test
    void 写った後に同じ車号の伝票が出来ていれば出さない() {
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0), full(2, "1234", 20)), Set.of(),
                Map.of("1234", T.plusMinutes(10)));

        assertThat(out).isEmpty();
    }

    @Test
    void 伝票が少し先に出来ていても同じ来場と見て出さない() {
        // 伝票 09:40 → 帰りがけに 10:00 にもう一度写った
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0)), Set.of(),
                Map.of("1234", T.minusMinutes(YardArrivalRules.SAME_VISIT_MINUTES)));

        assertThat(out).isEmpty();
    }

    @Test
    void 伝票がずっと前なら_別の来場として出す() {
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0)), Set.of(),
                Map.of("1234", T.minusMinutes(YardArrivalRules.SAME_VISIT_MINUTES + 1)));

        assertThat(out).extracting(Arrival::plateNo).containsExactly("1234");
    }

    @Test
    void 伝票の有無は_まとめた読みの最初の時刻で比べる() {
        // 09:50 の伝票。最初に写ったのは 10:00、最後は 10:40 —— 最後の時刻で比べると「別の来場」に見えてしまう
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0), full(2, "1234", 40)), Set.of(),
                Map.of("1234", T.minusMinutes(10)));

        assertThat(out).isEmpty();
    }

    @Test
    void 別の車号の伝票では消えない() {
        List<Arrival> out = YardArrivalRules.waiting(
                List.of(full(1, "1234", 0)), Set.of(), Map.of("9999", T.plusMinutes(5)));

        assertThat(out).hasSize(1);
    }

    @Test
    void 小図は_持っている読みのうちいちばん新しいもの() {
        Sighting withImageOld = new Sighting(1, "1234", "湘南", "330", "す", T, true);
        Sighting withImageNew = new Sighting(2, "1234", "湘南", "330", "す", T.plusMinutes(3), true);
        Sighting noImageNewest = new Sighting(3, "1234", null, null, null, T.plusMinutes(6), false);

        List<Arrival> out = waiting(List.of(withImageOld, noImageNewest, withImageNew));

        assertThat(out.get(0).id()).isEqualTo(3L);
        assertThat(out.get(0).imageEventId()).isEqualTo(2L);
    }

    @Test
    void 小図が一枚も無ければ空() {
        assertThat(waiting(List.of(full(1, "1234", 0))).get(0).imageEventId()).isNull();
    }

    @Test
    void 一連番号や時刻の無い読みは数えない() {
        Sighting noSerial = new Sighting(1, null, "湘南", "330", "す", T, false);
        Sighting blank = new Sighting(2, " ", "湘南", "330", "す", T, false);
        Sighting noTime = new Sighting(3, "1234", "湘南", "330", "す", null, false);

        assertThat(waiting(List.of(noSerial, blank, noTime))).isEmpty();
    }

    // ── 2026-11-18 手で変異を入れて「壊しても緑のまま」だった所（どれも 1 度赤を見てから足した） ──

    @Test
    void 同じ来場と見なす幅は30分ちょうど() {
        // 定数を使って書くと、定数を変えても試験が一緒に動いて気づけない —— 裁定の数字をそのまま書く
        assertThat(YardArrivalRules.waiting(List.of(full(1, "1234", 0)), Set.of(), Map.of("1234", T.minusMinutes(30))))
                .isEmpty();
        assertThat(YardArrivalRules.waiting(List.of(full(1, "1234", 0)), Set.of(), Map.of("1234", T.minusMinutes(31))))
                .hasSize(1);
    }

    @Test
    void 同じ時刻の読みは_後から来た読みを新しいほうとする() {
        List<Arrival> out = waiting(List.of(full(7, "1234", 3), full(9, "1234", 3), full(8, "1234", 3)));
        assertThat(out.get(0).id()).isEqualTo(9L);
    }

    @Test
    void かなが読めていなければ_四要素そろいにしない() {
        Sighting noKana = new Sighting(1, "1234", "湘南", "330", null, T, false);
        Arrival a = waiting(List.of(noKana)).get(0);
        assertThat(a.full()).isFalse();
    }
}
