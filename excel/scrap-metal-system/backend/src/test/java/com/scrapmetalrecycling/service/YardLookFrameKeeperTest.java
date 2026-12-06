package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

class YardLookFrameKeeperTest {

    private static final Instant NOW = Instant.parse("2026-12-05T01:02:03Z");   // JST 10:02:03
    private static final UUID LOOK = UUID.fromString("1234abcd-0000-0000-0000-000000000000");
    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, 1, 2, 3, (byte) 0xFF, (byte) 0xD9};

    @TempDir
    Path dir;

    private YardLookFrameKeeper keeper(boolean enabled, long maxBytes) {
        return new YardLookFrameKeeper(enabled, dir, Duration.ofDays(3), maxBytes,
                Clock.fixed(NOW, YardLookFrameKeeper.JST));
    }

    private List<Path> files() throws IOException {
        try (Stream<Path> walk = Files.walk(dir)) {
            return walk.filter(Files::isRegularFile).toList();
        }
    }

    @Test
    @DisplayName("切なら 1 枚も残さない（既定）")
    void disabledKeepsNothing() throws IOException {
        keeper(false, 1_000_000).keep(LOOK, 2, JPEG);
        assertThat(files()).isEmpty();
    }

    @Test
    @DisplayName("入なら日の箱へ 時刻_回_通道_連番.jpg で中身そのままに残す")
    void keepsWholeFrameUnderDay() throws IOException {
        YardLookFrameKeeper k = keeper(true, 1_000_000);
        k.keep(LOOK, 2, JPEG);
        k.keep(LOOK, 7, JPEG);

        List<Path> kept = files();
        assertThat(kept).hasSize(2);
        assertThat(kept).allSatisfy(p -> assertThat(p.getParent().getFileName().toString()).isEqualTo("20261205"));
        assertThat(kept.stream().map(p -> p.getFileName().toString()))
                .containsExactlyInAnyOrder("100203_1234abcd_ch2_0.jpg", "100203_1234abcd_ch7_1.jpg");
        assertThat(Files.readAllBytes(kept.get(0))).isEqualTo(JPEG);
    }

    @Test
    @DisplayName("期限を過ぎた写りと空の日の箱は消え、期限内は残る・切っていても消す")
    void purgesExpiredEvenWhenDisabled() throws IOException {
        Path oldDay = Files.createDirectories(dir.resolve("20261201"));
        Path old = Files.write(oldDay.resolve("090000_aaaaaaaa_ch2_0.jpg"), JPEG);
        Files.setLastModifiedTime(old, FileTime.from(NOW.minus(Duration.ofDays(3)).minusSeconds(1)));
        Path freshDay = Files.createDirectories(dir.resolve("20261203"));
        Path fresh = Files.write(freshDay.resolve("090000_bbbbbbbb_ch2_0.jpg"), JPEG);
        Files.setLastModifiedTime(fresh, FileTime.from(NOW.minus(Duration.ofDays(2))));

        keeper(false, 1_000_000).purge();

        assertThat(old).doesNotExist();
        assertThat(oldDay).doesNotExist();
        assertThat(fresh).exists();
    }

    @Test
    @DisplayName("合計が上限を超えそうなら残さない（根の円盤を埋めない）")
    void stopsAtCap() throws IOException {
        YardLookFrameKeeper k = keeper(true, JPEG.length * 2L);
        k.keep(LOOK, 2, JPEG);
        k.keep(LOOK, 2, JPEG);
        k.keep(LOOK, 2, JPEG);
        assertThat(files()).hasSize(2);
    }

    @Test
    @DisplayName("置き場が作れなくても例外を外へ出さない（読み取りを止めない）")
    void neverThrows() throws IOException {
        Path blocker = Files.write(dir.resolve("not-a-dir"), JPEG);
        YardLookFrameKeeper k = new YardLookFrameKeeper(true, blocker, Duration.ofDays(3), 1_000_000,
                Clock.fixed(NOW, YardLookFrameKeeper.JST));
        assertThatCode(() -> k.keep(LOOK, 2, JPEG)).doesNotThrowAnyException();
        assertThatCode(k::purge).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("前から置き場に在る分も上限に数える（消した分は数えない）")
    void capCountsWhatIsAlreadyThereButNotWhatWasPurged() throws IOException {
        Path day = Files.createDirectories(dir.resolve("20261204"));
        Path fresh = Files.write(day.resolve("090000_cccccccc_ch2_0.jpg"), JPEG);
        Files.setLastModifiedTime(fresh, FileTime.from(NOW.minus(Duration.ofDays(1))));
        Path old = Files.write(day.resolve("090000_dddddddd_ch2_0.jpg"), JPEG);
        Files.setLastModifiedTime(old, FileTime.from(NOW.minus(Duration.ofDays(4))));

        YardLookFrameKeeper k = keeper(true, JPEG.length * 2L);
        k.keep(LOOK, 2, JPEG);   // 古い 1 枚は消え、在るのは fresh だけ → 1 枚は入る
        assertThat(old).doesNotExist();
        assertThat(files()).hasSize(2).contains(fresh);

        k.keep(LOOK, 2, JPEG);   // fresh＋今の 1 枚で上限 → 入らない
        assertThat(files()).hasSize(2);
    }

    @Test
    @DisplayName("中で RuntimeException が起きても外へ出さない（読み取りを止めない・#1924 A 意見① K2）")
    void runtimeFailureInsideIsSwallowed() throws IOException {
        Files.createDirectories(dir.resolve("20261205"));
        Clock broken = new Clock() {
            @Override public java.time.ZoneId getZone() { return YardLookFrameKeeper.JST; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() { throw new IllegalStateException("clock broken"); }
        };
        YardLookFrameKeeper k = new YardLookFrameKeeper(true, dir, Duration.ofDays(3), 1_000_000, broken);
        assertThatCode(() -> k.keep(LOOK, 2, JPEG)).doesNotThrowAnyException();
        assertThat(files()).isEmpty();
    }

    @Test
    @DisplayName("期限切れでも消せなかった写りは上限に数える（満杯なのに入れ続けない・Codex #1934）")
    void expiredFilesThatCouldNotBeDeletedStillCountTowardTheCap() throws IOException {
        Path oldDay = Files.createDirectories(dir.resolve("20261201"));
        Path stuck = Files.write(oldDay.resolve("090000_eeeeeeee_ch2_0.jpg"), JPEG);
        Files.setLastModifiedTime(stuck, FileTime.from(NOW.minus(Duration.ofDays(4))));
        assertThat(oldDay.toFile().setWritable(false)).isTrue();   // 箱が書けない＝中の写りを消せない
        try {
            YardLookFrameKeeper k = keeper(true, JPEG.length * 2L);
            k.keep(LOOK, 2, JPEG);   // 消せない 1 枚＋今の 1 枚で上限ちょうど
            assertThat(stuck).exists();
            assertThat(files()).hasSize(2);
            k.keep(LOOK, 2, JPEG);   // もう入らない
            assertThat(files()).hasSize(2);
        } finally {
            oldDay.toFile().setWritable(true);
        }
    }
}
