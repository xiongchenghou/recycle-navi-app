package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.PcTraceRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 開単軌跡の受け口（大王 2026-10-22）。🔴 客の資料は原样で受けるが、秘密の欄・証件の影像・OCR の値は受けない。
 * 1 件が悪くても束の残りは受ける（営業を止めない側）。
 */
@DisplayName("開単軌跡: 受け口（上限・切り詰め・秘密の欄・時刻・操作員・開関）")
class PcTraceServiceTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final Instant NOW = Instant.parse("2026-10-22T01:00:00Z"); // JST 10:00
    private final PcTraceRepository repo = mock(PcTraceRepository.class);
    private final PcTraceService service =
            new PcTraceService(repo, new ObjectMapper(), Clock.fixed(NOW, JST));
    private final CurrentActor actor = new CurrentActor(7L, "k01", "山田", "OPERATOR", Set.of());
    private final UUID browser = UUID.randomUUID();

    @BeforeEach
    void stubRepo() {
        when(repo.loadSettings()).thenReturn(new PcTraceRepository.Settings(true, 90, null, null));
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
    }

    private static PcTraceService.EventIn ev(String type, String field, String target, String valueAfter,
                                             Map<String, Object> meta, long ts) {
        return new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "tab-1", null, null, false,
                type, target, field, "TYPED", null, valueAfter, meta, null, ts);
    }

    private static PcTraceService.EventIn ev(String type, long ts) {
        return ev(type, "remarks", "input[name=remarks]", "x", null, ts);
    }

    @SuppressWarnings("unchecked")
    private List<PcTraceRepository.Row> captured() {
        ArgumentCaptor<List<PcTraceRepository.Row>> cap = ArgumentCaptor.forClass(List.class);
        verify(repo).insertAll(cap.capture());
        return cap.getValue();
    }

    @Test
    @DisplayName("正しい件は受け、時刻は JST の壁時計で書く（DB DEFAULT に頼らない）")
    void acceptsAndWritesJst() {
        PcTraceService.Accepted out = service.append(actor, "abcd1234", browser,
                List.of(ev("FIELD", NOW.toEpochMilli() - 1000)));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(1, 0));
        PcTraceRepository.Row r = captured().get(0);
        assertThat(r.occurredAt()).isEqualTo(LocalDateTime.of(2026, 10, 22, 9, 59, 59));
        assertThat(r.receivedAt()).isEqualTo(LocalDateTime.of(2026, 10, 22, 10, 0));
        assertThat(r.clientTs()).isEqualTo(NOW.toEpochMilli() - 1000);
        assertThat(r.appVersion()).isEqualTo("abcd1234");
        assertThat(r.browserId()).isEqualTo(browser);
        assertThat(r.valueAfter()).isEqualTo("x");
    }

    @Test
    @DisplayName("201 件の束は 400（200 件ちょうどは通る）")
    void dropsBatchOver200() {
        List<PcTraceService.EventIn> over = new ArrayList<>();
        for (int i = 0; i < 201; i++) over.add(ev("FIELD", NOW.toEpochMilli()));
        assertThatThrownBy(() -> service.append(actor, "v1", browser, over))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
        verify(repo, never()).insertAll(anyList());

        List<PcTraceService.EventIn> exact = over.subList(0, 200);
        assertThat(service.append(actor, "v1", browser, exact).accepted()).isEqualTo(200);
    }

    @Test
    @DisplayName("長い値は 400 にせず前 2048 字で切って受ける（備考への貼り付け）")
    void truncatesLongValuesInsteadOfRejecting() {
        String big = "あ".repeat(5000);
        PcTraceService.EventIn e = new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "tab-1", null,
                null, false, "FIELD", "textarea", "remarks", "PASTED", big, big, null, null, NOW.toEpochMilli());
        PcTraceService.Accepted out = service.append(actor, "v1", browser, List.of(e));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(1, 0));
        PcTraceRepository.Row r = captured().get(0);
        assertThat(r.valueAfter()).hasSize(2048).isEqualTo(big.substring(0, 2048));
        assertThat(r.valueBefore()).hasSize(2048);
    }

    @Test
    @DisplayName("切り詰めでサロゲートペアを割らない・NUL 文字は除く（DB が束ごと拒むため）")
    void truncationKeepsPgSafeText() {
        String emoji = "a" + "😀".repeat(1500);   // 2048 字目がペアの前半に当たる
        PcTraceService.EventIn e = ev("FIELD", "remarks", "textarea", emoji, null, NOW.toEpochMilli());
        PcTraceService.EventIn nul = ev("FIELD", "remarks", "textarea", "a\u0000b", null, NOW.toEpochMilli());
        service.append(actor, "v1", browser, List.of(e, nul));
        List<PcTraceRepository.Row> rows = captured();
        String cut = rows.get(0).valueAfter();
        assertThat(Character.isHighSurrogate(cut.charAt(cut.length() - 1))).isFalse();
        assertThat(cut.length()).isLessThanOrEqualTo(2048);
        assertThat(rows.get(1).valueAfter()).isEqualTo("ab");
    }

    @Test
    @DisplayName("meta が 4KB を超えたら {\"truncated\":true} に置き換える（件は落とさない）")
    void truncatesMetaOver4KB() {
        PcTraceService.EventIn big = ev("CLICK", "x", "button", null, Map.of("blob", "z".repeat(5000)), NOW.toEpochMilli());
        PcTraceService.EventIn small = ev("CLICK", "x", "button", null, Map.of("n", 3), NOW.toEpochMilli());
        PcTraceService.Accepted out = service.append(actor, "v1", browser, List.of(big, small));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(2, 0));
        List<PcTraceRepository.Row> rows = captured();
        assertThat(rows.get(0).metaJson()).isEqualTo("{\"truncated\":true}");
        assertThat(rows.get(1).metaJson()).isEqualTo("{\"n\":3}");
    }

    @Test
    @DisplayName("🔴 秘密の欄（password・pin・one-time-code）の件は捨てる。普通の欄は通す")
    void dropsSecretFieldEvents() {
        PcTraceService.Accepted out = service.append(actor, "v1", browser, List.of(
                ev("FIELD", "loginPassword", "input", "s3cret", null, NOW.toEpochMilli()),
                ev("FIELD", "pin", "input", "1234", null, NOW.toEpochMilli()),
                ev("FIELD", "code", "input[autocomplete=one-time-code]", "9", null, NOW.toEpochMilli())));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(0, 3));
        verify(repo, never()).insertAll(anyList());

        PcTraceService.Accepted ok = service.append(actor, "v1", browser, List.of(
                ev("FIELD", "shippingMethod", "input[name=shippingMethod]", "x", null, NOW.toEpochMilli())));
        assertThat(ok.accepted()).isEqualTo(1);
    }

    @Test
    @DisplayName("知らない type・不正な値の出どころ・必須欠落の件は、その件だけ捨てる")
    void dropsMalformedEvents() {
        PcTraceService.EventIn unknown = ev("HACK", NOW.toEpochMilli());
        PcTraceService.EventIn badSource = new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "t",
                null, null, false, "FIELD", "a", "b", "WHATEVER", null, "v", null, null, NOW.toEpochMilli());
        PcTraceService.EventIn noUid = new PcTraceService.EventIn(null, UUID.randomUUID(), "t", null, null, false,
                "FIELD", "a", "b", "TYPED", null, "v", null, null, NOW.toEpochMilli());
        PcTraceService.EventIn noTrace = new PcTraceService.EventIn(UUID.randomUUID(), null, "t", null, null, false,
                "FIELD", "a", "b", "TYPED", null, "v", null, null, NOW.toEpochMilli());
        PcTraceService.EventIn noTs = new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "t", null,
                null, false, "FIELD", "a", "b", "TYPED", null, "v", null, null, null);
        PcTraceService.EventIn fine = ev("FIELD", NOW.toEpochMilli());
        PcTraceService.Accepted out = service.append(actor, "v1", browser,
                java.util.Arrays.asList(unknown, badSource, noUid, noTrace, noTs, null, fine));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(1, 6));
    }

    @Test
    @DisplayName("範囲外の停留は値だけ外して件は受ける・OCR の値は 1 字も持たない")
    void dwellAndOcrValues() {
        PcTraceService.EventIn badDwell = new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "t", null,
                null, false, "FIELD", "a", "b", "TYPED", null, "v", null, -5, NOW.toEpochMilli());
        PcTraceService.EventIn ocr = new PcTraceService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "t", null,
                UUID.randomUUID(), false, "FIELD", "a", "address", "OCR", "山田", "東京都港区", null, 800, NOW.toEpochMilli());
        service.append(actor, "v1", browser, List.of(badDwell, ocr));
        List<PcTraceRepository.Row> rows = captured();
        assertThat(rows.get(0).dwellMs()).isNull();
        assertThat(rows.get(1).valueSource()).isEqualTo("OCR");
        assertThat(rows.get(1).valueBefore()).isNull();
        assertThat(rows.get(1).valueAfter()).isNull();
        assertThat(rows.get(1).counterSessionId()).isNotNull();
        assertThat(rows.get(1).dwellMs()).isEqualTo(800);
    }

    @Test
    @DisplayName("端末の時計が 10 分以上ずれていたら occurred_at は受け取った時刻")
    void usesReceivedTimeWhenClientClockSkewOver10Minutes() {
        service.append(actor, "v1", browser, List.of(
                ev("FIELD", NOW.toEpochMilli() - 11 * 60 * 1000L),
                ev("FIELD", NOW.toEpochMilli() - 9 * 60 * 1000L)));
        List<PcTraceRepository.Row> rows = captured();
        assertThat(rows.get(0).occurredAt()).isEqualTo(rows.get(0).receivedAt());
        assertThat(rows.get(0).clientTs()).isEqualTo(NOW.toEpochMilli() - 11 * 60 * 1000L);   // 申告の値は残す
        assertThat(rows.get(1).occurredAt()).isEqualTo(LocalDateTime.of(2026, 10, 22, 9, 51));
    }

    @Test
    @DisplayName("操作員は JWT から引き直した actor の login_code（body の名乗りは使えない）")
    void writesOperatorLoginCodeFromActorNotFromBody() {
        service.append(actor, "v1", browser, List.of(ev("FIELD", NOW.toEpochMilli())));
        assertThat(captured().get(0).operatorLoginCode()).isEqualTo("k01");
    }

    @Test
    @DisplayName("記録が閉じている間は 1 件も書かず、全件を dropped に数える")
    void appendIsNoOpWhenDisabled() {
        when(repo.loadSettings()).thenReturn(new PcTraceRepository.Settings(false, 90, null, null));
        PcTraceService.Accepted out = service.append(actor, "v1", browser,
                List.of(ev("FIELD", NOW.toEpochMilli()), ev("CLICK", NOW.toEpochMilli())));
        assertThat(out).isEqualTo(new PcTraceService.Accepted(0, 2));
        verify(repo, never()).insertAll(anyList());
    }

    @Test
    @DisplayName("版が空・長すぎるときは切って受ける・browserId が無いと 400")
    void versionAndBrowser() {
        service.append(actor, "v".repeat(100), browser, List.of(ev("FIELD", NOW.toEpochMilli())));
        assertThat(captured().get(0).appVersion()).hasSize(48);
        assertThatThrownBy(() -> service.append(actor, "v1", null, List.of(ev("FIELD", NOW.toEpochMilli()))))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
    }

    @Test
    @DisplayName("保存日数は 1〜365 の外を 400 で断る")
    void settingsRange() {
        assertThatThrownBy(() -> service.updateSettings(actor, new PcTraceService.SettingsIn(true, 0)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
        assertThatThrownBy(() -> service.updateSettings(actor, new PcTraceService.SettingsIn(true, 366)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
        assertThatThrownBy(() -> service.updateSettings(actor, new PcTraceService.SettingsIn(null, 90)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
        verify(repo, never()).updateSettings(org.mockito.ArgumentMatchers.anyBoolean(),
                org.mockito.ArgumentMatchers.anyInt(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any());
    }
}
