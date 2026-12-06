package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.YardSerialVote.Kind;
import com.scrapmetalrecycling.util.YardSerialVote.Result;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** 連写の一連番号の決め方。車番は偽。 */
class YardSerialVoteTest {

    private static Result vote(List<String> clean, String... partials) {
        return YardSerialVote.decide(clean, Arrays.stream(partials).map(YardSerialVote::partial).toList());
    }

    private static Result agreed(String s) {
        return new Result(Kind.AGREED, s);
    }

    @Test
    void 欠けた読みは_三桁読めて一桁だけ欠けた物だけ票になる() {
        assertThat(YardSerialVote.partial("?234")).isEqualTo("?234");
        assertThat(YardSerialVote.partial("12-3?")).isEqualTo("123?");
        assertThat(YardSerialVote.partial("１２－？４")).isEqualTo("12?4");
        for (String no : new String[]{"12??", "1234", "?23", "?2345", "・?34", "0?34", "12a?", "", "????"}) {
            assertThat(YardSerialVote.partial(no)).as(no).isNull();
        }
        assertThat(YardSerialVote.partial(null)).isNull();
    }

    @Test
    void 欠けの無い読みが要る_欠けた読みだけでは番号にしない() {
        assertThat(vote(List.of(), "?234", "1?34", "12?4").kind()).isEqualTo(Kind.NONE);
        assertThat(vote(Arrays.asList(null, "", null)).kind()).isEqualTo(Kind.NONE);
    }

    @Test
    void 一枚だけなら_SINGLE_同じ読みか合う欠けがもう一枚あれば_AGREED() {
        assertThat(vote(List.of("1234"))).isEqualTo(new Result(Kind.SINGLE, "1234"));
        assertThat(vote(List.of("1234", "1234"))).isEqualTo(agreed("1234"));
        assertThat(vote(List.of("1234"), "?234")).isEqualTo(agreed("1234"));
    }

    @Test
    void 合わない欠けた読みは反対の一票() {
        assertThat(vote(List.of("1234"), "?239").kind()).isEqualTo(Kind.AMBIGUOUS);
        assertThat(vote(List.of("1234", "1234"), "?239")).as("賛成 2・反対 1 は 2 倍").isEqualTo(agreed("1234"));
        assertThat(vote(List.of("1234", "1234", "1234"), "?239", "129?").kind()).as("賛成 3・反対 2").isEqualTo(Kind.AMBIGUOUS);
    }

    @Test
    void 別の番号が一枚なら多い方_二枚あれば二台いるので採らない() {
        assertThat(vote(List.of("1234", "5678")).kind()).isEqualTo(Kind.AMBIGUOUS);
        assertThat(vote(List.of("1234", "1234", "5678"))).isEqualTo(agreed("1234"));
        assertThat(vote(List.of("1234", "5678"), "?234")).as("裏づけのある方").isEqualTo(agreed("1234"));
        assertThat(vote(List.of("1234", "1234", "1234", "1234", "1234", "5678", "5678")).kind())
                .as("5 対 2 でも 2 枚そろった別の番号が在れば採らない").isEqualTo(Kind.AMBIGUOUS);
    }

    @Test
    void 一字違いの読みに_欠けた読みが両方へ合うときは_どちらも採らない() {
        // ?234 は 1234 にも 7234 にも合う
        assertThat(vote(List.of("1234", "7234"), "?234").kind()).isEqualTo(Kind.AMBIGUOUS);
        assertThat(vote(List.of("1234", "7234"), "?234", "?234").kind()).isEqualTo(Kind.AMBIGUOUS);
        assertThat(vote(List.of("7234", "1234"), "?234", "?234").kind()).isEqualTo(Kind.AMBIGUOUS);
    }

    @Test
    void 三桁以下の番号へ_欠けた読みは賛成しない() {
        // 「?379」の ? は「・」かもしれない。賛成にも反対にも数えない
        assertThat(vote(List.of("379"), "?379")).isEqualTo(new Result(Kind.SINGLE, "379"));
        assertThat(vote(List.of("379"), "?378").kind()).as("読めた桁が違えば反対").isEqualTo(Kind.AMBIGUOUS);
        assertThat(vote(List.of("79"), "1?79").kind()).as("・の席に数字が読めていれば反対").isEqualTo(Kind.AMBIGUOUS);
    }

    @Test
    void 保存の形は往復し_知らない形は読まない() {
        assertThat(YardSerialVote.toObservation("?234")).isEqualTo("{\"partial\":\"?234\"}");
        assertThat(YardSerialVote.fromObservation("{\"partial\":\"?234\"}")).isEqualTo("?234");
        assertThat(YardSerialVote.toObservation(null)).isNull();
        for (String no : new String[]{null, "", "{}", "{\"partial\":\"1234\"}", "{\"partial\":\"??34\"}", "{\"serial\":\"?234\"}"}) {
            assertThat(YardSerialVote.fromObservation(no)).as(String.valueOf(no)).isNull();
        }
    }

    @Test
    void 外した番号に合う欠けた読みは_その車の物() {
        assertThat(YardSerialVote.belongsTo("?234", Set.of("1234"))).isTrue();
        assertThat(YardSerialVote.belongsTo("?234", Set.of("1235"))).isFalse();
        assertThat(YardSerialVote.belongsTo(null, Set.of("1234"))).isFalse();
        assertThat(YardSerialVote.belongsTo("?234", null)).isFalse();
    }
}
