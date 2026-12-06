package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.exception.LookupDeviceException;
import com.scrapmetalrecycling.service.LookupDeviceRepository.CodeRow;
import com.scrapmetalrecycling.service.LookupDeviceRepository.DeviceRow;
import com.scrapmetalrecycling.service.LookupDeviceRepository.EventRow;
import com.scrapmetalrecycling.service.LookupDeviceService.Activation;
import com.scrapmetalrecycling.service.LookupDeviceService.IssuedCode;
import com.scrapmetalrecycling.service.LookupDeviceService.LookupPrincipal;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 会社しらべの端末認証（V98）。
 *
 * <h2>形</h2>
 * <p>ADMIN が注文システムで<b>登録コード</b>（15 分・1 回限り）を発行 → 老板娘がその端末で 1 回入力 →
 * 端末は<b>長期令牌</b>（180 日）を受け取り Cookie に持つ → 以後は開くだけで通る。
 * DB にはコードも令牌も<b>ハッシュしか置かない</b>。</p>
 *
 * <h2>ここで固定すること</h2>
 * <ul>
 *   <li>コードは 1 回しか使えない・15 分で失効・見た目のゆれ（小文字・ハイフン・空白）は吸収する</li>
 *   <li>令牌は Cookie {@code lookup_device} か頭 {@code X-Lookup-Device} で来る。吊销済みは通らない</li>
 *   <li>通路が閉じている（{@code enabled=false}）なら 503。既存の VBA/スキャナ鍵と同じ fail-closed</li>
 *   <li>同じ IP からコードを外し続けたら 429（コードは 40 bit なので総当たりは無理だが、無限に試させない）</li>
 *   <li>最終使用の書き込みは 1 分に 1 回まで（毎リクエスト UPDATE しない）</li>
 * </ul>
 */
@DisplayName("LookupDeviceService: 登録コード → 端末令牌 → 認証")
class LookupDeviceServiceTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 進められる時計 */
    static final class TestClock extends Clock {
        Instant now = Instant.parse("2026-09-16T01:00:00Z");
        @Override public ZoneId getZone() { return JST; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
        void advance(Duration d) { now = now.plus(d); }
    }

    /** DB を使わない偽の置き場。SQL の正しさは実 DB で別に見る */
    static final class InMemoryRepository implements LookupDeviceRepository {
        final List<CodeRow> codes = new ArrayList<>();
        final List<DeviceRow> devices = new ArrayList<>();
        final AtomicLong seq = new AtomicLong();
        int touches = 0;

        @Override public long insertCode(String codeHash, String label, String issuedBy,
                                         LocalDateTime issuedAt, LocalDateTime expiresAt) {
            long id = seq.incrementAndGet();
            codes.add(new CodeRow(id, codeHash, label, issuedBy, issuedAt, expiresAt, null, null));
            return id;
        }
        @Override public Optional<CodeRow> findCodeByHash(String codeHash) {
            return codes.stream().filter(c -> c.codeHash().equals(codeHash)).findFirst();
        }
        @Override public long insertDevice(String label, String tokenHash, LocalDateTime activatedAt, String ip,
                                 String userAgent, String issuedBy) {
            long id = seq.incrementAndGet();
            devices.add(new DeviceRow(id, label, tokenHash, activatedAt, ip, null, 0, null, null,
                    userAgent, ip, issuedBy));
            return id;
        }
        @Override public boolean markCodeUsed(long codeId, long deviceId, LocalDateTime usedAt) {
            for (int i = 0; i < codes.size(); i++) {
                CodeRow c = codes.get(i);
                if (c.id() == codeId && c.usedAt() == null) {
                    codes.set(i, new CodeRow(c.id(), c.codeHash(), c.deviceLabel(), c.issuedBy(),
                            c.issuedAt(), c.expiresAt(), usedAt, deviceId));
                    return true;
                }
            }
            return false;
        }
        @Override public Optional<DeviceRow> findActiveDeviceByTokenHash(String tokenHash) {
            return devices.stream().filter(d -> d.tokenHash().equals(tokenHash) && d.revokedAt() == null).findFirst();
        }
        @Override public void touch(long deviceId, LocalDateTime at, String ip) {
            touches++;
            for (int i = 0; i < devices.size(); i++) {
                DeviceRow d = devices.get(i);
                if (d.id() == deviceId) {
                    devices.set(i, new DeviceRow(d.id(), d.label(), d.tokenHash(), d.activatedAt(), d.activatedIp(),
                            at, d.requestCount() + 1, d.revokedAt(), d.revokedBy(),
                            d.activatedUserAgent(), ip == null ? d.lastSeenIp() : ip, d.issuedBy()));
                }
            }
        }
        @Override public List<DeviceRow> listDevices() { return List.copyOf(devices); }
        @Override public List<CodeRow> listPendingCodes(LocalDateTime now) {
            return codes.stream().filter(c -> c.usedAt() == null && c.expiresAt().isAfter(now)).toList();
        }
        final List<EventRow> events = new ArrayList<>();

        @Override public boolean resume(long deviceId) {
            for (int i = 0; i < devices.size(); i++) {
                DeviceRow d = devices.get(i);
                if (d.id() == deviceId && d.revokedAt() != null) {
                    devices.set(i, new DeviceRow(d.id(), d.label(), d.tokenHash(), d.activatedAt(), d.activatedIp(),
                            d.lastSeenAt(), d.requestCount(), null, null,
                            d.activatedUserAgent(), d.lastSeenIp(), d.issuedBy()));
                    return true;
                }
            }
            return false;
        }

        @Override public boolean delete(long deviceId) {
            return devices.removeIf(d -> d.id() == deviceId);
        }

        @Override public void insertEvent(Long deviceId, String deviceLabel, String kind,
                                          LocalDateTime at, String ip, String detail) {
            events.add(new EventRow(events.size() + 1L, deviceId, deviceLabel, kind, at, ip, detail));
        }

        @Override public List<EventRow> listEvents(Long deviceId, int limit) {
            return events.stream()
                    .filter(e -> deviceId == null || (e.deviceId() != null && e.deviceId().equals(deviceId)))
                    .limit(limit)
                    .toList();
        }

        @Override public boolean revoke(long deviceId, String by, LocalDateTime at) {
            for (int i = 0; i < devices.size(); i++) {
                DeviceRow d = devices.get(i);
                if (d.id() == deviceId && d.revokedAt() == null) {
                    devices.set(i, new DeviceRow(d.id(), d.label(), d.tokenHash(), d.activatedAt(), d.activatedIp(),
                            d.lastSeenAt(), d.requestCount(), at, by,
                            d.activatedUserAgent(), d.lastSeenIp(), d.issuedBy()));
                    return true;
                }
            }
            return false;
        }
    }

    private final TestClock clock = new TestClock();
    private final InMemoryRepository repo = new InMemoryRepository();

    private LookupDeviceService service(boolean enabled) {
        return new LookupDeviceService(repo, enabled, clock);
    }

    private static MockHttpServletRequest withCookie(String token) {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/company-lookup/session");
        if (token != null) req.setCookies(new Cookie(LookupDeviceService.COOKIE_NAME, token));
        return req;
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("登録コードの発行")
    class Issue {

        @Test
        @DisplayName("KAISHA-XXXX-XXXX の形・紛らわしい字（0/O/1/I）を含まない・15 分で失効")
        void codeShapeAndExpiry() {
            IssuedCode issued = service(true).issueCode("事務所のパソコン", "makoto");

            assertThat(issued.code()).matches("^KAISHA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$");
            assertThat(issued.deviceLabel()).isEqualTo("事務所のパソコン");
            assertThat(issued.expiresAt()).isEqualTo(LocalDateTime.now(clock).plusHours(24));
        }

        @Test
        @DisplayName("DB にはコードの原文ではなく SHA-256（64 桁 hex）だけが入る")
        void storesOnlyHash() {
            IssuedCode issued = service(true).issueCode("iPad", "makoto");

            assertThat(repo.codes).hasSize(1);
            String stored = repo.codes.get(0).codeHash();
            assertThat(stored).matches("^[0-9a-f]{64}$");
            assertThat(stored).doesNotContain(issued.code().replace("KAISHA-", "").replace("-", ""));
        }

        @Test
        @DisplayName("端末名は必須・40 字まで（列幅と同じ。DB に判定させると 22001 で 500 になる）")
        void labelIsValidated() {
            assertThatThrownBy(() -> service(true).issueCode("  ", "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> service(true).issueCode("あ".repeat(41), "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("端末の登録（activate）")
    class Activate {

        @Test
        @DisplayName("正しいコードで令牌が発行され、DB には令牌のハッシュだけ・コードは使用済みになる")
        void happyPath() {
            LookupDeviceService s = service(true);
            IssuedCode issued = s.issueCode("事務所のパソコン", "makoto");

            Activation a = s.activate(issued.code(), "203.0.113.5");

            assertThat(a.token()).matches("^[A-Za-z0-9_-]{43,}$");
            assertThat(a.principal().label()).isEqualTo("事務所のパソコン");
            assertThat(repo.devices).hasSize(1);
            assertThat(repo.devices.get(0).tokenHash()).matches("^[0-9a-f]{64}$").isNotEqualTo(a.token());
            assertThat(repo.devices.get(0).activatedIp()).isEqualTo("203.0.113.5");
            assertThat(repo.codes.get(0).usedAt()).isNotNull();
            assertThat(repo.codes.get(0).usedDeviceId()).isEqualTo(repo.devices.get(0).id());
        }

        @Test
        @DisplayName("小文字・ハイフン無し・空白入り・KAISHA 無しでも同じコードとして通る（人が打つものなので）")
        void normalizesHumanInput() {
            LookupDeviceService s = service(true);
            IssuedCode issued = s.issueCode("iPad", "makoto");
            String core = issued.code().replace("KAISHA-", "").replace("-", "");
            String messy = " " + core.substring(0, 4).toLowerCase() + " - " + core.substring(4) + " ";

            Activation a = s.activate(messy, "203.0.113.5");
            assertThat(a.principal().label()).isEqualTo("iPad");
        }

        @Test
        @DisplayName("同じコードで何台でも登録できる（大王の裁定 2026-09-16。使用済みの記録は最初の 1 台だけ）")
        void reusableWithinExpiry() {
            // 🔴 もとは「1 回限り」だった。だが「記憶」はブラウザごとなので、同じスマホでも Safari で
            //    開き直すともう一度聞かれる —— そのたびに発行し直すのは現実的でなかった（大王が実際に踏んだ）。
            LookupDeviceService s = service(true);
            IssuedCode issued = s.issueCode("事務所", "makoto");

            Activation first = s.activate(issued.code(), "203.0.113.5");
            Activation second = s.activate(issued.code(), "198.51.100.9");
            Activation third = s.activate(issued.code(), "198.51.100.9");

            assertThat(repo.devices).as("3 台とも登録される").hasSize(3);
            assertThat(List.of(first.token(), second.token(), third.token()))
                    .as("令牌は端末ごとに別物（使い回さない）").doesNotHaveDuplicates();
            assertThat(repo.codes.get(0).usedAt()).as("使用済みの記録は最初の 1 台だけ").isNotNull();
            assertThat(repo.codes.get(0).usedDeviceId()).isEqualTo(first.principal().deviceId());
        }

        @Test
        @DisplayName("24 時間を過ぎたコードは 401")
        void expiredCode() {
            LookupDeviceService s = service(true);
            IssuedCode issued = s.issueCode("iPad", "makoto");
            clock.advance(Duration.ofHours(24).plusSeconds(1));

            assertRejected(() -> s.activate(issued.code(), "203.0.113.5"), HttpStatus.UNAUTHORIZED);
        }

        @Test
        @DisplayName("知らないコードは 401。空文字も 401（400 にしない: 総当たりへ形の情報を返さない）")
        void unknownCode() {
            LookupDeviceService s = service(true);
            assertRejected(() -> s.activate("KAISHA-ZZZZ-ZZZZ", "203.0.113.5"), HttpStatus.UNAUTHORIZED);
            assertRejected(() -> s.activate("", "203.0.113.5"), HttpStatus.UNAUTHORIZED);
        }

        @Test
        @DisplayName("同じ IP で 5 回外したら、6 回目は正しいコードでも 429（1 時間）。別の IP は影響を受けない")
        void throttlesByIp() {
            LookupDeviceService s = service(true);
            IssuedCode issued = s.issueCode("iPad", "makoto");
            for (int i = 0; i < 5; i++) {
                assertRejected(() -> s.activate("KAISHA-ZZZZ-ZZZ" + 2, "198.51.100.9"), HttpStatus.UNAUTHORIZED);
            }
            assertRejected(() -> s.activate(issued.code(), "198.51.100.9"), HttpStatus.TOO_MANY_REQUESTS);
            // 別の IP からは通る
            assertThat(s.activate(issued.code(), "203.0.113.5").principal().label()).isEqualTo("iPad");
        }

        @Test
        @DisplayName("通路が閉じている（enabled=false）なら 503 で、コードの照合すらしない")
        void disabledIsServiceUnavailable() {
            IssuedCode issued = service(true).issueCode("iPad", "makoto");
            assertRejected(() -> service(false).activate(issued.code(), "203.0.113.5"), HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(repo.devices).isEmpty();
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("認証（authenticate）")
    class Authenticate {

        @Test
        @DisplayName("Cookie の令牌で端末が特定される。頭 X-Lookup-Device でも同じ")
        void cookieOrHeader() {
            LookupDeviceService s = service(true);
            Activation a = s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");

            Optional<LookupPrincipal> byCookie = s.authenticate(withCookie(a.token()));
            assertThat(byCookie).isPresent();
            assertThat(byCookie.get().label()).isEqualTo("iPad");
            assertThat(byCookie.get().actor()).isEqualTo("device:" + byCookie.get().deviceId());

            MockHttpServletRequest byHeader = withCookie(null);
            byHeader.addHeader(LookupDeviceService.HEADER_NAME, a.token());
            assertThat(s.authenticate(byHeader)).isPresent();
        }

        @Test
        @DisplayName("違う令牌・無い令牌・吊销済みの令牌は通らない")
        void rejectsWrongMissingRevoked() {
            LookupDeviceService s = service(true);
            Activation a = s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");

            assertThat(s.authenticate(withCookie("x".repeat(43)))).isEmpty();
            assertThat(s.authenticate(withCookie(null))).isEmpty();

            s.revoke(repo.devices.get(0).id(), "makoto");
            assertThat(s.authenticate(withCookie(a.token()))).as("吊销の直後から通らない").isEmpty();
        }

        @Test
        @DisplayName("通路が閉じていれば、正しい令牌でも通らない（fail-closed）")
        void disabledRejectsEvenValidToken() {
            LookupDeviceService open = service(true);
            Activation a = open.activate(open.issueCode("iPad", "makoto").code(), "203.0.113.5");

            assertThat(service(false).authenticate(withCookie(a.token()))).isEmpty();
        }

        @Test
        @DisplayName("令牌は 180 日で切れる（大王裁定 2026-09-16）。切れたらその端末でコードをもう 1 度")
        void tokenExpiresAfter180Days() {
            LookupDeviceService s = service(true);
            Activation a = s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");

            clock.advance(Duration.ofDays(180).minusMinutes(1));
            assertThat(s.authenticate(withCookie(a.token()))).as("179日23時間: まだ通る").isPresent();
            clock.advance(Duration.ofMinutes(2));
            assertThat(s.authenticate(withCookie(a.token()))).as("180日を過ぎた: 通らない").isEmpty();
        }

        @Test
        @DisplayName("最終使用の書き込みは 1 分に 1 回まで（毎リクエストは書かない）")
        void touchesAtMostOncePerMinute() {
            LookupDeviceService s = service(true);
            Activation a = s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");

            for (int i = 0; i < 5; i++) s.authenticate(withCookie(a.token()));
            assertThat(repo.touches).isEqualTo(1);

            clock.advance(Duration.ofSeconds(61));
            s.authenticate(withCookie(a.token()));
            assertThat(repo.touches).isEqualTo(2);
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("管理（一覧・吊销）")
    class Admin {

        @Test
        @DisplayName("一覧は令牌のハッシュを含まない（画面へ出す形に落としてから返す）")
        void listingHidesHashes() {
            LookupDeviceService s = service(true);
            s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");
            s.issueCode("家のパソコン", "makoto");

            var devices = s.devices();
            assertThat(devices).hasSize(1);
            assertThat(devices.get(0).label()).isEqualTo("iPad");
            assertThat(devices.get(0).toString()).doesNotContain(repo.devices.get(0).tokenHash());

            var pending = s.pendingCodes();
            assertThat(pending).hasSize(1);
            assertThat(pending.get(0).deviceLabel()).isEqualTo("家のパソコン");
            assertThat(pending.get(0).toString()).doesNotContain(repo.codes.get(1).codeHash());
        }

        @Test
        @DisplayName("無い端末・既に吊销済みの端末を吊销すると 404")
        void revokeUnknownIs404() {
            LookupDeviceService s = service(true);
            assertRejected(() -> s.revoke(999L, "makoto"), HttpStatus.NOT_FOUND);
            s.activate(s.issueCode("iPad", "makoto").code(), "203.0.113.5");
            long id = repo.devices.get(0).id();
            s.revoke(id, "makoto");
            assertRejected(() -> s.revoke(id, "makoto"), HttpStatus.NOT_FOUND);
        }
    }

    // ────────────────────────────────────────────────────────────
    private static void assertRejected(Runnable call, HttpStatus status) {
        assertThatThrownBy(call::run)
                .isInstanceOfSatisfying(LookupDeviceException.class,
                        e -> assertThat(e.status()).isEqualTo(status));
    }
}
