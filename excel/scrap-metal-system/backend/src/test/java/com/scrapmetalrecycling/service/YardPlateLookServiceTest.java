package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.YardPlateLookService.Look;
import com.scrapmetalrecycling.service.YardPlateLookService.State;
import com.scrapmetalrecycling.service.YardPlateReader.RawPlate;
import com.scrapmetalrecycling.util.YardPlateCrop;
import com.scrapmetalrecycling.util.YardScaleRules;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.junit.jupiter.api.extension.ExtendWith;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.RejectedExecutionException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 番号・地名は全部架空。 */
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("「看车牌」の 1 回（メモリだけ・止めない）")
class YardPlateLookServiceTest {
    private static final byte[] JPEG = jpeg();

    private final ScaleTestClock clock = new ScaleTestClock();
    private final CameraRelayQueue relay = new CameraRelayQueue(clock);
    private final YardPlateHistory history = mock(YardPlateHistory.class);
    private final Deque<Object> answers = new ArrayDeque<>();
    private final List<Runnable> queued = new ArrayList<>();
    private int calls;
    /** 読み手へ渡った絵（全景か切り抜きか） */
    private final List<byte[]> seen = new ArrayList<>();
    private boolean configured = true;
    private boolean hold;
    private boolean rejected;

    private final YardPlateReader reader = new YardPlateReader() {
        @Override public boolean isConfigured() { return configured; }
        @Override public String modelId() { return "fake"; }
        @Override public Optional<RawPlate> read(byte[] b, String mime) {
            calls++;
            seen.add(b);
            Object a = answers.poll();
            if (a instanceof RuntimeException e) throw e;
            return Optional.ofNullable((RawPlate) a);
        }
    };

    private YardPlateLookService service(boolean enabled, int cap) {
        return new YardPlateLookService(relay, reader, history, r -> {
            if (rejected) throw new RejectedExecutionException();
            if (hold) queued.add(r); else r.run();
        }, enabled, cap, clock);
    }

    private final YardPlateLookService s = service(true, 100);

    private static byte[] jpeg() {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(400, 300, BufferedImage.TYPE_INT_RGB), "jpg", out);
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static RawPlate full(String serial) {
        return new RawPlate("clear", "湘南", "330", "す", serial, null, 0.4, 0.4, 0.6, 0.6, "truck");
    }

    private static RawPlate kana(String serial) { return RawPlate.withoutBox("partial", null, null, "す", serial, null); }

    /** 番号とかなだけ・枠あり（全景で地名・分類番号の字が潰れた形） */
    private static RawPlate boxed(String serial) {
        return new RawPlate("partial", null, null, "す", serial, null, 0.4, 0.4, 0.6, 0.6, "truck");
    }

    private static BufferedImage decode(byte[] b) {
        try {
            return ImageIO.read(new java.io.ByteArrayInputStream(b));
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** かなと番号・枠あり（区画で地名・分類番号が潰れた形） */
    private static RawPlate kanaBoxed(String serial) {
        return new RawPlate("partial", null, null, "す", serial, null, 0.4, 0.4, 0.6, 0.6, "truck");
    }

    private static RawPlate nothing() { return RawPlate.withoutBox("none", null, null, null, null, null); }

    /** 代理が繋がっている */
    private void agentOnline() {
        relay.awaitWork().setResult(null);
    }

    /** 押す → 代理が受ける → 通道「2,6」を答える */
    private UUID begin(YardPlateLookService svc) {
        agentOnline();
        UUID id = svc.start(null, "op").orElseThrow().id();
        assertThat(relay.take().orElseThrow().id()).isEqualTo(id);
        assertThat(relay.complete(id, true, "2,6", null)).isTrue();
        return id;
    }

    private Look look(UUID id) { return s.look(id).orElseThrow(); }

    // 撮る通道を後端から渡す（大王 2026-11-30「必须后台静默操作」＝事務所 PC の設定を触らない）
    @Test
    void 通道の設定は命令の引数で代理へ渡す_無ければ引数なし() {
        agentOnline();
        s.start(null, "op");
        assertThat(relay.take().orElseThrow().arg()).as("未設定＝代理の CAMERA_LOOK").isNull();
        YardPlateLookService set = service(true, 100);
        set.lookCameras(" 2:0,0.1,1,0.9 ; 7:0,0.25,1,0.75 ");
        CameraRelayQueue.Command first = relay.take().orElse(null);
        assertThat(first).as("前の 1 件は取り終えている").isNull();
        agentOnline();
        set.start(null, "op").orElseThrow();
        assertThat(relay.take().orElseThrow().arg()).isEqualTo("2:0,0.1,1,0.9;7:0,0.25,1,0.75");
    }

    @Test
    void 撮る間隔は後端から渡せる_空なら代理の既定_形が悪ければ渡さない() {
        YardPlateLookService g = service(true, 100);
        assertThat(g.lookArg()).as("何も無ければ代理に任せる").isNull();
        g.lookGap("0.5");
        assertThat(g.lookArg()).isEqualTo("gap=0.5");
        g.lookCameras("2:0,0.1,1,0.9;7:0,0.25,1,0.75");
        assertThat(g.lookArg()).isEqualTo("2:0,0.1,1,0.9;7:0,0.25,1,0.75;gap=0.5");
        g.lookGap("1.50");
        assertThat(g.lookArg()).endsWith(";gap=1.5");
        for (String bad : new String[] {"0.1", "5.1", "x", "-1", "NaN"}) {
            assertThat(YardPlateLookService.normalizeLookGap(bad)).as(bad).isNull();
        }
        assertThat(YardPlateLookService.normalizeLookGap("5")).isEqualTo("gap=5");
        g.lookGap("");
        assertThat(g.lookArg()).isEqualTo("2:0,0.1,1,0.9;7:0,0.25,1,0.75");
        agentOnline();
        g.lookGap("0.5");
        g.start(null, "op");
        assertThat(relay.take().orElseThrow().arg()).as("命令の引数に載る").endsWith(";gap=0.5");
    }

    @Test
    void 形の悪い通道の設定は使わない(CapturedOutput out) {
        for (String bad : new String[] {"9:0,0,1,1", "2:0,0,1", "2:0,0,1,1;2:0,0,1,1", "2:0,0,1,1;6:0,0,1,1;7:0,0,1,1", "2", "x;y",
                "2:0,0,2,1", "2:0,0,0,1", "2:0.3,0.4,0.7,0.8", "2:0,0.1,1,0.9;7:0,0.25,1,0.01"}) {
            assertThat(YardPlateLookService.normalizeLookCameras(bad)).as(bad).isNull();
        }
        assertThat(YardPlateLookService.normalizeLookCameras("")).isNull();
        assertThat(YardPlateLookService.normalizeLookCameras("2:0,0.1,1,0.9")).isEqualTo("2:0,0.1,1,0.9");
        assertThat(YardPlateLookService.normalizeLookCameras("2:0.234,0.046,0.443,0.954")).as("x+w≤1・y+h≤1 ちょうど").isNotNull();
        s.lookCameras("2:0,0,1");
        assertThat(out.getOut()).contains("app.yard.look.cameras ignored");
        agentOnline();
        s.start(null, "op").orElseThrow();
        assertThat(relay.take().orElseThrow().arg()).isNull();
    }

    @Test
    void 開関が切_鍵が無いなら始めない() {
        agentOnline();
        assertThat(service(false, 100).start(null, "op")).isEmpty();
        assertThat(service(false, 100).enabled()).isFalse();
        configured = false;
        assertThat(s.start(null, "op")).isEmpty();
        assertThat(s.enabled()).isFalse();
        assertThat(relay.take()).as("命令も出さない").isEmpty();
    }

    @Test
    void 代理が来ていない_四十秒より前から来ていないなら_すぐ繋がっていないと言う() {
        assertThat(s.start(null, "op").orElseThrow().state()).isEqualTo(State.OFFLINE);
        agentOnline();
        clock.advance(YardPlateLookService.AGENT_ALIVE);
        assertThat(s.start(null, "op").orElseThrow().state()).isEqualTo(State.READING);
        s.stop(s.start(null, "op").orElseThrow().id());
        clock.advance(Duration.ofMillis(1));
        Look off = s.start(null, "op").orElseThrow();
        assertThat(off.state()).isEqualTo(State.OFFLINE);
        assertThat(look(off.id()).state()).as("聞き直しても同じ").isEqualTo(State.OFFLINE);
    }

    @Test
    void 主の二枚で揃ったら_そこで終わり_代理にはもう要らないと返す() {
        UUID id = begin(s);
        answers.add(full("12-34"));
        answers.add(full("12-34"));
        assertThat(s.frame(id, 2, JPEG)).isTrue();
        assertThat(look(id).state()).isEqualTo(State.READING);
        assertThat(look(id).plateNo()).as("途中の答えも見える").isEqualTo("1234");
        s.frame(id, 2, JPEG);
        Look r = look(id);
        assertThat(r.state()).isEqualTo(State.FULL);
        assertThat(List.of(r.plateNo(), r.region(), r.classNo(), r.kana())).containsExactly("1234", "湘南", "330", "す");
        assertThat(s.frame(id, 2, JPEG)).isFalse();
        assertThat(s.frame(id, 6, JPEG)).isFalse();
        assertThat(calls).as("終わった後は読まない").isEqualTo(2);
    }

    @Test
    void 二台とも撮り終え_読み終えてから_答えを決める() {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        assertThat(look(id).state()).isEqualTo(State.READING);
        s.end(id, 2, null);
        assertThat(look(id).state()).as("6 号がまだ").isEqualTo(State.READING);
        hold = true;
        answers.add(nothing());
        s.frame(id, 6, JPEG);
        s.end(id, 6, null);
        assertThat(look(id).state()).as("読んでいる最中").isEqualTo(State.READING);
        queued.forEach(Runnable::run);
        assertThat(look(id).state()).isEqualTo(State.PART);
        assertThat(look(id).kana()).isEqualTo("す");
        assertThat(look(id).region()).isNull();
    }

    @Test
    void 過去の伝票で補う_自分の伝票は除く_同じ番号は一度だけ聞く() {
        when(history.details(eq("1234"), any(), eq(77L))).thenReturn(List.of(new YardScaleRules.Detail("湘南", "330", "す")));
        agentOnline();
        UUID id = s.start(77L, "op").orElseThrow().id();
        relay.take();
        relay.complete(id, true, "2,6", null);
        answers.add(kana("12-34"));
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        assertThat(look(id).region()).isEqualTo("湘南");
        assertThat(look(id).fromHistory()).isTrue();
        assertThat(look(id).state()).as("補った答えでは終えない").isEqualTo(State.READING);
        s.end(id, 2, null);
        s.end(id, 6, null);
        assertThat(look(id).state()).isEqualTo(State.FULL);
        verify(history, times(1)).details(anyString(), any(), any());
    }

    @Test
    void 代理が十秒取りに来ない_断った_撮れなかったら_繋がっていない() {
        agentOnline();
        UUID untaken = s.start(null, "op").orElseThrow().id();
        clock.advance(YardPlateLookService.TAKE_WITHIN);
        assertThat(look(untaken).state()).isEqualTo(State.READING);
        clock.advance(Duration.ofMillis(1));
        assertThat(look(untaken).state()).isEqualTo(State.OFFLINE);

        agentOnline();
        UUID refused = s.start(null, "op").orElseThrow().id();
        relay.take();
        relay.take();
        relay.complete(refused, false, "CAMERA_LOOK が未設定です", null);
        assertThat(look(refused).state()).isEqualTo(State.OFFLINE);

        UUID failed = begin(s);
        s.end(failed, 2, "HTTP 503");
        s.end(failed, 6, "HTTP 503");
        assertThat(look(failed).state()).isEqualTo(State.OFFLINE);
    }

    @Test
    void 代理の答えの形が違えば_繋がっていない() {
        for (String detail : new String[]{"", "2,6,7", "0,2", "9", "2;6", "ok"}) {
            agentOnline();
            UUID id = s.start(null, "op").orElseThrow().id();
            relay.take();
            relay.complete(id, true, detail, null);
            assertThat(look(id).state()).as(detail).isEqualTo(State.OFFLINE);
        }
        UUID one = begin(s);
        assertThat(look(one).cameras()).extracting(YardPlateLookService.CameraView::channel).containsExactly(2, 6);
        assertThat(look(one).cameras()).extracting(YardPlateLookService.CameraView::primary).containsExactly(true, false);
    }

    @Test
    void 写ったが読めなければ_なし_片方が撮れなくても続ける() {
        UUID id = begin(s);
        answers.add(nothing());
        s.frame(id, 6, JPEG);
        s.end(id, 2, "HTTP 503");
        s.end(id, 6, null);
        assertThat(look(id).state()).isEqualTo(State.NONE);
        assertThat(s.image(id, 6)).as("写りは見せられる").contains(JPEG);
        assertThat(s.image(id, 2)).isEmpty();
    }

    @Test
    void 三十秒で必ず終わる_読み手が失敗しても固まらない() {
        UUID id = begin(s);
        answers.add(new IllegalStateException("boom"));
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.DEADLINE);
        assertThat(look(id).state()).as("主は 1 枚しか読めず番号も無い＝早く答える条件に届かない").isEqualTo(State.READING);
        clock.advance(Duration.ofMillis(1));
        assertThat(look(id).state()).isEqualTo(State.NONE);
        // 見に来なくても定期で終わる
        UUID other = begin(s);
        clock.advance(YardPlateLookService.DEADLINE.plusMillis(1));
        s.sweep();
        assertThat(s.stop(other)).as("もう終わっている").isFalse();
    }

    @Test
    void 読み手が空を返しても_列が満杯でも_終わる() {
        UUID id = begin(s);
        s.frame(id, 2, JPEG);
        rejected = true;
        assertThat(s.frame(id, 6, JPEG)).isTrue();
        s.end(id, 2, null);
        s.end(id, 6, null);
        assertThat(look(id).state()).isEqualTo(State.NONE);
    }

    @Test
    void 二台が違えば_主を答えに補助の番号も出す() {
        UUID id = begin(s);
        answers.add(full("56-78"));
        answers.add(full("56-78"));
        s.frame(id, 6, JPEG);
        s.frame(id, 6, JPEG);
        // 主の 2 号が黙っている間は 6 号の答え…で終わってしまわない
        assertThat(look(id).state()).isEqualTo(State.READING);
        answers.add(full("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        s.end(id, 2, null);
        s.end(id, 6, null);
        Look r = look(id);
        assertThat(r.state()).isEqualTo(State.SPLIT);
        assertThat(r.plateNo()).isEqualTo("1234");
        assertThat(r.other()).isEqualTo("5678");
        assertThat(r.cameras()).extracting(YardPlateLookService.CameraView::plateNo).containsExactly("1234", "5678");
    }

    @Test
    void 補助だけで揃ったら_主が撮り終えた所で終わる() {
        UUID id = begin(s);
        answers.add(full("56-78"));
        answers.add(full("56-78"));
        s.frame(id, 6, JPEG);
        s.frame(id, 6, JPEG);
        assertThat(look(id).state()).isEqualTo(State.READING);
        s.end(id, 2, "HTTP 503");
        assertThat(look(id).state()).as("6 号はまだ終わりと言っていない").isEqualTo(State.FULL);
        assertThat(look(id).plateNo()).isEqualTo("5678");
    }

    @Test
    void 走っている間に押しても_撮るのは一回() {
        UUID id = begin(s);
        assertThat(s.start(null, "other").orElseThrow().id()).isEqualTo(id);
        s.stop(id);
        assertThat(s.start(null, "other").orElseThrow().id()).isNotEqualTo(id);
    }

    @Test
    void 止めたら_もう受けない_読まない_答えも変わらない() {
        UUID id = begin(s);
        hold = true;
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(s.stop(id)).isTrue();
        queued.forEach(Runnable::run);
        assertThat(calls).isZero();
        assertThat(s.frame(id, 2, JPEG)).isFalse();
        assertThat(look(id).state()).isEqualTo(State.STOPPED);
        assertThat(look(id).plateNo()).isNull();
        assertThat(s.stop(id)).isFalse();
        assertThat(s.stop(UUID.randomUUID())).isFalse();
    }

    @Test
    void 通道ごとの枚数_通道の数_画像の形を守る() {
        UUID id = begin(s);
        for (int i = 1; i < YardPlateLookService.MAX_FRAMES_PER_CHANNEL; i++) assertThat(s.frame(id, 2, JPEG)).as("%d", i).isTrue();
        assertThat(s.frame(id, 2, JPEG)).as("最後の 1 枚は受けて、もう要らないと返す").isFalse();
        assertThat(s.frame(id, 2, JPEG)).isFalse();
        int expected = YardPlateLookService.MAX_FRAMES_PER_CHANNEL;   // 何も写らない写りは 1 回だけ（分块読みは廃止・2026-12-16）
        assertThat(calls).isEqualTo(expected);
        assertThat(s.frame(id, 7, JPEG)).as("答えに無い通道").isFalse();
        assertThat(s.frame(id, 6, "<html>".getBytes())).isFalse();
        assertThat(s.frame(id, 6, null)).isFalse();
        byte[] big = java.util.Arrays.copyOf(JPEG, YardPlateLookService.MAX_FRAME_BYTES + 1);
        assertThat(s.frame(id, 6, big)).isFalse();
        assertThat(s.frame(UUID.randomUUID(), 2, JPEG)).isFalse();
        s.end(id, 6, null);
        assertThat(s.frame(id, 6, JPEG)).as("終わったと言った通道").isFalse();
        assertThat(s.end(UUID.randomUUID(), 2, null)).isFalse();
        assertThat(calls).isEqualTo(expected);
    }

    @Test
    void 一日の上限に達したら読まない_次からは上限と言う() {
        YardPlateLookService capped = service(true, 2);
        UUID id = begin(capped);
        answers.add(nothing());
        answers.add(nothing());
        capped.frame(id, 2, JPEG);
        capped.frame(id, 2, JPEG);
        assertThat(capped.frame(id, 2, JPEG)).isFalse();
        capped.end(id, 6, null);
        assertThat(calls).isEqualTo(2);
        assertThat(capped.look(id).orElseThrow().state()).isEqualTo(State.NONE);
        assertThat(capped.start(null, "op").orElseThrow().state()).isEqualTo(State.LIMIT);
        assertThat(relay.take()).as("撮らせない").isEmpty();
    }

    @Test
    void 呼ばなかった読みは上限に数えない() {
        YardPlateLookService capped = service(true, 1);
        UUID id = begin(capped);
        hold = true;
        capped.frame(id, 2, JPEG);
        capped.stop(id);
        queued.forEach(Runnable::run);
        assertThat(capped.start(null, "op").orElseThrow().state()).isEqualTo(State.READING);
    }

    @Test
    void 読めた絵は切り抜きを_版を上げて見せる_前より悪い絵で上書きしない() {
        UUID id = begin(s);
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        assertThat(look(id).cameras().get(0).image()).isEqualTo(1);
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        byte[] crop = s.image(id, 2).orElseThrow();
        assertThat(crop).isNotEqualTo(JPEG);
        int v = look(id).cameras().get(0).image();
        assertThat(v).isGreaterThan(1);
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        assertThat(s.image(id, 2)).contains(crop);
        assertThat(look(id).cameras().get(0).image()).isEqualTo(v);
        answers.add(new RawPlate("partial", null, null, null, "1?-34", null, 0.35, 0.35, 0.6, 0.6, "truck"));
        s.frame(id, 2, JPEG);
        assertThat(s.image(id, 2)).as("枠は在るが番号の一部だけの絵（四要素より悪い）で上書きしない").contains(crop);
        assertThat(look(id).cameras().get(0).image()).isEqualTo(v);
    }

    @Test
    void 五分で忘れる() {
        UUID id = begin(s);
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.KEEP);
        assertThat(s.look(id)).isPresent();
        clock.advance(Duration.ofMillis(1));
        assertThat(s.heldSessions()).isEqualTo(1);
        s.sweep();
        assertThat(s.heldSessions()).isZero();
        assertThat(s.look(id)).isEmpty();
        assertThat(s.image(id, 2)).isEmpty();
    }

    @Test
    void 五分を秒単位で越えても忘れる() {
        UUID id = begin(s);
        clock.advance(YardPlateLookService.KEEP.plusSeconds(1));
        s.sweep();
        assertThat(s.look(id)).isEmpty();
    }

    @Test
    void ログに車牌を書かない(CapturedOutput out) {
        UUID id = begin(s);
        answers.add(full("98-76"));
        answers.add(full("98-76"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        assertThat(look(id).plateNo()).isEqualTo("9876");
        assertThat(out.getAll()).contains("yard plate look id=" + id).doesNotContain("9876").doesNotContain("98-76").doesNotContain("湘南");
    }

    // ───── 上秤の先読み（大王 2026-12-01 問答卡「上秤就后台先读，按钮瞬间出（推荐）」） ─────

    /** 日の上限は人の分（PREFETCH_RESERVE）より多く */
    private final YardPlateLookService pf = service(true, 1000);

    /** 秤に載った → 黙って撮り始める → 代理が受ける */
    private UUID prefetched(YardPlateLookService svc) {
        agentOnline();
        assertThat(svc.prefetch()).isTrue();
        UUID id = relay.take().orElseThrow().id();
        assertThat(relay.complete(id, true, "2,6", null)).isTrue();
        return id;
    }

    private void readFull(UUID id) {
        answers.add(full("12-34"));
        answers.add(full("12-34"));
        pf.frame(id, 2, JPEG);
        pf.frame(id, 2, JPEG);
        assertThat(pf.look(id).orElseThrow().state()).isEqualTo(State.FULL);
    }

    @Test
    void 先読みが読めていれば_押しても撮らずにそれをすぐ返す() {
        UUID id = prefetched(pf);
        readFull(id);
        int before = calls;
        Look got = pf.start(null, "op").orElseThrow();
        assertThat(got.id()).isEqualTo(id);
        assertThat(got.state()).isEqualTo(State.FULL);
        assertThat(got.plateNo()).isEqualTo("1234");
        assertThat(relay.take()).as("代理へ新しい命令を出さない").isEmpty();
        assertThat(calls).as("読み直さない").isEqualTo(before);
        assertThat(pf.start(null, "op").orElseThrow().id()).as("閉じて押し直しても同じ車の答え").isEqualTo(id);
    }

    @Test
    void 先読みの途中に押したら_その回に乗る() {
        UUID id = prefetched(pf);
        Look got = pf.start(null, "op").orElseThrow();
        assertThat(got.id()).isEqualTo(id);
        assertThat(got.state()).isEqualTo(State.READING);
        assertThat(relay.take()).isEmpty();
    }

    @Test
    void 再看一次は先読みを使わず撮り直す() {
        UUID id = prefetched(pf);
        readFull(id);
        agentOnline();
        UUID again = pf.start(null, "op", true).orElseThrow().id();
        assertThat(again).isNotEqualTo(id);
        assertThat(relay.take().orElseThrow().id()).isEqualTo(again);
    }

    @Test
    void 既存の伝票から押したら先読みを使わない_過去の伝票の除き方が違う() {
        UUID id = prefetched(pf);
        readFull(id);
        agentOnline();
        UUID mine = pf.start(77L, "op").orElseThrow().id();
        assertThat(mine).isNotEqualTo(id);
        assertThat(relay.take().orElseThrow().id()).isEqualTo(mine);
    }

    @Test
    void 再看一次の後に閉じて押し直したら_古い先読みではなく撮り直しの答え() {
        UUID id = prefetched(pf);
        readFull(id);
        agentOnline();
        UUID again = pf.start(null, "op", true).orElseThrow().id();
        assertThat(relay.complete(relay.take().orElseThrow().id(), true, "2,6", null)).isTrue();
        assertThat(pf.start(null, "op").orElseThrow().id()).as("撮り直しの途中でも古い答えへ戻らない").isEqualTo(again);
        readFull(again);
        int before = calls;
        assertThat(pf.start(null, "op").orElseThrow().id()).as("直した答えを渡す").isEqualTo(again);
        assertThat(relay.take()).isEmpty();
        assertThat(calls).isEqualTo(before);
        pf.clearPrefetch();
        agentOnline();
        assertThat(pf.start(null, "op").orElseThrow().id()).as("降りたら直した答えも捨てる").isNotIn(id, again);
    }

    @Test
    void 再看一次の答えも降りたら渡さず_次の車は撮る_読んでいる途中の人の回は止めない() {
        // A 審 RETURN の再現: 軽い車で「再看一次」→ 降りた → 次の車が載る → 押すと前の車の番号が出ていた
        agentOnline();
        UUID light = pf.start(null, "op", true).orElseThrow().id();
        assertThat(relay.complete(relay.take().orElseThrow().id(), true, "2,6", null)).isTrue();
        pf.clearPrefetch();
        assertThat(pf.look(light).orElseThrow().state()).as("人が開いている小窓は読み続ける").isEqualTo(State.READING);
        readFull(light);
        agentOnline();
        assertThat(pf.prefetch()).as("次の車は撮る").isTrue();
        UUID next = relay.take().orElseThrow().id();
        assertThat(pf.start(null, "op").orElseThrow().id()).as("前の車の答えを出さない").isEqualTo(next);
    }

    @Test
    void 書きかけ伝票の再看一次も_古い先読みを渡さなくなる() {
        UUID id = prefetched(pf);
        readFull(id);
        agentOnline();
        UUID mine = pf.start(77L, "op", true).orElseThrow().id();
        assertThat(relay.complete(relay.take().orElseThrow().id(), true, "2,6", null)).isTrue();
        readFull(mine);
        agentOnline();
        UUID next = pf.start(null, "op").orElseThrow().id();
        assertThat(next).as("古い先読みも書きかけ伝票の回も渡さず撮る").isNotIn(id, mine);
    }

    @Test
    void 書きかけ伝票は読んでいる途中の先読みに乗らない_止めて自分で撮る() {
        UUID id = prefetched(pf);
        agentOnline();
        UUID mine = pf.start(77L, "op").orElseThrow().id();
        assertThat(mine).isNotEqualTo(id);
        assertThat(pf.look(id).orElseThrow().state()).isEqualTo(State.STOPPED);
        assertThat(relay.take().orElseThrow().id()).isEqualTo(mine);
        assertThat(pf.start(77L, "op").orElseThrow().id()).as("自分の回には乗る").isEqualTo(mine);
    }

    @Test
    void 車が降りたら先読みは渡さない_次の車に前の車の番号を出さない() {
        UUID id = prefetched(pf);
        readFull(id);
        pf.clearPrefetch();
        agentOnline();
        UUID next = pf.start(null, "op").orElseThrow().id();
        assertThat(next).isNotEqualTo(id);
        assertThat(relay.take().orElseThrow().id()).isEqualTo(next);
    }

    @Test
    void 読んでいる途中で降りたら止める() {
        UUID id = prefetched(pf);
        pf.clearPrefetch();
        assertThat(pf.look(id).orElseThrow().state()).isEqualTo(State.STOPPED);
        assertThat(pf.frame(id, 2, JPEG)).as("代理にもう要らないと返す").isFalse();
    }

    @Test
    void 写っていなかった先読みもすぐ渡す_再看一次なら撮り直す() {
        // 大王 2026-12-04「读不到也要迅速知道」: 押してから 13 秒撮り直して同じ「没看到」を言わない
        UUID id = prefetched(pf);
        answers.add(nothing());
        pf.frame(id, 2, JPEG);
        pf.end(id, 2, null);
        pf.end(id, 6, null);
        assertThat(pf.look(id).orElseThrow().state()).isEqualTo(State.NONE);
        agentOnline();
        Look now = pf.start(null, "op").orElseThrow();
        assertThat(now.id()).as("撮らずにすぐ").isEqualTo(id);
        assertThat(now.state()).isEqualTo(State.NONE);
        UUID again = pf.start(null, "op", true).orElseThrow().id();
        assertThat(again).isNotEqualTo(id);
        assertThat(relay.take().orElseThrow().id()).isEqualTo(again);
    }

    @Test
    void 載ったまま長く待っても先読みは残る_上限を過ぎたら撮り直す() {
        UUID id = prefetched(pf);
        readFull(id);
        clock.advance(YardPlateLookService.KEEP.plusMinutes(1));
        agentOnline();
        assertThat(pf.start(null, "op").orElseThrow().id()).as("普通の回なら忘れている時間").isEqualTo(id);
        assertThat(pf.image(id, 2)).isPresent();
        clock.advance(YardPlateLookService.PREFETCH_KEEP);
        agentOnline();
        assertThat(pf.start(null, "op").orElseThrow().id()).isNotEqualTo(id);
    }

    @Test
    void 先読みは一度だけ_人の回が走っている間は撮らない() {
        prefetched(pf);
        assertThat(pf.prefetch()).as("もう先読みがある").isFalse();
        YardPlateLookService other = service(true, 1000);
        agentOnline();
        other.start(null, "op");
        relay.take();
        assertThat(other.prefetch()).as("人が押した回が走っている").isFalse();
    }

    @Test
    void 開関が切なら_代理が居て上限に余裕があっても先読みは撮らない() {
        YardPlateLookService off = service(false, 1000);
        agentOnline();
        assertThat(off.prefetch()).isFalse();
        assertThat(relay.take()).as("代理へ命令を出さない（issueLook しない）").isEmpty();
        assertThat(off.start(null, "op")).as("押しても何も出ない").isEmpty();
    }

    @Test
    void 人が押す分の上限は先読みに使わせない_代理が居なければ撮らない() {
        YardPlateLookService tight = service(true, YardPlateLookService.PREFETCH_RESERVE);
        agentOnline();
        assertThat(tight.prefetch()).isFalse();
        assertThat(relay.take()).isEmpty();
        clock.advance(YardPlateLookService.AGENT_ALIVE.plusSeconds(1));
        assertThat(service(true, 1000).prefetch()).as("代理が居ない").isFalse();
        assertThat(service(false, 1000).prefetch()).as("開関が切").isFalse();
    }

    // ───── 早く答える（大王 2026-12-04「不管如何都需要你瞬间做完」・本番 12-03 は 12〜14 秒） ─────

    @Test
    void 主を2枚読んだら七秒で答える_残りの写りは待たない() {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minusMillis(1));
        assertThat(look(id).state()).isEqualTo(State.READING);
        clock.advance(Duration.ofMillis(1));
        assertThat(look(id).state()).isEqualTo(State.PART);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(s.frame(id, 2, JPEG)).as("代理にもう要らないと返す").isFalse();
    }

    @Test
    void 主の1枚で番号が出ていれば七秒で答える() {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK);
        assertThat(look(id).state()).isEqualTo(State.PART);
    }

    @Test
    void 七秒でも主がまだ何も読めていなければ待つ() {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        s.frame(id, 6, JPEG);   // 補助だけ
        answers.add(nothing());
        s.frame(id, 2, JPEG);   // 主は 1 枚・写っていない
        clock.advance(YardPlateLookService.QUICK);
        assertThat(look(id).state()).isEqualTo(State.READING);
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        assertThat(look(id).state()).as("主を 2 枚読んだ").isEqualTo(State.PART);
    }

    // ───── 原寸で読み直す（大王 2026-12-04「主要是让系统能看得清楚车牌」） ─────

    @Test
    void 全景で字が欠けたら枠のまわりを原寸で切ってもう1回読む_良いほうを1票にする() {
        UUID id = begin(s);
        answers.add(boxed("12-3?"));   // 全景では 1 桁も潰れている
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        assertThat(seen.get(0)).isSameAs(JPEG);
        BufferedImage cut = decode(seen.get(1));
        // 400×300 の枠 0.4〜0.6 に余白（枠の 0.8／1.5 倍）= 横 0.24〜0.76・縦 0.10〜0.90 を縮めずに
        assertThat(cut.getWidth()).as("原寸のまま（縮めない）").isEqualTo(208);
        assertThat(cut.getHeight()).isEqualTo(240);
        Look l = look(id);
        assertThat(l.plateNo()).as("切り抜きの読みが答え").isEqualTo("1234");
        assertThat(l.single()).as("同じ写りを 2 票に数えない").isTrue();
    }

    @Test
    void 枠は出たが番号が2桁以下しか読めない全景も原寸で読み直す() {
        // Codex 査読 #1917: 番号が投票の門（3 桁）に届かない写りこそ読み直しが要る
        UUID id = begin(s);
        answers.add(boxed("1?-??"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).as("全景＋切り抜き").isEqualTo(2);
        assertThat(seen.get(1)).isNotSameAs(JPEG);
        assertThat(look(id).plateNo()).isEqualTo("1234");
    }

    @Test
    void 切り抜きで枠が出ていれば番号が潰れていても全景へ戻らない() {
        UUID id = begin(s);
        answers.add(boxed("1?-??"));
        answers.add(boxed("1?-??"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        answers.add(boxed("12-34"));   // 次の写り: 切り抜きだけ
        s.frame(id, 2, JPEG);
        assertThat(calls).as("枠を覚えて切り抜き 1 回").isEqualTo(3);
        assertThat(seen.get(2)).isNotSameAs(JPEG);
    }

    @Test
    void 枠が分かった通道は次の写りから切り抜きだけを読む() {
        UUID id = begin(s);
        answers.add(boxed("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).as("2 枚目は 1 回だけ").isEqualTo(3);
        assertThat(seen.get(2)).isNotSameAs(JPEG);
        assertThat(look(id).state()).as("主 2 枚が四要素で揃った").isIn(State.READING, State.FULL);
        assertThat(look(id).single()).isFalse();
    }

    @Test
    void 切り抜きに写っていなければ全景へ戻る_3回目は読まない() {
        UUID id = begin(s);
        answers.add(boxed("12-34"));
        answers.add(nothing());   // 切り抜きは写っていない（枠がずれた）
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        assertThat(look(id).plateNo()).as("全景の読みが残る").isEqualTo("1234");
        answers.add(nothing());   // 次の写り: 切り抜き
        answers.add(boxed("12-34"));   // 全景へ戻る
        s.frame(id, 2, JPEG);
        assertThat(calls).as("切り抜き＋全景の 2 回で止める").isEqualTo(4);
        assertThat(seen.get(3)).isSameAs(JPEG);
    }

    @Test
    void 覚えた枠の切り抜きで番号が潰れていても枠が出ていれば全景を読まない() {
        // A 審 #1917 変異①: 「戻る」条件を番号の有無に戻すと全景をもう 1 回払う
        UUID id = begin(s);
        answers.add(boxed("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        answers.add(boxed("1?-??"));   // 次の写り: 切り抜きは枠だけ
        s.frame(id, 2, JPEG);
        assertThat(calls).as("切り抜き 1 回で止める").isEqualTo(3);
        answers.add(full("12-34"));   // その次も切り抜きから
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(4);
        assertThat(seen.get(3)).as("枠は覚えたまま").isNotSameAs(JPEG);
    }

    @Test
    void 切り抜きにも全景にも写っていなければ枠を忘れて次は全景から読む() {
        // A 審 #1917 変異③: 枠を忘れないと、車が出た後も外れた切り抜き＋全景の 2 回を毎回払う
        UUID id = begin(s);
        answers.add(boxed("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        answers.add(nothing());   // 切り抜き
        answers.add(nothing());   // 全景（枠も無い）
        s.frame(id, 2, JPEG);
        assertThat(calls).as("切り抜き＋全景").isEqualTo(4);
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        assertThat(calls).as("全景 1 回だけ").isEqualTo(5);
        assertThat(seen.get(4)).as("切り抜きではなく全景").isSameAs(JPEG);
    }

    // ───── AI は写っていないとき 0,0,0,0 の枠を返す（本番 12-08〜12-15・大王 2026-12-16「修毛病」）─────

    /** 頼んだ null ではなく幅も高さも 0 の枠 */
    private static RawPlate zero() {
        return new RawPlate("none", null, null, null, null, null, 0.0, 0.0, 0.0, 0.0, null);
    }

    @Test
    void 幅の無い枠は写っていない扱い_覚えた枠を外れたら全景へ戻る(CapturedOutput out) {
        UUID id = begin(s);
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        answers.add(zero());             // 覚えた枠の切り抜き: 車が動いた
        answers.add(full("12-34"));      // 全景で見つけ直す
        s.frame(id, 2, JPEG);
        assertThat(calls).as("切り抜きが 0 の枠なら全景を読む").isEqualTo(3);
        assertThat(seen.get(2)).isSameAs(JPEG);
        assertThat(look(id).single()).as("2 枚で揃った").isFalse();
        answers.add(zero());
        s.frame(id, 6, JPEG);
        assertThat(out.getAll()).as("位置として残さない").doesNotContain("spot=0.00,0.00,0.00,0.00");
    }

    // ───── いつもの所を先に読む（大王 2026-12-16 問答卡「记住位置＋修毛病（推荐）」）─────

    /** 窓は主（2）だけ。横 0.2〜0.7・縦 0.3〜0.9 */
    private UUID beginWithUsual() {
        s.usualSpots("2:0.2,0.3,0.7,0.9");
        return begin(s);
    }

    @Test
    void 一枚目はいつもの所だけを原寸で読み_次の写りはその枠から読む(CapturedOutput out) {
        UUID id = beginWithUsual();
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).as("1 回だけ").isEqualTo(1);
        BufferedImage cut = decode(seen.get(0));
        assertThat(cut.getWidth()).as("原寸のまま 400×0.5").isBetween(199, 202);
        assertThat(cut.getHeight()).as("300×0.6").isBetween(179, 182);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        // 窓の中の 0.4〜0.6 ＝ 全景の 横 0.40〜0.50・縦 0.54〜0.66
        assertThat(out.getAll()).contains("channel=2 spot=0.40,0.54,0.50,0.66 rank=5 path=usual");
        answers.add(nothing());
        s.frame(id, 6, JPEG);
        assertThat(seen.get(1)).as("窓を知らない通道は全景").isSameAs(JPEG);
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(3);
        assertThat(decode(seen.get(2)).getWidth()).as("全景へ直した枠のまわり 0.32〜0.58").isBetween(103, 106);
    }

    @Test
    void 二枚目が来ていれば_いつもの所で外れても読み足さない_二枚目は全景(CapturedOutput out) {
        UUID id = beginWithUsual();
        hold = true;
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        answers.add(zero());
        answers.add(full("12-34"));
        queued.forEach(Runnable::run);
        assertThat(calls).as("写り 2 枚＝読み 2 回（今までと同じ数）").isEqualTo(2);
        assertThat(seen.get(0)).isNotSameAs(JPEG);
        assertThat(seen.get(1)).isSameAs(JPEG);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(out.getAll()).contains("channel=2 usual=miss");
    }

    @Test
    void 二枚目がまだ来ていなければ_外れた写りの全景を自分で読む() {
        UUID id = beginWithUsual();
        answers.add(zero());
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        assertThat(seen.get(1)).isSameAs(JPEG);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(look(id).single()).as("1 枚の写りは 1 票").isTrue();
    }

    @Test
    void 窓の縁で切れたナンバーは答えに入れない(CapturedOutput out) {
        UUID id = beginWithUsual();
        hold = true;
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        answers.add(new RawPlate("partial", "湘南", "330", "す", "98-76", null, 0.8, 0.4, 1.0, 0.5, "truck"));   // 右が切れた
        answers.add(full("12-34"));
        queued.forEach(Runnable::run);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(look(id).state()).isNotEqualTo(State.UNSURE);
        assertThat(out.getAll()).contains("channel=2 usual=cut");
    }

    @Test
    void 全景で読めた位置が十件たまれば_覚えた所を先に読む_同じ回は一件() {
        for (int i = 0; i < 10; i++) {
            UUID id = begin(s);
            int from = calls;
            answers.add(full("12-34"));
            s.frame(id, 2, JPEG);
            assertThat(seen.get(from)).as("%d 回目の 1 枚目はまだ全景", i + 1).isSameAs(JPEG);
            answers.add(zero());          // 2 枚目は枠を外れて全景へ戻る＝同じ車がもう 1 回全景で読める
            answers.add(full("12-34"));
            s.frame(id, 2, JPEG);
            assertThat(calls).isEqualTo(from + 3);
            s.stop(id);
        }
        UUID id = begin(s);
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        // 枠は毎回 横 0.4〜0.6 → 窓は余白 0.02 を足した 0.38〜0.62 ＝ 96 画素
        assertThat(decode(seen.get(seen.size() - 1)).getWidth()).isBetween(96, 98);
    }

    // ───── 間に合わない読みは始めない（大王 2026-12-16 問答卡「一起省掉（推荐）」）─────

    @Test
    void 人が待っている回は_答えられて間に合わない写りを読まない_答えは同じ時刻に同じ中身(CapturedOutput out) {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minus(YardPlateLookService.FASTEST_WHOLE));
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).as("ちょうど間に合うなら読む").isEqualTo(2);
        clock.advance(Duration.ofMillis(1));
        assertThat(s.frame(id, 2, JPEG)).isTrue();
        assertThat(calls).as("1 ミリ秒でも間に合わないなら読まない").isEqualTo(2);
        assertThat(look(id).state()).as("早く締めもしない（まだ撮っている）").isEqualTo(State.READING);
        clock.advance(YardPlateLookService.FASTEST_WHOLE);
        assertThat(look(id).state()).isEqualTo(State.PART);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(out.getAll()).contains("skipped=1");
    }

    @Test
    void まだ答えられない回は_遅くても読む() {
        UUID id = begin(s);
        answers.add(kana("12-34"));
        s.frame(id, 6, JPEG);    // 補助だけでは答えない
        answers.add(nothing());
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minusMillis(100));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(3);
        assertThat(look(id).plateNo()).isEqualTo("1234");
    }

    @Test
    void 先読みの回は間に合わない読みを一つだけ残す() {
        YardPlateLookService pf = service(true, 1000);
        agentOnline();
        assertThat(pf.prefetch()).isTrue();
        UUID id = relay.take().orElseThrow().id();
        relay.complete(id, true, "2,6", null);
        answers.add(kana("12-34"));
        pf.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minusMillis(100));
        answers.add(kana("12-34"));
        pf.frame(id, 2, JPEG);
        assertThat(calls).as("誰も聞きに来ない回は、過ぎて最初に読み終えた 1 枚まで答えに入る").isEqualTo(2);
        pf.frame(id, 2, JPEG);
        assertThat(calls).as("2 つ目からは捨てる読み").isEqualTo(2);
    }

    @Test
    void 間に合わない読み直しはせず_全景の読みをすぐ答えに入れる() {
        UUID id = begin(s);
        hold = true;
        s.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minusMillis(500));
        answers.add(boxed("12-34"));
        queued.forEach(Runnable::run);
        assertThat(calls).as("切り抜きの読み直しは始めない").isEqualTo(1);
        assertThat(look(id).plateNo()).as("読めた分は失わない").isEqualTo("1234");
    }

    @Test
    void 読まなかった写りは日の上限に数えない_撮り終えれば締まる() {
        YardPlateLookService capped = service(true, 2);
        UUID id = begin(capped);
        answers.add(kana("12-34"));
        capped.frame(id, 2, JPEG);
        clock.advance(YardPlateLookService.QUICK.minusMillis(100));
        for (int i = 0; i < 3; i++) assertThat(capped.frame(id, 2, JPEG)).as("上限 2 のまま %d", i).isTrue();
        assertThat(calls).isEqualTo(1);
        capped.end(id, 2, null);
        capped.end(id, 6, null);
        assertThat(capped.look(id).orElseThrow().state()).as("7 秒を待たずに締まる").isEqualTo(State.PART);
    }

    @Test
    void 全景で四要素が揃えば読み直さない_枠が無ければ切れない() {
        UUID id = begin(s);
        answers.add(new RawPlate("clear", "湘南", "330", "す", "12-34", null, 0.4, 0.4, 0.6, 0.6, "truck"));
        s.frame(id, 6, JPEG);
        assertThat(calls).isEqualTo(1);
        answers.add(kana("56-78"));   // 枠なし
        s.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
    }

    @Test
    void 読めた枠の位置を通道ごとにログへ出す_字は出さない(CapturedOutput out) {
        UUID id = begin(s);
        answers.add(new RawPlate("clear", "湘南", "330", "す", "12-34", null, 0.4, 0.4, 0.6, 0.6, "truck"));
        s.frame(id, 6, JPEG);
        assertThat(out.getAll()).contains("channel=6 spot=0.40,0.40,0.60,0.60 rank=5 path=whole");
        answers.add(full("12-34"));
        s.frame(id, 6, JPEG);
        assertThat(out.getAll()).as("2 枚目は覚えた枠から読む").contains("channel=6 spot=0.40,0.40,0.60,0.60 rank=5 path=focus");
        assertThat(out.getAll()).doesNotContain("湘南").doesNotContain("12-34").doesNotContain("1234");
    }

    @Test
    void 枠が無ければ位置は出さない() {
        assertThat(YardPlateLookService.spotOf(null)).isNull();
        assertThat(YardPlateLookService.spotOf(new YardPlateLookService.Cam())).isNull();
    }

    @Test
    void 読み直しも日の上限に数える() {
        YardPlateLookService capped = service(true, 2);
        agentOnline();
        UUID id = capped.start(null, "op").orElseThrow().id();
        relay.take();
        relay.complete(id, true, "2,6", null);
        answers.add(boxed("12-34"));
        answers.add(full("12-34"));
        capped.frame(id, 2, JPEG);
        assertThat(calls).isEqualTo(2);
        assertThat(capped.frame(id, 2, JPEG)).as("全景＋読み直しで 2 回＝上限").isFalse();
        assertThat(calls).isEqualTo(2);
    }

    // ───── 大秤の記録へ結ぶ（大王 2026-12-05 問答卡「读出就自动绑（推荐）」・番号は架空） ─────

    private final List<ScalePlateLookBinder.Plate> bound = new ArrayList<>();

    private YardPlateLookService withBinder(YardPlateLookService svc) {
        ScalePlateLookBinder b = mock(ScalePlateLookBinder.class);
        when(b.bind(any(), any())).thenAnswer(inv -> {
            bound.add(inv.getArgument(0));
            return 1;
        });
        svc.scaleBinder(b);
        return svc;
    }

    @Test
    void 人が押して読めたら_その答えを大秤の記録へ結ぶ_F8() {
        withBinder(s);
        UUID id = begin(s);
        answers.add(full("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        assertThat(look(id).state()).isEqualTo(State.FULL);
        assertThat(bound).hasSize(1);
        ScalePlateLookBinder.Plate p = bound.get(0);
        assertThat(p.source()).isEqualTo("F8");
        assertThat(p.plateNo()).isEqualTo("1234");
        assertThat(p.region()).isEqualTo("湘南");
        assertThat(p.classNo()).isEqualTo("330");
        assertThat(p.kana()).isEqualTo("す");
        assertThat(p.full()).isTrue();
        assertThat(p.takenAt()).isNotNull();
    }

    @Test
    void 一部しか読めなくても結ぶ_過去の伝票で補った地名は書かない() {
        withBinder(s);
        when(history.details(eq("1234"), any(), any())).thenReturn(List.of(new YardScaleRules.Detail("湘南", "330", "す")));
        UUID id = begin(s);
        answers.add(kana("12-34"));
        answers.add(kana("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        s.end(id, 2, null);
        s.end(id, 6, null);
        assertThat(look(id).region()).as("画面には補った地名").isEqualTo("湘南");
        assertThat(bound).hasSize(1);
        ScalePlateLookBinder.Plate p = bound.get(0);
        assertThat(p.plateNo()).isEqualTo("1234");
        assertThat(p.kana()).isEqualTo("す");
        assertThat(p.region()).as("カメラは地名を読んでいない").isNull();
        assertThat(p.classNo()).isNull();
        assertThat(p.full()).isFalse();
        assertThat(p.state()).isEqualTo("WEAK");
    }

    @Test
    void 読めなければ結ばない() {
        withBinder(s);
        UUID id = begin(s);
        answers.add(nothing());
        s.frame(id, 6, JPEG);
        s.end(id, 2, null);
        s.end(id, 6, null);
        assertThat(look(id).state()).isEqualTo(State.NONE);
        assertThat(bound).isEmpty();
    }

    @Test
    void 先読みは黙って結び_人が初めて見たら_F8_として結び直す() {
        withBinder(pf);
        UUID id = prefetched(pf);
        readFull(id);
        assertThat(bound).hasSize(1);
        assertThat(bound.get(0).source()).isEqualTo("PREFETCH");
        pf.start(null, "op").orElseThrow();
        assertThat(bound).hasSize(2);
        assertThat(bound.get(1).source()).isEqualTo("F8");
        assertThat(bound.get(1).takenAt()).as("同じ撮影").isEqualTo(bound.get(0).takenAt());
        pf.start(null, "op").orElseThrow();
        assertThat(bound).as("2 回目に見ても結び直さない").hasSize(2);
    }

    @Test
    void 先読みの途中に押したら_読み終えたとき一度だけ_F8_で結ぶ() {
        withBinder(pf);
        UUID id = prefetched(pf);
        pf.start(null, "op").orElseThrow();
        assertThat(bound).isEmpty();
        readFull(id);
        assertThat(bound).hasSize(1);
        assertThat(bound.get(0).source()).isEqualTo("F8");
    }

    @Test
    void 結ぶのに失敗しても読み取りは止めない_番号はログに出さない(CapturedOutput out) {
        ScalePlateLookBinder b = mock(ScalePlateLookBinder.class);
        when(b.bind(any(), any())).thenThrow(new IllegalStateException("db down 1234"));
        s.scaleBinder(b);
        UUID id = begin(s);
        answers.add(full("12-34"));
        answers.add(full("12-34"));
        s.frame(id, 2, JPEG);
        s.frame(id, 2, JPEG);
        assertThat(look(id).state()).isEqualTo(State.FULL);
        assertThat(look(id).plateNo()).isEqualTo("1234");
        assertThat(out.getAll()).contains("bind to scale failed type=IllegalStateException")
                .doesNotContain("db down").doesNotContain("湘南");
    }
}
