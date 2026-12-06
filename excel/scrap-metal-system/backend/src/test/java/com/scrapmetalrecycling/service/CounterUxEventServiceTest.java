package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterUxEventRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * OCR 平板の使用統計（大王 2026-10-18「像 google 分析一样」）の受け口。
 * 🔴 <b>機械の語しか通さない</b> —— 氏名・住所・電話・証件の中身が紛れ込む隙間を、型ではなく受け口の白名単で塞ぐ。
 */
@DisplayName("OCR 使用統計: 事象の受け口（白名単・時刻・上限）")
class CounterUxEventServiceTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final Instant NOW = Instant.parse("2026-10-18T01:00:00Z"); // JST 10:00
    private final CounterUxEventRepository repo = mock(CounterUxEventRepository.class);
    private final CounterUxEventService service = new CounterUxEventService(repo, Clock.fixed(NOW, JST));
    private final UUID device = UUID.randomUUID();

    private static CounterUxEventService.EventIn ev(String type, String page, String control, Integer dwell, long ts) {
        return new CounterUxEventService.EventIn(UUID.randomUUID(), UUID.randomUUID(), type, page, control, dwell, ts, null, null);
    }

    @SuppressWarnings("unchecked")
    private List<CounterUxEventRepository.Row> captured() {
        ArgumentCaptor<List<CounterUxEventRepository.Row>> cap = ArgumentCaptor.forClass(List.class);
        verify(repo).insertAll(cap.capture());
        return cap.getValue();
    }

    @Test
    @DisplayName("正しい事象は受け、時刻は JST の壁時計で書く（DB DEFAULT に頼らない）")
    void acceptsMachineEvents() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        CounterUxEventService.Accepted out = service.append(device, "abcd1234",
                List.of(ev("PAGE_LEAVE", "p10", null, 4200, NOW.toEpochMilli() - 1000),
                        ev("FIELD_EDIT", "p11_phone", "phone", null, NOW.toEpochMilli())));
        assertThat(out.accepted()).isEqualTo(2);
        assertThat(out.dropped()).isZero();
        List<CounterUxEventRepository.Row> rows = captured();
        assertThat(rows.get(0).occurredAt()).isEqualTo(LocalDateTime.of(2026, 10, 18, 9, 59, 59));
        assertThat(rows.get(0).receivedAt()).isEqualTo(LocalDateTime.of(2026, 10, 18, 10, 0));
        assertThat(rows.get(0).dwellMs()).isEqualTo(4200);
        assertThat(rows.get(1).control()).isEqualTo("phone");
        assertThat(rows.get(1).appVersion()).isEqualTo("abcd1234");
    }

    @Test
    @DisplayName("🔴 控件名・頁名に自由文（氏名・電話・住所らしき物）が来たらその事象ごと捨てる")
    void dropsFreeText() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        CounterUxEventService.Accepted out = service.append(device, "v1", List.of(
                ev("TAP", "p10", "山田太郎", null, NOW.toEpochMilli()),
                ev("TAP", "p10", "090-1234-5678 ", null, NOW.toEpochMilli()),
                ev("TAP", "東京都港区", "profile-ok", null, NOW.toEpochMilli()),
                ev("TAP", "p10", "Yamada Taro", null, NOW.toEpochMilli()),
                ev("TAP", "p10", "a".repeat(49), null, NOW.toEpochMilli()),
                // 🔴 形は機械の語でも語彙に無い —— ローマ字の氏名・鍵盤の 1 字・知らない頁（#930 審査）
                ev("TAP", "p10", "yamada-taro", null, NOW.toEpochMilli()),
                ev("TAP", "p10", "phone-key-5", null, NOW.toEpochMilli()),
                ev("TAP", "yamada", "profile-ok", null, NOW.toEpochMilli()),
                ev("TAP", "p10", "profile-ok", null, NOW.toEpochMilli())));
        assertThat(out.accepted()).isEqualTo(1);
        assertThat(out.dropped()).isEqualTo(8);
        assertThat(captured()).extracting(CounterUxEventRepository.Row::control).containsExactly("profile-ok");
    }

    @Test
    @DisplayName("事象の種類は白名単だけ・停留は PAGE_LEAVE だけで 0〜1 時間")
    void typeAndDwell() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        CounterUxEventService.Accepted out = service.append(device, "v1", List.of(
                ev("NAME_TYPED", "p10", null, null, NOW.toEpochMilli()),
                ev("PAGE_LEAVE", "p10", null, -5, NOW.toEpochMilli()),
                ev("PAGE_LEAVE", "p10", null, null, NOW.toEpochMilli()),
                ev("PAGE_LEAVE", "p10", null, 3_600_001, NOW.toEpochMilli()),
                ev("TAP", "p10", "profile-ok", 500, NOW.toEpochMilli())));
        assertThat(out.dropped()).isEqualTo(4);
        assertThat(captured()).singleElement().satisfies(r -> assertThat(r.dwellMs()).isNull());
    }

    @Test
    @DisplayName("🔴 スロットの画面時間: slot-hidden の TAP だけ長さを保つ・slot-shown と他の TAP の長さは捨てる・範囲外は長さだけ落とす")
    void slotScreenDwell() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        service.append(device, "v1", List.of(
                ev("TAP", "p17", "slot-shown", 9, NOW.toEpochMilli()),
                ev("TAP", "p17", "slot-hidden", 12_345, NOW.toEpochMilli()),
                ev("TAP", "p17", "slot-hidden", -1, NOW.toEpochMilli()),
                ev("TAP", "p17", "slot", 500, NOW.toEpochMilli())));
        assertThat(captured()).extracting(CounterUxEventRepository.Row::control, CounterUxEventRepository.Row::dwellMs)
                .containsExactly(tuple("slot-shown", null), tuple("slot-hidden", 12_345), tuple("slot-hidden", null), tuple("slot", null));
    }

    @Test
    @DisplayName("スロットの画面時間の端: 上限ちょうどは保つ・上限を超えたら長さだけ落とす・TAP 以外は slot-hidden でも長さを持たない")
    void slotScreenDwellEdges() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        service.append(device, "v1", List.of(
                ev("TAP", "p17", "slot-hidden", CounterUxEventService.MAX_DWELL_MS, NOW.toEpochMilli()),
                ev("TAP", "p17", "slot-hidden", CounterUxEventService.MAX_DWELL_MS + 1, NOW.toEpochMilli()),
                ev("BACK", "p17", "slot-hidden", 5_000, NOW.toEpochMilli())));
        assertThat(captured()).extracting(CounterUxEventRepository.Row::eventType, CounterUxEventRepository.Row::dwellMs)
                .containsExactly(tuple("TAP", CounterUxEventService.MAX_DWELL_MS), tuple("TAP", null), tuple("BACK", null));
    }

    @Test
    @DisplayName("声（VOICE）は「句.言語.結果」の掛け合わせだけ受け、長さは任意・範囲外は長さだけ落とす（大王 2026-10-22）")
    void voiceEvents() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        CounterUxEventService.Accepted out = service.append(device, "v1", List.of(
                ev("VOICE", "p17", "p17.ja.cut", 1500, NOW.toEpochMilli()),
                ev("VOICE", "p09", "take_back.en.start", null, NOW.toEpochMilli()),
                ev("VOICE", "p16", "p16.ja.ended", 3_600_001, NOW.toEpochMilli()),
                // 捨てる: 控件名なし・ふつうの控件名・列挙に無い句／言語／結果・声の名をふつうの事象で名乗る
                ev("VOICE", "p17", null, null, NOW.toEpochMilli()),
                ev("VOICE", "p17", "profile-ok", null, NOW.toEpochMilli()),
                ev("VOICE", "p17", "p99.ja.cut", null, NOW.toEpochMilli()),
                ev("VOICE", "p17", "p17.zh.cut", null, NOW.toEpochMilli()),
                ev("VOICE", "p17", "p17.ja.played", null, NOW.toEpochMilli()),
                ev("TAP", "p17", "p17.ja.cut", null, NOW.toEpochMilli())));
        assertThat(out.accepted()).isEqualTo(3);
        assertThat(out.dropped()).isEqualTo(6);
        assertThat(captured()).extracting(CounterUxEventRepository.Row::control, CounterUxEventRepository.Row::dwellMs)
                .containsExactly(tuple("p17.ja.cut", 1500), tuple("take_back.en.start", null), tuple("p16.ja.ended", null));
    }

    private static CounterUxEventService.EventIn api(String control, Integer ms, Integer srv, Integer status) {
        return new CounterUxEventService.EventIn(UUID.randomUUID(), UUID.randomUUID(), "API", "p09", control, ms,
                NOW.toEpochMilli(), srv, status);
    }

    @Test
    @DisplayName("接口の待ち（API・無感監視 第 4 歩）は白名単の接口名と全体の ms が要る。サーバー ms・状態は範囲外なら値だけ落とす")
    void apiEvents() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        CounterUxEventService.Accepted out = service.append(device, "v1", List.of(
                api("api:confirm", 840, 120, 200),
                api("api:registration.resolve-document", 3200, null, 0),
                api("api:postal.code", 90, 600_001, 600),
                // 捨てる: 白名単に無い接口（長ポーリング・問い合わせつき・住所らしき物）・ms が無い／負／10 分超・ふつうの控件名
                api("api:poll", 25_000, 1, 200),
                api("api:postal.code?code=1234567", 90, 10, 200),
                api("api:tokyo-minato", 90, 10, 200),
                api("api:confirm", null, 10, 200),
                api("api:confirm", -1, 10, 200),
                api("api:confirm", 600_001, 10, 200),
                api("profile-ok", 100, 10, 200),
                // API 以外の事象は接口名を名乗っても受けない・サーバー ms は API 以外では書かない
                ev("TAP", "p09", "api:confirm", null, NOW.toEpochMilli()),
                new CounterUxEventService.EventIn(UUID.randomUUID(), null, "TAP", "p09", "profile-ok", null,
                        NOW.toEpochMilli(), 55, 200)));
        assertThat(out.accepted()).isEqualTo(4);
        assertThat(out.dropped()).isEqualTo(8);
        assertThat(captured()).extracting(CounterUxEventRepository.Row::eventType, CounterUxEventRepository.Row::control,
                        CounterUxEventRepository.Row::dwellMs, CounterUxEventRepository.Row::serverMs,
                        CounterUxEventRepository.Row::httpStatus)
                .containsExactly(tuple("API", "api:confirm", 840, 120, 200),
                        tuple("API", "api:registration.resolve-document", 3200, null, 0),
                        tuple("API", "api:postal.code", 90, null, null),
                        tuple("TAP", "profile-ok", null, null, null));
    }

    @Test
    @DisplayName("端末の時計が 10 分以上狂っていたら受け取った時刻で書く")
    void clampsSkewedClock() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        service.append(device, "v1", List.of(ev("TAP", "p10", "profile-ok", null, NOW.toEpochMilli() - 86_400_000L)));
        assertThat(captured().get(0).occurredAt()).isEqualTo(LocalDateTime.of(2026, 10, 18, 10, 0));
    }

    @Test
    @DisplayName("1 回に受けるのは 200 件まで・版は機械の語でなければ unknown")
    void batchCapAndVersion() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        List<CounterUxEventService.EventIn> many = new ArrayList<>();
        for (int i = 0; i < 250; i++) many.add(ev("TAP", "p10", "profile-ok", null, NOW.toEpochMilli()));
        CounterUxEventService.Accepted out = service.append(device, "<script>", many);
        assertThat(out.accepted()).isEqualTo(200);
        assertThat(out.dropped()).isEqualTo(50);
        assertThat(captured()).allSatisfy(r -> assertThat(r.appVersion()).isEqualTo("unknown"));
    }

    @Test
    @DisplayName("🔴 版に数字が 5 桁以上続けば unknown（番号の紛れ込み）・4 桁までの版はそのまま残す")
    void versionWithDigitRunIsUnknown() {
        when(repo.insertAll(anyList())).thenAnswer(i -> ((List<?>) i.getArgument(0)).size());
        // 形は機械の語（MACHINE_WORD を通る）なので、落とせるのは DIGIT_RUN だけ
        service.append(device, "v1-12345678", List.of(ev("TAP", "p10", "profile-ok", null, NOW.toEpochMilli())));
        service.append(device, "v1-1234", List.of(ev("TAP", "p10", "profile-ok", null, NOW.toEpochMilli())));
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<CounterUxEventRepository.Row>> cap = ArgumentCaptor.forClass(List.class);
        verify(repo, org.mockito.Mockito.times(2)).insertAll(cap.capture());
        assertThat(cap.getAllValues().get(0)).singleElement()
                .satisfies(r -> assertThat(r.appVersion()).isEqualTo(CounterUxEventService.UNKNOWN_VERSION));
        assertThat(cap.getAllValues().get(1)).singleElement()
                .satisfies(r -> assertThat(r.appVersion()).isEqualTo("v1-1234"));
    }

    @Test
    @DisplayName("空・null の束は DB を触らない")
    void emptyBatch() {
        assertThat(service.append(device, "v1", null).accepted()).isZero();
        assertThat(service.append(device, "v1", List.of()).accepted()).isZero();
        verify(repo, never()).insertAll(any());
    }
}
