package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Candidate;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Decision;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Outcome;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.SlipFacts;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;
import java.util.function.UnaryOperator;

import static org.assertj.core.api.Assertions.assertThat;

/** 履歴の印刷前に署名を結ぶ判断（大王 2026-11-10「A」: ちょうど 1 件のときだけ結ぶ・裁定 252〔仮番〕）。 */
class HistoryPrintSignatureLinkTest {

    private static final SlipFacts SLIP = new SlipFacts(102801L, false, false, false);

    private static Candidate ok(UUID id) {
        return new Candidate(id, true, false, false, false, false, true, false, false);
    }

    /** 0=署名あり 1=取消 2=売り 3=別来店者 4=取引資料 5=認人済み 6=不一致 7=他の伝票に結ばれ済み */
    private static Candidate with(UnaryOperator<boolean[]> f) {
        boolean[] b = {true, false, false, false, false, true, false, false};
        b = f.apply(b);
        return new Candidate(UUID.randomUUID(), b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]);
    }

    // ── 伝票側の止め ──

    @Test
    void 作廃の伝票には結ばない() {
        Decision d = HistoryPrintSignatureLink.decide(new SlipFacts(1L, true, false, false), List.of(ok(UUID.randomUUID())));
        assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(d.skipReason()).isEqualTo("VOIDED");
    }

    @Test
    void 強制印刷の伝票には結ばない() {
        Decision d = HistoryPrintSignatureLink.decide(new SlipFacts(1L, false, true, false), List.of(ok(UUID.randomUUID())));
        assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(d.skipReason()).isEqualTo("FORCED_PRINT");
    }

    @Test
    void 既に結ばれた伝票は触らない() {
        Decision d = HistoryPrintSignatureLink.decide(new SlipFacts(1L, false, false, true), List.of(ok(UUID.randomUUID())));
        assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(d.skipReason()).isEqualTo("ALREADY_LINKED");
    }

    @Test
    void 伝票idが無ければ結ばない() {
        assertThat(HistoryPrintSignatureLink.slipSkipReason(new SlipFacts(null, false, false, false))).isEqualTo("NO_SLIP");
        assertThat(HistoryPrintSignatureLink.slipSkipReason(null)).isEqualTo("NO_SLIP");
        assertThat(HistoryPrintSignatureLink.decide(null, List.of(ok(UUID.randomUUID()))).outcome()).isEqualTo(Outcome.SKIP);
    }

    // ── 受付側 ──

    @Test
    void 正常な受付は結んでよい() {
        assertThat(HistoryPrintSignatureLink.eligible(ok(UUID.randomUUID()))).isTrue();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(ok(UUID.randomUUID()))).isTrue();
    }

    @Test
    void 署名なし_取消_売り_他伝票済み_idなしは件数に数えない() {
        assertThat(HistoryPrintSignatureLink.signedUnlinked(with(b -> { b[0] = false; return b; }))).as("署名なし").isFalse();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(with(b -> { b[1] = true; return b; }))).as("取消").isFalse();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(with(b -> { b[2] = true; return b; }))).as("売り").isFalse();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(with(b -> { b[7] = true; return b; }))).as("他の伝票に結ばれ済み").isFalse();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(new Candidate(null, true, false, false, false, false, true, false, false)))
                .as("id なし").isFalse();
        assertThat(HistoryPrintSignatureLink.signedUnlinked(null)).isFalse();
    }

    @Test
    void 別来店者_取引資料_認人未決_不一致は件数には数えるが結ばない() {
        List<Candidate> excluded = List.of(
                with(b -> { b[3] = true; return b; }),
                with(b -> { b[4] = true; return b; }),
                with(b -> { b[5] = false; return b; }),
                with(b -> { b[6] = true; return b; }));
        for (Candidate c : excluded) {
            assertThat(HistoryPrintSignatureLink.signedUnlinked(c)).as("件数に数える %s", c).isTrue();
            assertThat(HistoryPrintSignatureLink.eligible(c)).as("結ばない %s", c).isFalse();
            Decision d = HistoryPrintSignatureLink.decide(SLIP, List.of(c));
            assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
            assertThat(d.skipReason()).isEqualTo("EXCLUDED");
            assertThat(d.sessionId()).isNull();
        }
    }

    // ── 件数（大王 A: ちょうど 1 件のときだけ） ──

    @Test
    void 候補が0件なら結ばずに刷る() {
        Decision d = HistoryPrintSignatureLink.decide(SLIP, List.of(with(b -> { b[1] = true; return b; })));
        assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(d.skipReason()).isEqualTo("NO_CANDIDATE");
        assertThat(d.signedCount()).isZero();
        assertThat(HistoryPrintSignatureLink.decide(SLIP, null).skipReason()).isEqualTo("NO_CANDIDATE");
        assertThat(HistoryPrintSignatureLink.decide(SLIP, List.of()).skipReason()).isEqualTo("NO_CANDIDATE");
    }

    @Test
    void ちょうど1件なら結ぶ_数えない受付が混ざっていても() {
        UUID id = UUID.randomUUID();
        Decision d = HistoryPrintSignatureLink.decide(SLIP, List.of(
                with(b -> { b[1] = true; return b; }), ok(id), with(b -> { b[7] = true; return b; })));
        assertThat(d.outcome()).isEqualTo(Outcome.LINK);
        assertThat(d.sessionId()).isEqualTo(id);
        assertThat(d.skipReason()).isNull();
    }

    @Test
    void 候補が2件以上は結ばず件数を返す() {
        Decision two = HistoryPrintSignatureLink.decide(SLIP, List.of(ok(UUID.randomUUID()), ok(UUID.randomUUID())));
        assertThat(two.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(two.skipReason()).isEqualTo("AMBIGUOUS");
        assertThat(two.signedCount()).isEqualTo(2);
        assertThat(two.sessionId()).isNull();
        Decision three = HistoryPrintSignatureLink.decide(SLIP,
                List.of(ok(UUID.randomUUID()), ok(UUID.randomUUID()), ok(UUID.randomUUID())));
        assertThat(three.signedCount()).isEqualTo(3);
    }

    @Test
    void 結べる1件と対象外の1件が並んだら結ばない_迷ったら結ばない() {
        Decision d = HistoryPrintSignatureLink.decide(SLIP, List.of(ok(UUID.randomUUID()), with(b -> { b[3] = true; return b; })));
        assertThat(d.outcome()).isEqualTo(Outcome.SKIP);
        assertThat(d.skipReason()).isEqualTo("AMBIGUOUS");
        assertThat(d.signedCount()).isEqualTo(2);
    }
}
