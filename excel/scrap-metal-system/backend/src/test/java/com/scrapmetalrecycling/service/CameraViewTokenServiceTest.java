package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 代理（camera-agent/camera_agent/view_token.py）と 1 バイトも違わないこと。
 * 見本は Python 側で {@code sign(b"k"*40, ["slip:1","weigh:7"], ttl=300, now=1700000000)} から取った。
 * こちらの TTL は 600 なので、時計を 300 秒戻して同じ exp を作る。
 */
class CameraViewTokenServiceTest {
    private static final String KEY = "k".repeat(40);
    private static final String PY_VECTOR =
            "cam1.eyJleHAiOjE3MDAwMDAzMDAsInJlZnMiOlsic2xpcDoxIiwid2VpZ2g6NyJdfQ.lLhQZllebTmhdF1BpvkeFPYsk18Trzq_kn4lBijZwPo";

    private static Clock at(long epochSec) {
        return Clock.fixed(Instant.ofEpochSecond(epochSec), ZoneOffset.UTC);
    }

    @Test
    void sameBytesAsTheAgent() {
        var svc = new CameraViewTokenService(KEY, at(1700000300L - CameraViewTokenService.TTL_SECONDS));
        var issued = svc.issue(List.of("slip:1", "weigh:7"));
        assertEquals(PY_VECTOR, issued.token());
        assertEquals(1700000300L, issued.expiresAt());
    }

    @Test
    void deleteClaimMatchesTheAgent() {
        // Python: sign(b"k"*40, ["slip:1"], ttl=300, now=1700000000, delete=True)
        var svc = new CameraViewTokenService(KEY, at(1700000300L - CameraViewTokenService.TTL_SECONDS));
        assertEquals("cam1.eyJleHAiOjE3MDAwMDAzMDAsInJlZnMiOlsic2xpcDoxIl0sImRlbCI6dHJ1ZX0.WX8Q3wadUYOWHIVoiTko5V5IfHhwqO0RBVD4LR-Qkic",
                svc.issue(List.of("slip:1"), true).token());
        assertFalse(svc.issue(List.of("slip:1")).token().equals(svc.issue(List.of("slip:1"), true).token()));
    }

    @Test
    void ttlStaysUnderTheAgentCeiling() {
        assertTrue(CameraViewTokenService.TTL_SECONDS < 15 * 60, "代理は 15 分より先の期限を拒む");
    }

    @Test
    void shortOrMissingKeyIsNotConfigured() {
        assertFalse(new CameraViewTokenService("", at(0)).isConfigured());
        assertFalse(new CameraViewTokenService(null, at(0)).isConfigured());
        assertFalse(new CameraViewTokenService("x".repeat(31), at(0)).isConfigured());
        assertTrue(new CameraViewTokenService("x".repeat(32), at(0)).isConfigured());
        assertThrows(IllegalStateException.class, () -> new CameraViewTokenService("", at(0)).issue(List.of("slip:1")));
    }

    @Test
    void refPatternMatchesTheAgent() {
        var re = CameraViewTokenService.REF;
        assertTrue(re.matcher("slip:123").matches());
        assertTrue(re.matcher("weigh:a_b-9").matches());
        assertFalse(re.matcher("slip:").matches());
        assertFalse(re.matcher("slip:1\"]").matches());   // JSON を壊す文字は通さない
        assertFalse(re.matcher("customer:1").matches());
    }
}
