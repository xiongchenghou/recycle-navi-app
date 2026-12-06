package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static com.scrapmetalrecycling.service.PriceNotifyConsentService.*;
import static org.assertj.core.api.Assertions.assertThat;

/** 裁定 306〔仮番〕第③便: 価格のお知らせのカードを誰に出すか（純関数の全部の枝）と番号の扱い。 */
@DisplayName("306③: 価格のお知らせの同意カードの判断")
class PriceNotifyConsentDecideTest {
    static final LocalDateTime NOW = LocalDateTime.of(2026, 11, 23, 10, 0);
    static final Long CUSTOMER = 42L;

    /** 既定は「聞いてよい常連」: 個人・買取・携帯あり・未回答・初めて・3 日売っている */
    private static String d(boolean sale, boolean test, Long customer, boolean asked, String status,
                            boolean corporate, boolean split, boolean mobile, LocalDateTime last, int days) {
        return decide(sale, test, customer, asked, status, corporate, split, mobile, last, days, NOW);
    }

    private static String regular(String status, LocalDateTime last, int days) {
        return d(false, false, CUSTOMER, false, status, false, false, true, last, days);
    }

    @Test @DisplayName("常連（9-01 から 3 日以上）・未回答・携帯あり → カードを出す")
    void asksRegular() {
        assertThat(regular(null, null, 3)).isEqualTo(ASK);
        assertThat(regular(NONE, null, 10)).isEqualTo(ASK);
    }

    @Test @DisplayName("🔴 売った日が 2 日以下は聞かない（常連だけ）")
    void notRegular() {
        assertThat(regular(null, null, 2)).isNull();
        assertThat(regular(null, null, 0)).isNull();
    }

    @Test @DisplayName("販売・テストの受付・客の付いていない受付には出さない（受取中の札も出さない）")
    void saleTestNoCustomer() {
        assertThat(d(true, false, CUSTOMER, false, null, false, false, true, null, 9)).isNull();
        assertThat(d(false, true, CUSTOMER, false, null, false, false, true, null, 9)).isNull();
        assertThat(d(false, false, null, false, null, false, false, true, null, 9)).isNull();
        assertThat(d(true, false, CUSTOMER, false, ON, false, false, true, null, 9)).isNull();
    }

    @Test @DisplayName("🔴 法人・拆単・携帯の無い受付には出さない")
    void corporateSplitNoMobile() {
        assertThat(d(false, false, CUSTOMER, false, null, true, false, true, null, 9)).isNull();
        assertThat(d(false, false, CUSTOMER, false, null, false, true, true, null, 9)).isNull();
        assertThat(d(false, false, CUSTOMER, false, null, false, false, false, null, 9)).isNull();
    }

    @Test @DisplayName("🔴 30 日以内に聞いた客には聞かない（30 日ちょうどで聞く）")
    void thirtyDays() {
        assertThat(regular(NONE, NOW.minusDays(29), 9)).isNull();
        assertThat(regular(NONE, NOW.minusDays(30), 9)).isEqualTo(ASK);
    }

    @Test @DisplayName("🔴 断った客（iPad の OFF・PC の止める）には二度と自動で聞かない（何年経っても）")
    void refusedNeverAgain() {
        assertThat(regular(OFF, null, 99)).isNull();
        assertThat(regular(OFF, NOW.minusDays(1000), 99)).isNull();
    }

    @Test @DisplayName("店員の「次回もう一度聞く」は常連・30 日の条件を問わず次の受付で聞く（携帯・個人は要る）")
    void reask() {
        assertThat(regular(REASK, NOW.minusDays(1), 0)).isEqualTo(ASK);
        assertThat(d(false, false, CUSTOMER, false, REASK, false, false, false, null, 9)).isNull();
        assertThat(d(false, false, CUSTOMER, false, REASK, true, false, true, null, 9)).isNull();
    }

    @Test @DisplayName("受け取っている客はカードを出さず、見出しの札だけ（携帯の有無・拆単は問わない）")
    void chipForOn() {
        assertThat(regular(ON, null, 0)).isEqualTo(CHIP);
        assertThat(d(false, false, CUSTOMER, false, ON, false, true, false, null, 0)).isEqualTo(CHIP);
    }

    @Test @DisplayName("🔴 この受付で一度聞いたら最後までカード（ON にした・OFF にした・30 日の刻みが入った後でも入れ替わらない＝裁定 111）")
    void stickyInSession() {
        assertThat(d(false, false, CUSTOMER, true, ON, false, false, true, NOW, 0)).isEqualTo(ASK);
        assertThat(d(false, false, CUSTOMER, true, OFF, false, false, true, NOW, 0)).isEqualTo(ASK);
        assertThat(d(false, false, CUSTOMER, true, NONE, false, false, true, NOW, 0)).isEqualTo(ASK);
    }

    @Test @DisplayName("携帯の番号だけ（070/080/090/060 の 11 桁・区切り・全角は見ない）。固定電話・桁違いは携帯ではない")
    void mobile() {
        assertThat(isMobile("090-1234-0123")).isTrue();
        assertThat(isMobile("０８０１２３４５６７８")).isTrue();
        assertThat(isMobile("07012345678")).isTrue();
        assertThat(isMobile("060-1234-5678")).isTrue();
        assertThat(isMobile("03-1234-5678")).isFalse();
        assertThat(isMobile("0120-123-456")).isFalse();
        assertThat(isMobile("090-1234-567")).isFalse();
        assertThat(isMobile("")).isFalse();
        assertThat(isMobile(null)).isFalse();
    }

    @Test @DisplayName("送り先は伏せ字（頭 3 桁と末尾 4 桁だけ）・携帯でなければ出さない")
    void mask() {
        assertThat(maskPhone("090-1234-0123")).isEqualTo("090-****-0123");
        assertThat(maskPhone("08011112222")).isEqualTo("080-****-2222");
        assertThat(maskPhone("03-1234-5678")).isNull();
    }
}
