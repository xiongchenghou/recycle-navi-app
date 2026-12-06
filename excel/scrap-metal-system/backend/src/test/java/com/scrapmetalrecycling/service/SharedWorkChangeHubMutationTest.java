package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

/** 変化の合図（{@link SharedWorkChangeHub}）で、変異を入れても緑のままだった所（11-18 変異第 3 弾 m12）。 */
class SharedWorkChangeHubMutationTest {
    private final SharedWorkChangeHub hub = new SharedWorkChangeHub();

    @Test void 番号を持っていない相手は変わったと見なす() {
        assertThat(hub.changedSince(null)).isTrue();
        assertThat(hub.changedSince(hub.token())).isFalse();
    }

    /** 同じ起動で今より先の番号（再起動を跨いだ偶然の一致など）は待たせず、全部読み直させる。 */
    @Test void 今より先の番号は即答で全部読み直し() {
        String ahead = hub.token().replaceFirst(":\\d+$", ":99");
        var r = hub.await(ahead);
        assertThat(r.hasResult()).isTrue();
        @SuppressWarnings("unchecked")
        var reply = ((org.springframework.http.ResponseEntity<SharedWorkChangeHub.WaitReply>) r.getResult()).getBody();
        assertThat(reply.changes()).isNull();
        assertThat(reply.token()).isEqualTo(hub.token());
    }

    /** 覚えている 1024 件ちょうどまでは「どの作業が変わったか」を返す。1 件でも越えたら全部読み直し。 */
    @Test void 覚えている件数ちょうどまでは変わった作業を返す() {
        String start = hub.token();
        UUID work = UUID.randomUUID();
        for (int i = 0; i < SharedWorkChangeHub.REMEMBERED; i++) hub.afterCommit(work);
        assertThat(hub.timeoutReply(start, null).changes()).containsExactly(work.toString());
        hub.afterCommit(work);
        assertThat(hub.timeoutReply(start, null).changes()).isNull();
    }

    /** 25 秒の時間切れの間に変化があれば、空ではなくその作業を返す（空を返すと PC が次の 25 秒まで古いまま）。 */
    @Test void 時間切れでも間に変わった作業は返す() {
        String start = hub.token();
        UUID work = UUID.randomUUID();
        hub.afterCommit(work);
        assertThat(hub.timeoutReply(start, null).changes()).isEqualTo(List.of(work.toString()));
        // 対照: 何も変わっていなければ空の一覧
        assertThat(hub.timeoutReply(hub.token(), null).changes()).isEmpty();
    }
}
