package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.ScaleCommandQueue.Status;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("風袋引／ゼロの命令の列")
class ScaleCommandQueueTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleCommandQueue q = new ScaleCommandQueue(clock);

    @Test void issueTakeComplete() {
        var c = q.issue("small", "T", "op");
        assertThat(c.status()).isEqualTo(Status.PENDING);
        var sent = q.take("small").orElseThrow();
        assertThat(sent.status()).isEqualTo(Status.SENT);
        assertThat(q.take("small")).isEmpty();
        assertThat(q.complete(c.id(), true, null)).isTrue();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.DONE);
    }

    @Test void waitingAgentGetsTheCommandAtOnce() {
        var work = q.awaitWork("small");
        assertThat(work.hasResult()).isFalse();
        var c = q.issue("small", "Z", "op");
        assertThat(work.hasResult()).isTrue();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.SENT);
    }

    @Test void noAnswerWithinThreeSecondsIsTimeout() {
        var c = q.issue("small", "T", "op");
        q.take("small");
        clock.advance(Duration.ofSeconds(3));
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.SENT);
        clock.advance(Duration.ofMillis(1));
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.TIMEOUT);
        // 遅れて来た結果は捨てる（画面は赤字を出している）
        assertThat(q.complete(c.id(), true, null)).isFalse();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.TIMEOUT);
        // 時間切れの後は押し直せる
        assertThat(q.issue("small", "T", "op").status()).isEqualTo(Status.PENDING);
    }

    @Test void oneAtATimePerScale() {
        q.issue("small", "T", "op");
        assertThatThrownBy(() -> q.issue("small", "Z", "op")).isInstanceOf(ScaleCommandQueue.BusyException.class);
        assertThat(q.issue("truck", "Z", "op").status()).isEqualTo(Status.PENDING);
    }

    @Test void failedResultIsKept() {
        var c = q.issue("small", "T", "op");
        q.take("small");
        q.complete(c.id(), false, "コマンド未設定");
        var s = q.status(c.id()).orElseThrow();
        assertThat(s.status()).isEqualTo(Status.FAILED);
        assertThat(s.detail()).isEqualTo("コマンド未設定");
    }

    @Test void agentOnlyGetsItsOwnScale() {
        q.issue("truck", "T", "op");
        assertThat(q.take("small")).isEmpty();
    }

    @Test void unknownCommandRejected() {
        assertThatThrownBy(() -> q.issue("small", "X", "op")).isInstanceOf(IllegalArgumentException.class);
    }
}
