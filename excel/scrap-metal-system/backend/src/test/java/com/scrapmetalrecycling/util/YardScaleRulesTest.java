package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.YardScaleRules.ScaleNow;
import com.scrapmetalrecycling.util.YardScaleRules.Shot;
import com.scrapmetalrecycling.util.YardScaleRules.State;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** F8／F9 の「いま大秤の上の車」—— 迷ったら書かない。 */
class YardScaleRulesTest {

    private static final LocalDateTime NOW = LocalDateTime.of(2026, 11, 24, 10, 0, 0);

    private static Shot done(long id, String cam, String serial, int secAgo) {
        return new Shot(id, cam, "DONE", serial, "湘南", "330", "す", NOW.minusSeconds(secAgo), true);
    }

    private static Shot serialOnly(long id, String cam, String serial, int secAgo) {
        return new Shot(id, cam, "DONE", serial, null, null, null, NOW.minusSeconds(secAgo), false);
    }

    private static Shot pending(long id, String cam, int secAgo) {
        return new Shot(id, cam, "PENDING", null, null, null, null, NOW.minusSeconds(secAgo), false);
    }

    private static ScaleNow decide(Shot... shots) {
        return YardScaleRules.decide(List.of(shots), Set.of(), NOW);
    }

    @Test
    void 二台が同じ番号を読み四要素が揃えば_SOLID() {
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 20), done(2, "nvr-ch7", "1234", 10));

        assertThat(r.state()).isEqualTo(State.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.classNo()).isEqualTo("330");
        assertThat(r.kana()).isEqualTo("す");
        assertThat(r.full()).isTrue();
        assertThat(r.cameras()).isEqualTo(2);
        assertThat(r.eventId()).isEqualTo(2L);
        assertThat(r.imageEventId()).isEqualTo(2L);
    }

    @Test
    void 一台でも二枚で四要素が揃えば_SOLID() {
        // 大王 2026-11-24 問答卡「一台读全就填」: カメラの台数は問わない
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 20), done(2, "nvr-ch6", "1234", 10));

        assertThat(r.state()).isEqualTo(State.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.cameras()).isEqualTo(1);
    }

    @Test
    void 一枚だけなら四つ読めていても_WEAK_詳細は一枚では決めない() {
        // 11-24 の回放: 1 枚だけの地名・かなは伝票と 4 台中 3 台で食い違った
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 10));

        assertThat(r.state()).isEqualTo(State.WEAK);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.full()).isFalse();
        assertThat(r.region()).isNull();
    }

    @Test
    void 二枚で詳細が食い違えば_WEAK() {
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 20),
                new Shot(2, "nvr-ch6", "DONE", "1234", "湘南", "330", "さ", NOW.minusSeconds(10), true));

        assertThat(r.state()).isEqualTo(State.WEAK);
        assertThat(r.kana()).isNull();
    }

    @Test
    void 二台でも詳細が揃わなければ_WEAK_で詳細は出さない() {
        ScaleNow r = decide(serialOnly(1, "nvr-ch6", "1234", 20), serialOnly(2, "nvr-ch7", "1234", 10));

        assertThat(r.state()).isEqualTo(State.WEAK);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.full()).isFalse();
        assertThat(r.region()).isNull();
        assertThat(r.kana()).isNull();
    }

    @Test
    void 写ったばかりで読んでいる最中なら_READING() {
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 20), pending(2, "nvr-ch7", 5));

        assertThat(r.state()).isEqualTo(State.READING);
        assertThat(r.plateNo()).isNull();
    }

    @Test
    void 古い_PENDING_は読めなかったと見て待たない() {
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 50), done(2, "nvr-ch7", "1234", 40), pending(3, "nvr-ch7", 31));

        assertThat(r.state()).isEqualTo(State.SOLID);
    }

    @Test
    void 同じ乗り込みで違う番号が二つなら_AMBIGUOUS() {
        ScaleNow r = decide(done(1, "nvr-ch6", "1234", 20), done(2, "nvr-ch7", "5678", 10));

        assertThat(r.state()).isEqualTo(State.AMBIGUOUS);
        assertThat(r.plateNo()).isNull();
    }

    @Test
    void 九十秒より前の読みは前の車として数えない() {
        ScaleNow r = decide(done(1, "nvr-ch6", "5678", 200), done(2, "nvr-ch6", "1234", 10), done(3, "nvr-ch7", "1234", 5));

        assertThat(r.state()).isEqualTo(State.SOLID);
        assertThat(r.plateNo()).isEqualTo("1234");
    }

    @Test
    void 不要にした番号は居なかったことにする() {
        ScaleNow r = YardScaleRules.decide(
                List.of(done(1, "nvr-ch6", "1234", 20), done(2, "nvr-ch7", "1234", 10)), Set.of("1234"), NOW);

        assertThat(r.state()).isEqualTo(State.NONE);
    }

    @Test
    void 読めなかった写真だけなら_NONE() {
        Shot failed = new Shot(1, "nvr-ch6", "FAILED", null, null, null, null, NOW.minusSeconds(10), false);

        assertThat(decide(failed).state()).isEqualTo(State.NONE);
        assertThat(decide().state()).isEqualTo(State.NONE);
    }

    @Test
    void 上秤の時刻が分かれば_上秤以後の写りが一枚も無い番号は_SOLID_にしない() {
        LocalDateTime trip = NOW.minusSeconds(17);
        List<Shot> lead = List.of(done(1, "nvr-ch6", "1234", 20), done(2, "nvr-ch7", "1234", 18));
        assertThat(YardScaleRules.decide(lead, Set.of(), NOW, trip).state()).isEqualTo(State.WEAK);
        assertThat(YardScaleRules.decide(lead, Set.of(), NOW, NOW.minusSeconds(18)).state()).isEqualTo(State.SOLID);
        // 比べるのは写った時刻（受け取りは上秤の後でも、写りが前なら前）
        Shot late = new Shot(3, "nvr-ch6", "DONE", "1234", "湘南", "330", "す", NOW.minusSeconds(10), true, NOW.minusSeconds(19));
        assertThat(YardScaleRules.decide(List.of(late, lead.get(0)), Set.of(), NOW, trip).state()).isEqualTo(State.WEAK);
        assertThat(YardScaleRules.decide(List.of(late, lead.get(0)), Set.of(), NOW, null).state()).isEqualTo(State.SOLID);
    }

    // ───────── 連写（2026-11-25）─────────

    private static Shot partial(long id, String cam, String part, int secAgo) {
        return new Shot(id, cam, "DONE", null, null, null, null, NOW.minusSeconds(secAgo), false, NOW.minusSeconds(secAgo), part);
    }

    private static Shot detail(long id, String serial, String region, String classNo, String kana, int secAgo) {
        return new Shot(id, "nvr-ch2", "DONE", serial, region, classNo, kana, NOW.minusSeconds(secAgo), true);
    }

    @Test
    void 揃った後は_読んでいる最中の写りを待たない_揃うまでは待つ() {
        assertThat(decide(done(1, "nvr-ch2", "1234", 20), done(2, "nvr-ch2", "1234", 10), pending(3, "nvr-ch2", 2)).state())
                .isEqualTo(State.SOLID);
        assertThat(decide(serialOnly(1, "nvr-ch2", "1234", 20), partial(2, "nvr-ch2", "?234", 10), pending(3, "nvr-ch2", 2)).state())
                .as("番号は揃った・詳細はまだ").isEqualTo(State.WEAK);
        assertThat(decide(serialOnly(1, "nvr-ch2", "1234", 20), pending(3, "nvr-ch2", 2)).state()).isEqualTo(State.READING);
        assertThat(decide(serialOnly(1, "nvr-ch2", "1234", 20), serialOnly(2, "nvr-ch6", "5678", 10), pending(3, "nvr-ch2", 2)).state())
                .as("割れ・まだ読んでいる").isEqualTo(State.READING);
        assertThat(decide(serialOnly(1, "nvr-ch2", "1234", 20), serialOnly(2, "nvr-ch6", "5678", 10)).state())
                .isEqualTo(State.AMBIGUOUS);
    }

    @Test
    void 合わない欠けた読みがあれば_採らない_外した番号の欠けた読みは数えない() {
        assertThat(decide(serialOnly(1, "nvr-ch2", "1234", 20), partial(2, "nvr-ch2", "?239", 10)).state())
                .isEqualTo(State.AMBIGUOUS);
        assertThat(YardScaleRules.decide(List.of(serialOnly(1, "nvr-ch2", "1234", 20), partial(2, "nvr-ch2", "567?", 10)),
                Set.of("5678"), NOW).state()).isEqualTo(State.WEAK);
        assertThat(decide(partial(1, "nvr-ch2", "?234", 20), partial(2, "nvr-ch2", "1?34", 10)).state()).isEqualTo(State.NONE);
    }

    @Test
    void 詳細は番号を読めた枚数の四割に届かなければ採らない() {
        // 6 枚中 2 枚だけが同じ地名・分類・かな（33%）→ 番号だけ
        Shot[] six = {detail(1, "1234", "湘南", "330", "す", 12), detail(2, "1234", "湘南", "330", "す", 10),
                serialOnly(3, "nvr-ch2", "1234", 8), serialOnly(4, "nvr-ch2", "1234", 6),
                serialOnly(5, "nvr-ch2", "1234", 4), serialOnly(6, "nvr-ch2", "1234", 2)};
        assertThat(decide(six).state()).isEqualTo(State.WEAK);
        assertThat(decide(six).full()).isFalse();
        // 5 枚中 2 枚（40%）→ 採る
        assertThat(decide(java.util.Arrays.copyOf(six, 5)).state()).isEqualTo(State.SOLID);
    }

    // ───────── 過去の伝票（大王 2026-11-25「车号＋假名查过去单子补全」）─────────

    private static final YardScaleRules.Detail A = new YardScaleRules.Detail("湘南", "330", "す");
    private static final YardScaleRules.Detail B = new YardScaleRules.Detail("横浜", "100", "あ");
    private static final YardScaleRules.Detail A2 = new YardScaleRules.Detail("相模", "400", "す");

    private static ScaleNow history(List<YardScaleRules.Detail> past, Shot... shots) {
        return YardScaleRules.withHistory(YardScaleRules.decideVoted(List.of(shots), Set.of(), NOW, null), past);
    }

    private static Shot[] kanaOnly() {
        return new Shot[]{detail(1, "1234", null, null, "す", 12), detail(2, "1234", null, null, "す", 10)};
    }

    @Test
    void 番号とかなが揃い_過去の詳細が一通りなら_補った候補にする_SOLID_にはしない() {
        ScaleNow r = history(List.of(A, B, A), kanaOnly());
        assertThat(r.state()).isEqualTo(State.WEAK);
        assertThat(r.full()).isTrue();
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(List.of(r.region(), r.classNo(), r.kana())).containsExactly("湘南", "330", "す");
    }

    @Test
    void 過去の詳細が二通り_無い_かなが決まらない_番号が一枚だけなら補わない() {
        assertThat(history(List.of(A, A2), kanaOnly()).full()).as("二通り").isFalse();
        assertThat(history(List.of(B), kanaOnly()).full()).as("かなが違う").isFalse();
        assertThat(history(List.of(), kanaOnly()).full()).isFalse();
        assertThat(history(List.of(A), serialOnly(1, "nvr-ch2", "1234", 9), serialOnly(2, "nvr-ch2", "1234", 5)).full())
                .as("かなが決まらない").isFalse();
        assertThat(history(List.of(A), detail(1, "1234", null, null, "す", 9)).full()).as("一枚だけ").isFalse();
    }

    @Test
    void カメラの地名や分類と食い違う過去の詳細では補わない_地名で一通りに絞れれば補う() {
        Shot[] regionToo = {detail(1, "1234", "相模", null, "す", 12), detail(2, "1234", "相模", null, "す", 10)};
        assertThat(history(List.of(A), regionToo).full()).isFalse();
        assertThat(history(List.of(A, A2), regionToo).classNo()).isEqualTo("400");
        Shot[] classToo = {detail(1, "1234", null, "400", "す", 12), detail(2, "1234", null, "400", "す", 10)};
        assertThat(history(List.of(A), classToo).full()).isFalse();
        assertThat(history(List.of(A, A2), classToo).region()).isEqualTo("相模");
    }

    @Test
    void 四つとも読めても_その番号の過去の伝票のどれとも違えば_直接は書かない() {
        Shot[] two = {done(1, "nvr-ch2", "1234", 12), done(2, "nvr-ch2", "1234", 10)};
        assertThat(history(List.of(B), two).state()).isEqualTo(State.WEAK);
        assertThat(history(List.of(B), two).region()).as("見えた詳細は候補のまま").isEqualTo("湘南");
        assertThat(history(List.of(B, A), two).state()).isEqualTo(State.SOLID);
        assertThat(history(List.of(), two).state()).as("初めての番号").isEqualTo(State.SOLID);
    }
}
