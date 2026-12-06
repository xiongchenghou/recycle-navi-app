package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterScreenRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("OCR 端末の画面中継: 束の受け取り・途中から観る・48 時間で消す・開関と容量")
class CounterScreenServiceTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-10-16T03:00:00Z"), JST); // JST 12:00
    private final CounterScreenRepository repo = mock(CounterScreenRepository.class);
    private final CounterScreenService service = new CounterScreenService(repo, CLOCK);
    private static final com.scrapmetalrecycling.dto.CurrentActor ADMIN =
            new com.scrapmetalrecycling.dto.CurrentActor(7L, "boss", "社長", "ADMIN", java.util.Set.of());
    private final UUID device = UUID.randomUUID();
    private final UUID page = UUID.randomUUID();
    private static final long GB = 1024L * 1024 * 1024;

    private static CounterScreenRepository.Settings settings(boolean enabled, long quota) {
        return new CounterScreenRepository.Settings(enabled, quota, null, null, null, null, null);
    }

    @org.junit.jupiter.api.BeforeEach
    void defaults() {
        when(repo.settings()).thenReturn(settings(true, 2 * GB));
        when(repo.usedBytes()).thenReturn(0L);
        when(repo.insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), anyBoolean(), any())).thenReturn(1);
    }

    private static String b64(String s) {
        return Base64.getEncoder().encodeToString(s.getBytes());
    }

    @Test
    @DisplayName("届いた束は JST の受信時刻で書く")
    void appendWritesJstReceivedAt() {
        service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 0, true, 1L, 2L, "gzip", b64("x")));
        verify(repo).insert(eq(device), eq("受付1"), eq(page), eq(0), eq(true), eq(1L), eq(2L), eq("gzip"),
                any(byte[].class), eq(false), eq(LocalDateTime.of(2026, 10, 16, 12, 0)));
    }

    @Test
    @DisplayName("欠けた束・知らない encoding・base64 でない payload は 400 で書かない")
    void rejectsBadChunks() {
        assertThatThrownBy(() -> service.append(device, null, new CounterScreenService.ChunkIn(page, null, true, 1L, 2L, "gzip", b64("x"))))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.append(device, null, new CounterScreenService.ChunkIn(page, 0, true, 1L, 2L, "br", b64("x"))))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.append(device, null, new CounterScreenService.ChunkIn(page, 0, true, 1L, 2L, "gzip", "@@@")))
                .isInstanceOf(ResponseStatusException.class);
        verify(repo, never()).insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), anyBoolean(), any());
    }

    @Test
    @DisplayName("初めて観るときは最後の全体スナップショットから返す（途中から開いても絵が出る）")
    void liveStartsFromLatestFullSnapshot() {
        when(repo.latestFullSnapshotId(device)).thenReturn(Optional.of(42L));
        when(repo.fromId(device, 42L, CounterScreenService.LIVE_BATCH_LIMIT)).thenReturn(List.of(chunk(42, true), chunk(43, false)));
        CounterScreenService.LiveOut out = service.live(device, null);
        assertThat(out.chunks()).extracting(CounterScreenService.ChunkOut::id).containsExactly(42L, 43L);
        assertThat(out.chunks().get(0).payload()).isEqualTo(b64("p"));
    }

    @Test
    @DisplayName("続きは afterId より後だけ")
    void liveContinuesAfterId() {
        when(repo.fromId(device, 44L, CounterScreenService.LIVE_BATCH_LIMIT)).thenReturn(List.of());
        assertThat(service.live(device, 43L).chunks()).isEmpty();
        verify(repo).fromId(device, 44L, CounterScreenService.LIVE_BATCH_LIMIT);
    }

    @Test
    @DisplayName("映っていない端末（全体スナップショットが無い）は空")
    void liveEmptyWithoutSnapshot() {
        when(repo.latestFullSnapshotId(device)).thenReturn(Optional.empty());
        assertThat(service.live(device, null).chunks()).isEmpty();
    }

    @Test
    @DisplayName("回放は時間で区切る（2 時間まで・逆向きは 400）")
    void replayIsWindowed() {
        when(repo.pageWindow(page, 1000L, 2000L, CounterScreenService.REPLAY_BATCH_LIMIT)).thenReturn(List.of(chunk(1, true)));
        assertThat(service.recording(page, 1000L, 2000L, ADMIN)).hasSize(1);
        assertThatThrownBy(() -> service.recording(page, 2000L, 1000L, ADMIN)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.recording(page, 0L, CounterScreenService.MAX_REPLAY_WINDOW_MS + 1, ADMIN))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    @DisplayName("回放は先に控えを DB へ書く（今の操作員・JST）。書けなければ録画を返さない")
    void replayWritesAuditFirstAndFailsClosed() {
        when(repo.pageWindow(page, 1000L, 2000L, CounterScreenService.REPLAY_BATCH_LIMIT)).thenReturn(List.of(chunk(1, true)));
        service.recording(page, 1000L, 2000L, ADMIN);
        verify(repo).insertReplayAudit(page, 1000L, 2000L, 7L, "boss", "社長",
                LocalDateTime.of(2026, 10, 16, 12, 0));

        org.mockito.Mockito.reset(repo);
        org.mockito.Mockito.doThrow(new org.springframework.dao.DataAccessResourceFailureException("down"))
                .when(repo).insertReplayAudit(eq(page), anyLong(), anyLong(), anyLong(), anyString(), anyString(), org.mockito.ArgumentMatchers.any());
        assertThatThrownBy(() -> service.recording(page, 1000L, 2000L, ADMIN))
                .isInstanceOf(org.springframework.dao.DataAccessException.class);
        verify(repo, never()).pageWindow(org.mockito.ArgumentMatchers.any(), anyLong(), anyLong(), anyInt());

        assertThatThrownBy(() -> service.recording(page, 1000L, 2000L, null)).isInstanceOf(ResponseStatusException.class);
    }

    @Test
    @DisplayName("大王裁定: 48 時間より前の束を消す（7 日ではない）")
    void purgeCutsAt48Hours() {
        service.purgeExpired();
        verify(repo).deleteReceivedBefore(LocalDateTime.of(2026, 10, 14, 12, 0));
    }

    @Test
    @DisplayName("大王裁定: 管理者が録画を止めても生中継は続ける —— 束は live_only で置き、使用量に足さない")
    void disabledKeepsLiveButStopsRecording() {
        when(repo.settings()).thenReturn(settings(false, 2 * GB));
        CounterScreenService.AgentDirective d =
                service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 0, true, 1L, 2L, "gzip", b64("x")));
        assertThat(d.record()).isTrue();
        assertThat(d.state()).isEqualTo(CounterScreenService.State.DISABLED);
        assertThat(service.directive().record()).isTrue();
        verify(repo).insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), eq(true), any());
        verify(repo, never()).insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), eq(false), any());
        verify(repo).deleteLiveOnlyBefore(LocalDateTime.of(2026, 10, 16, 11, 55));
        assertThat(service.status().usedBytes()).isZero();
    }

    @Test
    @DisplayName("容量の上限に達したら録画は止め生中継だけ続ける（live_only・使用量に足さない）・90% で warn・削除で空けば録画に戻る")
    void quotaStopsAt100AndWarnsAt90() {
        when(repo.usedBytes()).thenReturn(GB);
        when(repo.settings()).thenReturn(settings(true, GB));
        CounterScreenService.AgentDirective d =
                service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 0, true, 1L, 2L, "gzip", b64("x")));
        assertThat(d.state()).isEqualTo(CounterScreenService.State.FULL);
        assertThat(d.record()).isTrue();
        verify(repo).insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), eq(true), any());
        verify(repo).deleteLiveOnlyBefore(LocalDateTime.of(2026, 10, 16, 11, 55));
        assertThat(service.status().percent()).isEqualTo(100);

        // 一括削除 → 使用量の控えを捨てて測り直す → 自然に録画へ戻る
        when(repo.deleteReceivedBeforeReturningBytes(any())).thenReturn(GB / 10);
        when(repo.usedBytes()).thenReturn(GB * 9 / 10 - 1);
        CounterScreenService.PurgeOut out = service.purgeNow("boss");
        assertThat(out.deletedBytes()).isEqualTo(GB / 10);
        assertThat(out.status().state()).isEqualTo(CounterScreenService.State.RECORDING);
        assertThat(out.status().warn()).isFalse();

        when(repo.usedBytes()).thenReturn(GB * 9 / 10 + 1);
        service.purgeNow("boss");
        assertThat(service.status().warn()).isTrue();
        assertThat(service.status().percent()).isEqualTo(90);
    }

    @Test
    @DisplayName("一括削除は直近 3 分を残し、誰が・いつ・何バイトを控える")
    void purgeNowKeepsRecentAndRecords() {
        when(repo.deleteReceivedBeforeReturningBytes(any())).thenReturn(123L);
        service.purgeNow("boss");
        verify(repo).deleteReceivedBeforeReturningBytes(LocalDateTime.of(2026, 10, 16, 11, 57));
        verify(repo).recordPurge("boss", LocalDateTime.of(2026, 10, 16, 12, 0), 123L);
    }

    @Test
    @DisplayName("容量の設定は 0.1GB〜100GB・欠けたら 400")
    void settingsValidated() {
        assertThatThrownBy(() -> service.updateSettings(new CounterScreenService.SettingsIn(true, 1L), "boss"))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.updateSettings(new CounterScreenService.SettingsIn(null, GB), "boss"))
                .isInstanceOf(ResponseStatusException.class);
        service.updateSettings(new CounterScreenService.SettingsIn(false, 3 * GB), "boss");
        verify(repo).updateSettings(false, 3 * GB, "boss", LocalDateTime.of(2026, 10, 16, 12, 0));
    }

    @Test
    @DisplayName("使用量の SUM を毎束で走らせない（30 秒の控え＋受け取った分の足し込み）")
    void usageIsCached() {
        for (int i = 0; i < 5; i++) {
            service.append(device, "受付1", new CounterScreenService.ChunkIn(page, i, false, 1L, 2L, "gzip", b64("x")));
        }
        verify(repo, org.mockito.Mockito.times(1)).usedBytes();
    }

    private CounterScreenRepository.Chunk chunk(long id, boolean full) {
        return new CounterScreenRepository.Chunk(id, device, "受付1", page, (int) id, full, 1, 2, "gzip",
                "p".getBytes(), LocalDateTime.of(2026, 10, 16, 12, 0));
    }

    @Test
    @DisplayName("提速: 束が届いたら、その端末を待っている PC だけを起こす（録画を止めていても）")
    void appendWakesLiveWaitersOfThatDevice() {
        int[] mine = {0};
        int[] other = {0};
        Runnable w = () -> mine[0]++;
        service.addLiveWaiter(device, w);
        service.addLiveWaiter(UUID.randomUUID(), () -> other[0]++);
        service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 0, false, 1L, 2L, "gzip", b64("x")));
        assertThat(mine[0]).isEqualTo(1);
        assertThat(other[0]).isZero();

        when(repo.settings()).thenReturn(settings(false, 2 * GB)); // 録画停止中も生中継は続く
        service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 1, false, 3L, 4L, "gzip", b64("x")));
        assertThat(mine[0]).isEqualTo(2);

        service.removeLiveWaiter(device, w);
        service.append(device, "受付1", new CounterScreenService.ChunkIn(page, 2, false, 5L, 6L, "gzip", b64("x")));
        assertThat(mine[0]).isEqualTo(2);
    }

    @Test
    @DisplayName("提速: 重複で書かれなかった束（n=0）では起こさない・待ち手が投げても端末の送信は落ちない")
    void duplicateDoesNotWakeAndWaiterFailureIsSwallowed() {
        int[] woke = {0};
        service.addLiveWaiter(device, () -> { woke[0]++; throw new IllegalStateException("boom"); });
        when(repo.insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), anyBoolean(), any())).thenReturn(0);
        service.append(device, null, new CounterScreenService.ChunkIn(page, 0, false, 1L, 2L, "gzip", b64("x")));
        assertThat(woke[0]).isZero();
        when(repo.insert(any(), any(), any(), anyInt(), anyBoolean(), anyLong(), anyLong(), anyString(), any(), anyBoolean(), any())).thenReturn(1);
        assertThat(service.append(device, null, new CounterScreenService.ChunkIn(page, 1, false, 1L, 2L, "gzip", b64("x"))).record()).isTrue();
        assertThat(woke[0]).isEqualTo(1);
    }
}
