package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

/**
 * 外場端末の「つながっている」は最後の応答から <b>90 秒</b>（OCR の {@code app.counter.offline-after-seconds}＝40 秒とは別）。
 * #1002 で OCR が設定値へ移ったとき、外場は借りていた定数を失ったので 90 秒を自分で持った（2.2 窓も 90 秒維持で合意）。
 * 外場は長ポーリングで鍵を見せる間隔が OCR の心拍と違う —— OCR に合わせて 40 秒へ縮めると、生きている平板が「待機」に見える。
 */
class FieldTerminalPresenceTest {
    final UUID id = UUID.randomUUID();
    final long t0 = 1_000_000L;

    @Test void 最後の応答から90秒まではつながっている_40秒を過ぎても待機にしない() {
        FieldTerminalPresence p = new FieldTerminalPresence();
        p.seen(id, t0);
        assertThat(p.connected(id, t0 + 40_001)).as("OCR の 40 秒を過ぎても外場はまだつながっている").isTrue();
        assertThat(p.connected(id, t0 + 90_000)).as("ちょうど 90 秒").isTrue();
        assertThat(p.connected(id, t0 + 90_001)).as("90 秒を過ぎたら待機").isFalse();
    }

    @Test void 一度も応答の無い端末はつながっていない() {
        FieldTerminalPresence p = new FieldTerminalPresence();
        assertThat(p.connected(id, t0)).isFalse();
        assertThat(p.lastSeenMs(id)).isNull();
        p.seen(null, t0);   // 鍵の無い応答は覚えない
        assertThat(p.connected(id, t0)).isFalse();
    }

    /** 🔴 11-13 DT3 は前端の配布 9 回を取り残していた —— 外で確かめる手が無かった。端末が名乗る版を覚えて PC の一覧に出す */
    @Test void 端末が名乗った前端の版を覚え_変わった時だけtrue() {
        FieldTerminalPresence p = new FieldTerminalPresence();
        assertThat(p.appVersion(id)).isNull();
        assertThat(p.version(id, "b2026-11-13.1012.g31f6-2c4")).as("初めて").isTrue();
        assertThat(p.version(id, "b2026-11-13.1012.g31f6-2c4")).as("同じ版").isFalse();
        assertThat(p.appVersion(id)).isEqualTo("b2026-11-13.1012.g31f6-2c4");
        assertThat(p.version(id, "b2026-11-13.1130.gabcd-ef1")).as("新しい版へ").isTrue();
        assertThat(p.appVersion(id)).isEqualTo("b2026-11-13.1130.gabcd-ef1");
    }

    @Test void 機械の語でない版は覚えない_前の版も消さない() {
        FieldTerminalPresence p = new FieldTerminalPresence();
        p.version(id, "b2026-11-13.1012.g31f6-2c4");
        for (String bad : new String[] {null, "", "B2026", "版 1", "b" + "x".repeat(60), "b123456789", "dev<script>"}) {
            assertThat(p.version(id, bad)).as(String.valueOf(bad)).isFalse();
        }
        assertThat(p.appVersion(id)).isEqualTo("b2026-11-13.1012.g31f6-2c4");
        assertThat(p.version(null, "b2026-11-13.1012.g31f6-2c4")).as("鍵の無い応答").isFalse();
    }

    @Test void 古い端末を掃除するとき版も一緒に消える() {
        FieldTerminalPresence p = new FieldTerminalPresence();
        UUID old = UUID.randomUUID();
        p.seen(old, t0);
        p.version(old, "b2026-11-12.2242.gdc0a-6b2");
        long later = t0 + FieldTerminalPresence.CONNECTED_MS + 1;
        for (int i = 0; i <= FieldTerminalPresence.MAX_TRACKED; i++) p.seen(UUID.randomUUID(), later);
        assertThat(p.lastSeenMs(old)).isNull();
        assertThat(p.appVersion(old)).isNull();
    }
}
