package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("OCR 熟練モード: 熟客の判定（大王 2026-10-28 草稿 v10）")
class CounterVoiceFamiliarServiceTest {

    private static final LocalDateTime T = LocalDateTime.of(2026, 10, 30, 10, 0);
    private static final CounterVoiceFamiliarService.Settings DEFAULT =
            new CounterVoiceFamiliarService.Settings(true, 60, 3, 90, null, null);

    private static CounterVoiceFamiliarService.Visit self(int daysAgo) {
        return CounterVoiceFamiliarService.visit("COMPLETED", null, "{}", T.minusDays(daysAgo), false, false);
    }

    @Test
    @DisplayName("自分で 3 回済ませ、最後が詰まっていなければ黙る（AUTO）")
    void threeSelfServedVisitsMute() {
        var t = CounterVoiceFamiliarService.tally(List.of(self(1), self(5), self(9)));
        assertThat(t.visits()).isEqualTo(3);
        assertThat(t.lastStuck()).isFalse();
        var d = CounterVoiceFamiliarService.decide(DEFAULT, null, t, T);
        assertThat(d.muted()).isTrue();
        assertThat(d.source()).isEqualTo("AUTO");
    }

    @Test
    @DisplayName("2 回では言う")
    void twoVisitsStillPlay() {
        var t = CounterVoiceFamiliarService.tally(List.of(self(1), self(5)));
        assertThat(CounterVoiceFamiliarService.decide(DEFAULT, null, t, T).muted()).isFalse();
    }

    @Test
    @DisplayName("店員の代輸・係員の放行・iPad 不可は回数に入れず、最後なら詰まり扱い")
    void assistedVisitsDoNotCount() {
        var operator = CounterVoiceFamiliarService.visit("COMPLETED", null, "{\"idExitRoute\":\"OPERATOR_INPUT\"}", T, false, false);
        var waiver = CounterVoiceFamiliarService.visit("COMPLETED", null, "{\"contactWaiver\":{\"phone\":true}}", T, false, false);
        var bypass = CounterVoiceFamiliarService.visit("COMPLETED", null, "{\"ipadBypass\":true}", T, false, false);
        for (var assisted : List.of(operator, waiver, bypass)) {
            assertThat(assisted.selfServed()).isFalse();
            var t = CounterVoiceFamiliarService.tally(List.of(assisted, self(2), self(3), self(4)));
            assertThat(t.visits()).isEqualTo(3);
            assertThat(t.lastStuck()).isTrue();
            assertThat(CounterVoiceFamiliarService.decide(DEFAULT, null, t, T).muted()).isFalse();
        }
    }

    @Test
    @DisplayName("最後の受付で係員を呼んだ・拦截・長い停留・期限切れ・強制終了なら言う")
    void lastStuckPlays() {
        var help = CounterVoiceFamiliarService.visit("COMPLETED", null, "{}", T, true, false);
        var ux = CounterVoiceFamiliarService.visit("COMPLETED", null, "{}", T, false, true);
        var expired = CounterVoiceFamiliarService.visit("EXPIRED", null, "{}", T, false, false);
        var forced = CounterVoiceFamiliarService.visit("CANCELLED", "FORCE_RELEASE:x", "{}", T, false, false);
        for (var last : List.of(help, ux, expired, forced)) {
            var t = CounterVoiceFamiliarService.tally(List.of(last, self(2), self(3), self(4)));
            assertThat(t.lastStuck()).isTrue();
            assertThat(CounterVoiceFamiliarService.decide(DEFAULT, null, t, T).muted()).isFalse();
        }
    }

    @Test
    @DisplayName("PC が普通に取り消した受付は数えない（客の詰まりとは限らない）")
    void ordinaryCancelIgnored() {
        assertThat(CounterVoiceFamiliarService.visit("CANCELLED", "PC", "{}", T, false, false)).isNull();
        assertThat(CounterVoiceFamiliarService.visit("IN_PROGRESS", null, "{}", T, false, false)).isNull();
    }

    @Test
    @DisplayName("固定は自動より強い: 来たばかりでも ALWAYS_MUTE は黙る・熟客でも ALWAYS_PLAY は言う")
    void overrideWins() {
        var none = CounterVoiceFamiliarService.tally(List.of());
        var mute = new CounterVoiceFamiliarService.Override("ALWAYS_MUTE", "PC", T, "a");
        assertThat(CounterVoiceFamiliarService.decide(DEFAULT, mute, none, T))
                .isEqualTo(new CounterVoiceFamiliarService.Decision(true, "PC"));
        var many = CounterVoiceFamiliarService.tally(List.of(self(1), self(2), self(3), self(4)));
        var play = new CounterVoiceFamiliarService.Override("ALWAYS_PLAY", "BULK", T, "a");
        assertThat(CounterVoiceFamiliarService.decide(DEFAULT, play, many, T))
                .isEqualTo(new CounterVoiceFamiliarService.Decision(false, "BULK"));
    }

    @Test
    @DisplayName("門槛は設定に従う（1 回でも熟客にできる）")
    void thresholdFromSettings() {
        var one = new CounterVoiceFamiliarService.Settings(true, 60, 1, 90, null, null);
        assertThat(CounterVoiceFamiliarService.decide(one, null, CounterVoiceFamiliarService.tally(List.of(self(1))), T).muted()).isTrue();
    }

    @Test
    @DisplayName("display の担当者 id を読む・壊れた JSON は数えるが印は無しとみる")
    void contactIdAndBrokenJson() {
        ObjectNode d = new ObjectMapper().createObjectNode();
        assertThat(CounterVoiceFamiliarService.contactIdOf(d)).isNull();
        d.putObject("contact").put("id", 42);
        assertThat(CounterVoiceFamiliarService.contactIdOf(d)).isEqualTo(42L);
        var broken = CounterVoiceFamiliarService.visit("COMPLETED", null, "{not json", T, false, false);
        assertThat(broken.selfServed()).isTrue();
    }

    @Test
    @DisplayName("PC の「iPad が使えない」（印はオブジェクト・IPAD_UNAVAILABLE で取消）は最後なら詰まり・回数には入れない")
    void ipadUnavailableCancelCountsAsStuck() {
        var bypass = CounterVoiceFamiliarService.visit("CANCELLED", "IPAD_UNAVAILABLE",
                "{\"ipadBypass\":{\"by\":\"架空\",\"at\":\"2026-10-30T10:00\",\"reason\":\"BROKEN\"}}", T, false, false);
        assertThat(bypass).isNotNull();
        assertThat(bypass.completed()).isFalse();
        var t = CounterVoiceFamiliarService.tally(List.of(bypass, self(2), self(3), self(4)));
        assertThat(t.visits()).isEqualTo(3);
        assertThat(t.lastStuck()).isTrue();
        assertThat(CounterVoiceFamiliarService.decide(DEFAULT, null, t, T).muted()).isFalse();
        var stamped = CounterVoiceFamiliarService.visit("COMPLETED", null, "{\"ipadBypass\":{\"by\":\"架空\"}}", T, false, false);
        assertThat(stamped.selfServed()).isFalse();
        assertThat(stamped.stuck()).isTrue();
    }

    @Test
    @DisplayName("最後の来店から idle_days 日あいたら通常へ戻す（草稿 v10「来店が 90 日あいたら」）・固定は日数に関わらず効く")
    void idleDaysReturnToNormal() {
        var shortIdle = new CounterVoiceFamiliarService.Settings(true, 120, 3, 30, null, null);
        var t = CounterVoiceFamiliarService.tally(List.of(self(31), self(40), self(50)));
        assertThat(CounterVoiceFamiliarService.decide(shortIdle, null, t, T).muted()).isFalse();
        var fresh = CounterVoiceFamiliarService.tally(List.of(self(29), self(40), self(50)));
        assertThat(CounterVoiceFamiliarService.decide(shortIdle, null, fresh, T).muted()).isTrue();
        var mute = new CounterVoiceFamiliarService.Override("ALWAYS_MUTE", "PC", T, "架空");
        assertThat(CounterVoiceFamiliarService.decide(shortIdle, mute, t, T).muted()).isTrue();
        assertThat(CounterVoiceFamiliarService.decide(shortIdle, null, CounterVoiceFamiliarService.tally(List.of()), T).muted()).isFalse();
    }

    @Test
    @DisplayName("一覧の検索: 氏名・会社名の部分一致、または受付で使った車号の前方一致（全角数字も可）")
    void searchByNameOrPlate() {
        String[] name = {"見本 一郎", "見本運輸"};
        var plates = List.of("1234", "88");
        assertThat(CounterVoiceFamiliarService.matches("", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("一郎", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("運輸", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("1234", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("12", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("１２３４", name, plates)).isTrue();
        assertThat(CounterVoiceFamiliarService.matches("34", name, plates)).isFalse();
        assertThat(CounterVoiceFamiliarService.matches("5678", name, plates)).isFalse();
        assertThat(CounterVoiceFamiliarService.matches("1234", name, List.of())).isFalse();
    }

    @Test
    @DisplayName("印はいま挂かっている人のものだけ通す（顧客が替わる・担当者が替わる・外れる）")
    void stampMatchesCurrentPerson() throws Exception {
        var m = new ObjectMapper();
        String cust = "{\"voiceFamiliar\":{\"muted\":true,\"personKind\":\"CUSTOMER\",\"personId\":7}}";
        assertThat(CounterVoiceFamiliarService.forCurrentPerson(cust, 7L)).isEqualTo(cust);
        assertThat(m.readTree(CounterVoiceFamiliarService.forCurrentPerson(cust, 8L)).has("voiceFamiliar")).isFalse();
        assertThat(m.readTree(CounterVoiceFamiliarService.forCurrentPerson(cust, null)).has("voiceFamiliar")).isFalse();
        String custWithContact = "{\"contact\":{\"id\":3},\"voiceFamiliar\":{\"personKind\":\"CUSTOMER\",\"personId\":7}}";
        assertThat(m.readTree(CounterVoiceFamiliarService.forCurrentPerson(custWithContact, 7L)).has("voiceFamiliar")).isFalse();
        String contact = "{\"contact\":{\"id\":3},\"voiceFamiliar\":{\"personKind\":\"CONTACT\",\"personId\":3}}";
        assertThat(CounterVoiceFamiliarService.forCurrentPerson(contact, 50L)).isEqualTo(contact);
        String otherContact = "{\"contact\":{\"id\":4},\"voiceFamiliar\":{\"personKind\":\"CONTACT\",\"personId\":3}}";
        assertThat(m.readTree(CounterVoiceFamiliarService.forCurrentPerson(otherContact, 50L)).has("voiceFamiliar")).isFalse();
        assertThat(CounterVoiceFamiliarService.forCurrentPerson("{\"mode\":\"PURCHASE\"}", 7L)).isEqualTo("{\"mode\":\"PURCHASE\"}");
        assertThat(CounterVoiceFamiliarService.forCurrentPerson(null, 7L)).isNull();
    }

    @Test
    @DisplayName("🔴 認めない人の「今回だけ黙る」（大王 2026-11-08）は人に結ばないので、客が替わっても受付の間は外さない")
    void onceStampSurvivesPersonChange() {
        String once = "{\"voiceFamiliar\":{\"muted\":true,\"source\":\"ONCE\"}}";
        assertThat(CounterVoiceFamiliarService.forCurrentPerson(once, 7L)).isEqualTo(once);
        assertThat(CounterVoiceFamiliarService.forCurrentPerson(once, null)).isEqualTo(once);
    }
}
