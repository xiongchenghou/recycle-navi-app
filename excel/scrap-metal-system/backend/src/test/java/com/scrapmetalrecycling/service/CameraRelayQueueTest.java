package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.CameraRelayQueue.Status;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.lang.reflect.Method;
import java.time.Duration;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("監視カメラの中継の列（店外→店内の camera-agent）")
class CameraRelayQueueTest {
    private static final byte[] JPEG = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 1, 2, 3};

    private final ScaleTestClock clock = new ScaleTestClock();
    private final CameraRelayQueue q = new CameraRelayQueue(clock);

    @Test void snapshotRoundTripKeepsTheImageInMemoryOnly() {
        var c = q.issue("SNAPSHOT", 4, null, "admin");
        assertThat(q.take().orElseThrow().status()).isEqualTo(Status.SENT);
        assertThat(q.complete(c.id(), true, "7 bytes", JPEG)).isTrue();
        var s = q.status(c.id()).orElseThrow();
        assertThat(s.status()).isEqualTo(Status.DONE);
        assertThat(s.hasImage()).isTrue();
        assertThat(q.image(c.id())).contains(JPEG);
    }

    @Test void imageIsForgottenAfterKeep() {
        // 「中转但不存」: 5 分を過ぎたら命令ごと・画像ごと忘れる
        var c = q.issue("SNAPSHOT", 4, null, "admin");
        q.take();
        q.complete(c.id(), true, null, JPEG);
        clock.advance(CameraRelayQueue.KEEP);
        assertThat(q.image(c.id())).isPresent();
        clock.advance(Duration.ofMillis(1));
        assertThat(q.image(c.id())).isEmpty();
        assertThat(q.status(c.id())).isEmpty();
    }

    @Test void imageIsForgottenEvenWhenNobodyAsksAgain() throws Exception {
        // 代理が画像を返した後に止まり、誰も見に来なくても、定期の片付けで消える
        var c = q.issue("SNAPSHOT", 4, null, "admin");
        q.take();
        q.complete(c.id(), true, null, JPEG);
        assertThat(q.heldImages()).isEqualTo(1);
        clock.advance(CameraRelayQueue.KEEP.plusMillis(1));
        assertThat(q.heldImages()).isEqualTo(1);   // 要求が無いのでまだ残っている
        q.sweep();
        assertThat(q.heldImages()).isZero();
        var scheduled = CameraRelayQueue.class.getMethod("sweep")
                .getAnnotation(org.springframework.scheduling.annotation.Scheduled.class);
        assertThat(scheduled).as("sweep は定期実行されること").isNotNull();
        assertThat(scheduled.fixedDelay()).isEqualTo(CameraRelayQueue.SWEEP_MS).isLessThanOrEqualTo(30_000);
    }

    @Test void nothingInThisClassWritesToDiskDbOrCloud() {
        // 保存の口を持たないことを型で見る（依存を足したらここが赤くなる）
        assertThat(CameraRelayQueue.class.getDeclaredConstructors())
                .allSatisfy(k -> assertThat(k.getParameterTypes()).allMatch(t -> t == java.time.Clock.class));
        assertThat(Arrays.stream(CameraRelayQueue.class.getDeclaredMethods()).map(Method::getName))
                .noneMatch(n -> n.toLowerCase().contains("save") || n.toLowerCase().contains("persist") || n.toLowerCase().contains("upload"));
    }

    @Test void snapshotWithoutImageIsNotSuccess() {
        var c = q.issue("SNAPSHOT", 2, null, "admin");
        q.take();
        q.complete(c.id(), true, "ok", null);
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.FAILED);
        assertThat(q.image(c.id())).isEmpty();
    }

    @Test void nonJpegIsRejected() {
        var c = q.issue("SNAPSHOT", 2, null, "admin");
        q.take();
        q.complete(c.id(), true, null, "<html>".getBytes());
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.FAILED);
        assertThat(q.image(c.id())).isEmpty();
    }

    @Test void imageOnlyForSnapshot() {
        var c = q.issue("GOTO_PRESET", 4, "1", "admin");
        q.take();
        assertThat(q.complete(c.id(), true, null, JPEG)).isFalse();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.SENT);
        assertThat(q.complete(c.id(), true, "OK", null)).isTrue();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.DONE);
    }

    @Test void waitingAgentGetsTheCommandAtOnce() {
        var work = q.awaitWork();
        assertThat(work.hasResult()).isFalse();
        assertThat(q.agentSeenAt()).isNotNull();
        var c = q.issue("PING", null, null, "admin");
        assertThat(work.hasResult()).isTrue();
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.SENT);
    }

    @Test void noAnswerIsTimeoutAndLateResultIsDropped() {
        var c = q.issue("SNAPSHOT", 4, null, "admin");
        q.take();
        clock.advance(CameraRelayQueue.ANSWER_WITHIN.plusMillis(1));
        assertThat(q.status(c.id()).orElseThrow().status()).isEqualTo(Status.TIMEOUT);
        assertThat(q.complete(c.id(), true, null, JPEG)).isFalse();
        assertThat(q.image(c.id())).isEmpty();
        assertThat(q.issue("PING", null, null, "admin").status()).isEqualTo(Status.PENDING);
    }

    @Test void oneAtATime() {
        q.issue("SNAPSHOT", 4, null, "admin");
        assertThatThrownBy(() -> q.issue("PING", null, null, "admin")).isInstanceOf(CameraRelayQueue.BusyException.class);
    }

    @Test void detailIsCapped() {
        var c = q.issue("READ_CONFIG", 4, "Snap", "admin");
        q.take();
        q.complete(c.id(), true, "x".repeat(10_000), null);
        assertThat(q.status(c.id()).orElseThrow().detail()).hasSize(CameraRelayQueue.MAX_DETAIL);
    }

    @ParameterizedTest
    @CsvSource(value = {
            "SET_CONFIG,4,Snap", "REBOOT,,", "SNAPSHOT,0,", "SNAPSHOT,9,", "SNAPSHOT,,", "SNAPSHOT,4,1",
            "GOTO_PRESET,4,", "GOTO_PRESET,4,0", "GOTO_PRESET,4,17", "GOTO_PRESET,4,1;reboot",
            "SET_PRESET,6,", "SET_PRESET,6,17", "SET_PRESET,6,1;reboot",
            "PTZ_MOVE,2,", "PTZ_MOVE,2,Left", "PTZ_MOVE,2,Left:50", "PTZ_MOVE,2,Left:3001", "PTZ_MOVE,2,Left:99999",
            "PTZ_MOVE,2,SetPreset:200", "PTZ_MOVE,2,left:200", "PTZ_MOVE,2,Left:200&code=SetPreset", "PTZ_MOVE,9,Left:200",
            "READ_CONFIG,4,", "READ_CONFIG,4,UserManager", "READ_CONFIG,4,Network", "PING,,x", ",,"
    }, nullValues = "")
    void onlyTheWhitelistGetsIn(String command, Integer channel, String arg) {
        assertThatThrownBy(() -> q.issue(command, channel, arg, "admin")).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @CsvSource({"PTZ_MOVE,2,Left:100", "PTZ_MOVE,6,ZoomTele:3000", "PTZ_MOVE,2,Up:450", "SET_PRESET,6,1", "SET_PRESET,2,16"})
    void ptzTuningCommandsGetIn(String command, Integer channel, String arg) {
        // 大王 11-28: 2・6 号の向きを遠隔で調べて預置点へ保存する
        assertThat(q.issue(command, channel, arg, "admin").status()).isEqualTo(Status.PENDING);
    }

    @Test void imageCapStaysUnderNginxAndAbove4k() {
        // nginx の client_max_body_size 10M（DEPLOY.md）より下でないと、理由の読める 413 より先に nginx が切る
        assertThat(CameraRelayQueue.MAX_IMAGE_BYTES).isLessThan(10 * 1024 * 1024).isGreaterThan(3 * 1024 * 1024);
    }

    @Test void whitelistHasNoWriteCommand() {
        assertThat(CameraRelayQueue.COMMANDS).containsExactlyInAnyOrder("SNAPSHOT", "GOTO_PRESET", "PTZ_MOVE", "SET_PRESET", "READ_CONFIG", "PING");
        assertThat(CameraRelayQueue.CONFIG_NAMES).containsExactlyInAnyOrder("Snap", "Encode");
    }

    @Test void plateLookIsNotOneOfTheAdminCommands() {
        assertThatThrownBy(() -> q.issue(CameraRelayQueue.LOOK, 2, null, "admin")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void plateLookAndAdminCommandsDoNotBlockEachOther() {
        q.issue("SNAPSHOT", 4, null, "admin");
        var look = q.issueLook("op");
        assertThat(look.command()).isEqualTo("PLATE_LOOK");
        assertThat(look.channel()).isNull();
        clock.advance(Duration.ofSeconds(1));
        assertThat(q.take().orElseThrow().command()).isEqualTo("SNAPSHOT");
        q.complete(q.status(look.id()).map(x -> look.id()).orElseThrow(), true, "2,6", null);
        assertThat(q.status(look.id()).orElseThrow().status()).as("まだ取られていない命令の結果は受けない").isEqualTo(Status.PENDING);
        assertThat(q.take().orElseThrow().id()).isEqualTo(look.id());
        assertThat(q.complete(look.id(), true, "2,6", null)).isTrue();
        assertThat(q.status(look.id()).orElseThrow().detail()).isEqualTo("2,6");
    }

    @Test void runningPlateLookDoesNotMakeAnAdminCommandBusy() {
        q.issueLook("op");
        assertThat(q.issue("PING", null, null, "admin").status()).isEqualTo(Status.PENDING);
        assertThatThrownBy(() -> q.issue("PING", null, null, "admin")).isInstanceOf(CameraRelayQueue.BusyException.class);
    }

    @Test void aNewPlateLookReplacesOneTheAgentHasNotTaken() {
        var first = q.issueLook("op");
        var second = q.issueLook("op");
        assertThat(q.status(first.id()).orElseThrow().status()).isEqualTo(Status.TIMEOUT);
        assertThat(q.take().orElseThrow().id()).isEqualTo(second.id());
        q.issueLook("op");
        assertThat(q.status(second.id()).orElseThrow().status()).as("撮り始めた物は取り消さない").isEqualTo(Status.SENT);
    }

    @Test void plateLookWakesTheWaitingAgent() {
        var waiting = q.awaitWork();
        assertThat(waiting.hasResult()).isFalse();
        var look = q.issueLook("op");
        assertThat(((CameraRelayQueue.AgentWork) ((org.springframework.http.ResponseEntity<?>) waiting.getResult()).getBody())
                .command().id()).isEqualTo(look.id());
    }
}
