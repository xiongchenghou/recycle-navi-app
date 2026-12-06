package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.service.face.CounterFaceSearchService.Card;
import com.scrapmetalrecycling.service.face.CounterFaceSearchService.Hit;
import com.scrapmetalrecycling.service.face.FaceInspector.SeenFace;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 顔で探す（大王 2026-11-23）: 操作員が PC で始め、お客様が「はじめる」を押し、<b>有効な顔が写った時だけ</b>探す。
 * 画像は "good" / "far" などの字で表す（偽の関所がその字を読む）。
 */
class CounterFaceLookupServiceTest {
    static final SeenFace GOOD = new SeenFace(0.35, 0.25, 0.30, 0.45, 0, 0, 70, 80, false);
    static final SeenFace FAR = new SeenFace(0.45, 0.4, 0.08, 0.12, 0, 0, 70, 80, false);
    static final SeenFace SIDE = new SeenFace(0.35, 0.25, 0.30, 0.45, 50, 0, 70, 80, false);
    static final SeenFace DARK = new SeenFace(0.35, 0.25, 0.30, 0.45, 0, 0, 10, 80, false);
    static final SeenFace MASK = new SeenFace(0.35, 0.25, 0.30, 0.45, 0, 0, 70, 80, true);

    /** 画像の字 → 写っている顔。"boom" はエンジンの失敗 */
    final class FakeInspector implements FaceInspector {
        boolean configured = true;
        int calls;
        Runnable during = () -> { };

        @Override public boolean isConfigured() { return configured; }

        @Override public List<SeenFace> inspect(byte[] jpeg) {
            calls++;
            during.run();
            return switch (new String(jpeg)) {
                case "good", "good2" -> List.of(GOOD);
                case "sharp" -> List.of(new SeenFace(0.35, 0.25, 0.30, 0.45, 0, 0, 70, 95, false));
                case "blur" -> List.of(new SeenFace(0.35, 0.25, 0.30, 0.45, 0, 0, 70, 20, false));
                case "none" -> List.of();
                case "far" -> List.of(FAR);
                case "two" -> List.of(GOOD, new SeenFace(0.7, 0.3, 0.2, 0.4, 0, 0, 70, 80, false));
                case "side" -> List.of(SIDE);
                case "dark" -> List.of(DARK);
                case "mask" -> List.of(MASK);
                default -> throw new FaceMatcher.FaceEngineException("boom", null);
            };
        }
    }

    /** 探す処理を「後で流す」ための実行器（探している最中の段を見るため） */
    static final class Later implements Executor {
        final Deque<Runnable> queue = new ArrayDeque<>();
        @Override public void execute(Runnable r) { queue.add(r); }
        void runAll() { while (!queue.isEmpty()) queue.poll().run(); }
    }

    static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-11-23T01:00:00Z");
        void advance(Duration d) { now = now.plus(d); }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Tokyo"); }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    final FakeInspector inspector = new FakeInspector();
    final CounterFaceSearchService search = mock(CounterFaceSearchService.class);
    final CounterFaceSearchSettings settings = mock(CounterFaceSearchSettings.class);
    final Later later = new Later();
    final MutableClock clock = new MutableClock();
    final CounterFaceLookupService svc = new CounterFaceLookupService(inspector, search, settings, later, clock, FaceGate.Limits.DEFAULT);

    final UUID ipad = UUID.randomUUID();
    final UUID otherIpad = UUID.randomUUID();
    final Hit hit = new Hit(7L, null, 96.4, "ID_DOCUMENT");
    final Card card = new Card(7L, null, false, "山田 太郎", "ヤマダ タロウ", null, null, "運転免許証", "1234", "川口市",
            3, "2026-10-01", List.of(), 96.4, "ID_DOCUMENT");

    @BeforeEach void setUp() {
        when(search.lookupActive()).thenReturn(true);
        when(settings.read()).thenReturn(new CounterFaceSearchSettings.Value(true, null, false, 20, "AUTO"));
        when(search.find(any())).thenReturn(List.of(hit));
        when(search.cards(List.of(hit))).thenReturn(List.of(card));
        when(search.cards(List.of())).thenReturn(List.of());
    }

    static byte[] img(String s) { return s.getBytes(); }

    UUID begun() {
        UUID id = svc.start(ipad);
        svc.deliver(ipad);
        svc.signal(ipad, id, CounterFaceLookupService.BEGIN, null);
        return id;
    }

    String stage(UUID id) { return svc.view(id).orElseThrow().stage(); }

    @Test @DisplayName("続けて合格した 2 枚のうち、くっきりした方で探す（同じなら新しい方・大王 2026-11-25）")
    void searchesWithTheSharperOfTheTwo() {
        UUID id = begun();
        svc.frame(ipad, id, img("sharp"));
        assertThat(svc.frame(ipad, id, img("blur")).stage()).isEqualTo("MATCHING");
        assertThat(svc.probePhoto(id)).hasValue(img("sharp"));
        later.runAll();
        verify(search).find(img("sharp"));

        UUID id2 = begun();
        svc.frame(ipad, id2, img("blur"));
        svc.frame(ipad, id2, img("sharp"));
        assertThat(svc.probePhoto(id2)).hasValue(img("sharp"));
    }

    @Test @DisplayName("🔴 途切れたら前の合格の 1 枚は使わない・終わったら控えも残さない")
    void candidateShotIsDroppedWhenTheStreakBreaksOrEnds() {
        UUID id = begun();
        svc.frame(ipad, id, img("sharp"));
        assertThat(svc.heldPhotos()).isEqualTo(1);
        svc.frame(ipad, id, img("side"));
        assertThat(svc.heldPhotos()).isZero();
        svc.frame(ipad, id, img("blur"));
        svc.frame(ipad, id, img("good"));
        assertThat(svc.probePhoto(id)).hasValue(img("good"));

        UUID id2 = begun();
        svc.frame(ipad, id2, img("sharp"));
        svc.signal(ipad, id2, CounterFaceLookupService.GIVE_UP, null);
        assertThat(svc.heldPhotos()).isZero();

        UUID id3 = begun();
        svc.frame(ipad, id3, img("sharp"));
        svc.close(id3);
        assertThat(svc.heldPhotos()).isZero();
    }

    @Test @DisplayName("終わるときに数字だけ 1 行: 枚数・判定ごとの回数・顔の大きさ（写真・点・顧客は入れない）")
    void summaryIsNumbersOnly() {
        UUID id = begun();
        svc.frame(ipad, id, img("far"));
        svc.frame(ipad, id, img("none"));
        svc.frame(ipad, id, img("good"));
        assertThat(svc.summaryOf(id)).isEqualTo("frames=3 NONE=1 FAR=1 OK=1 maxFace=0.450");
    }

    @Test @DisplayName("遠くて通らなかった 1 枚の大きさも数字に残す（店で 1.2m を測るため）")
    void summaryKeepsTheSizeOfFarFaces() {
        UUID id = begun();
        svc.frame(ipad, id, img("far"));
        assertThat(svc.summaryOf(id)).isEqualTo("frames=1 FAR=1 maxFace=0.120");
    }

    // ── 始まり ───────────────────────────────────────────

    @Test @DisplayName("開関が閉じている・エンジンが off なら始められない（A の開関は見ない）")
    void cannotStartWhenOff() {
        when(search.lookupActive()).thenReturn(false);
        assertThat(svc.active()).isFalse();
        assertThatThrownBy(() -> svc.start(ipad)).isInstanceOf(CounterFaceLookupService.LookupUnavailableException.class);
        when(search.lookupActive()).thenReturn(true);
        inspector.configured = false;
        assertThatThrownBy(() -> svc.start(ipad)).isInstanceOf(CounterFaceLookupService.LookupUnavailableException.class);
        inspector.configured = true;
        assertThat(svc.active()).isTrue(); // settings の checkEnabled=false（A は閉じている）のまま動く
        assertThat(svc.start(ipad)).isNotNull();
    }

    @Test @DisplayName("PC が始める → iPad に届くまでは「届いていない」。届いたら PC に分かる")
    void ipadSeenAfterDelivery() {
        UUID id = svc.start(ipad);
        var v = svc.view(id).orElseThrow();
        assertThat(v.stage()).isEqualTo("WAITING");
        assertThat(v.ipadSeen()).isFalse();
        assertThat(svc.deliver(otherIpad).id()).isNull(); // 別の iPad には出さない
        assertThat(svc.view(id).orElseThrow().ipadSeen()).isFalse();
        var a = svc.deliver(ipad);
        assertThat(a.id()).isEqualTo(id);
        assertThat(a.stage()).isEqualTo("WAITING");
        assertThat(a.alignSeconds()).isEqualTo(20);
        assertThat(svc.view(id).orElseThrow().ipadSeen()).isTrue();
    }

    @Test @DisplayName("始まる（BEGIN）まで 1 枚も見ない")
    void noFrameBeforeBegin() {
        UUID id = svc.start(ipad);
        var r = svc.frame(ipad, id, img("good"));
        assertThat(r.stage()).isEqualTo("WAITING");
        assertThat(r.verdict()).isNull();
        assertThat(inspector.calls).isZero();
        verify(search, never()).find(any());
    }

    // ── 関所 ─────────────────────────────────────────────

    @Test @DisplayName("誰も居ない・遠い・お二人・横向き・暗い・マスクの間は、直し方だけ返して探さない")
    void badFramesNeverSearch() {
        UUID id = begun();
        String[][] cases = { {"none", "NONE"}, {"far", "FAR"}, {"two", "TWO"}, {"side", "SIDE"}, {"dark", "DARK"}, {"mask", "MASK"} };
        for (String[] c : cases) {
            var r = svc.frame(ipad, id, img(c[0]));
            assertThat(r.verdict()).as(c[0]).isEqualTo(c[1]);
            assertThat(r.stage()).isEqualTo("ALIGNING");
            assertThat(svc.view(id).orElseThrow().hint()).isEqualTo(c[1]); // PC にも今の様子が出る
        }
        later.runAll();
        verify(search, never()).find(any());
        assertThat(svc.view(id).orElseThrow().probe()).isFalse();
        assertThat(svc.probePhoto(id)).isEmpty();
    }

    @Test @DisplayName("合格が 1 枚だけでは撮らない。続けて 2 枚目で撮って、その 1 枚で探す")
    void twoGoodFramesInARowCapture() {
        UUID id = begun();
        var first = svc.frame(ipad, id, img("good"));
        assertThat(first.verdict()).isEqualTo("OK");
        assertThat(first.stage()).isEqualTo("ALIGNING");
        assertThat(first.checks()).isEqualTo(new FaceGate.Checks(true, true, true, true, true));
        svc.frame(ipad, id, img("side")); // 途中で横を向いたら数え直す
        assertThat(svc.frame(ipad, id, img("good")).stage()).isEqualTo("ALIGNING");
        assertThat(later.queue).isEmpty();

        var second = svc.frame(ipad, id, img("good2"));
        assertThat(second.stage()).isEqualTo("MATCHING");
        assertThat(stage(id)).isEqualTo("MATCHING");
        assertThat(svc.probePhoto(id)).hasValue(img("good2"));
        later.runAll();
        verify(search).find(img("good2")); // 探すのは撮った 1 枚
        verify(search, times(1)).find(any());

        var v = svc.view(id).orElseThrow();
        assertThat(v.stage()).isEqualTo("FOUND");
        assertThat(v.candidates()).containsExactly(card);
        assertThat(v.searchedAt()).isNotNull();
        assertThat(v.hint()).isNull();
        // 撮った後に届いた 1 枚はもう見ない
        int calls = inspector.calls;
        assertThat(svc.frame(ipad, id, img("good")).verdict()).isNull();
        assertThat(inspector.calls).isEqualTo(calls);
    }

    UUID found() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        return id;
    }

    static Card cardOf(long id, String name, double sim, List<com.scrapmetalrecycling.dto.PlateHistoryEntry> cars) {
        return new Card(id, null, false, name, null, null, null, "運転免許証", "1234", "川口市", 23, "2026-11-28", cars, sim, "COUNTER");
    }

    static com.scrapmetalrecycling.dto.PlateHistoryEntry car(String no) {
        var e = new com.scrapmetalrecycling.dto.PlateHistoryEntry();
        e.setPlateNo(no);
        return e;
    }

    @Test @DisplayName("🔴 1 人に絞れた時だけ iPad へ名字・前回の日・回数・車番の下 2 桁（大王 2026-12-04）。候補の一覧・似ている度合いは入らない")
    void ipadGetsOnlyTheGreetingOfOneConfidentMatch() {
        Card one = cardOf(7L, "山田　太郎", 98.2, List.of(car("1212"), car("88")));
        when(search.cards(List.of(hit))).thenReturn(List.of(one));
        found();
        var a = svc.deliver(ipad);
        assertThat(a.stage()).isEqualTo("FOUND");
        assertThat(a.result()).isEqualTo("ONE");
        assertThat(a.greeting()).isEqualTo(new CounterFaceLookupService.Greeting("山田", "2026-11-28", "12"));
        assertThat(a.answer()).isNull();
        assertThat(CounterFaceLookupService.AgentView.class.getRecordComponents()).extracting(c -> c.getName())
                .containsExactly("off", "id", "stage", "alignSeconds", "cameraSide", "result", "greeting", "answer");
        assertThat(CounterFaceLookupService.Greeting.class.getRecordComponents()).extracting(c -> c.getName())
                .containsExactly("name", "lastVisit", "plateTail"); // 🔴 来店回数は iPad へ送らない（大王 2026-12-04）
    }

    @Test @DisplayName("🔴 自信が低い・2 人目が近い・見つからない時は名前を出さない（MANY / NONE）")
    void noNameUnlessConfident() {
        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 93.0, List.of())));
        found();
        assertThat(svc.deliver(ipad).result()).isEqualTo("MANY");
        assertThat(svc.deliver(ipad).greeting()).isNull();

        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 98.0, List.of()), cardOf(8L, "田中 一郎", 94.0, List.of())));
        found();
        assertThat(svc.deliver(ipad).result()).isEqualTo("MANY");
        assertThat(svc.deliver(ipad).greeting()).isNull();

        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 99.0, List.of()), cardOf(8L, "田中 一郎", 90.0, List.of())));
        found();
        assertThat(svc.deliver(ipad).result()).isEqualTo("ONE");

        when(search.find(any())).thenReturn(List.of());
        found();
        assertThat(svc.deliver(ipad).result()).isEqualTo("NONE");
        assertThat(svc.deliver(ipad).greeting()).isNull();
    }

    @Test @DisplayName("「はい」で PC にその方が渡る・一度答えたら変えられない・「いいえ」は誰も渡さない")
    void customerAnswer() {
        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 98.0, List.of())));
        UUID id = found();
        assertThat(svc.view(id).orElseThrow().confirmedCustomerId()).isNull();
        assertThat(svc.signal(ipad, id, CounterFaceLookupService.CONFIRM, null).answer()).isEqualTo("YES");
        var v = svc.view(id).orElseThrow();
        assertThat(v.answer()).isEqualTo("YES");
        assertThat(v.confirmedCustomerId()).isEqualTo(7L);
        assertThatThrownBy(() -> svc.signal(ipad, id, CounterFaceLookupService.DENY, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        // iPad の長い poll は、段が同じでも答えが入ったら返る
        assertThat(svc.changedFor(ipad, id, "FOUND", "FOUND+G")).isTrue();
        assertThat(svc.changedFor(ipad, id, "FOUND", "FOUND+G:YES")).isFalse();
        // PC が入れて閉じた後も「確認できました」の名前は残る
        svc.close(id);
        assertThat(svc.deliver(ipad).greeting()).isNotNull();

        UUID id2 = found();
        svc.signal(ipad, id2, CounterFaceLookupService.DENY, null);
        var v2 = svc.view(id2).orElseThrow();
        assertThat(v2.answer()).isEqualTo("NO");
        assertThat(v2.confirmedCustomerId()).isNull();
        assertThat(v2.candidates()).hasSize(1); // PC は今まで通り候補を並べる
    }

    @Test @DisplayName("🔴 PC が答えを待たずに閉じたら iPad の名前は引っ込む・答えも受けない／名前を出していない結果には答えられない")
    void greetingWithdrawnWhenPcCloses() {
        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 98.0, List.of())));
        UUID id = found();
        assertThat(svc.changedFor(ipad, id, "FOUND", "FOUND+G")).isFalse();
        svc.close(id);
        // 段は FOUND のまま: 印で比べる iPad には知らせる（段だけの古い iPad には知らせない）
        assertThat(svc.changedFor(ipad, id, "FOUND", "FOUND+G")).isTrue();
        assertThat(svc.changedFor(ipad, id, "FOUND", null)).isFalse();
        assertThat(svc.deliver(ipad).result()).isEqualTo("ONE");
        assertThat(svc.deliver(ipad).greeting()).isNull();
        assertThatThrownBy(() -> svc.signal(ipad, id, CounterFaceLookupService.CONFIRM, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);

        when(search.cards(List.of(hit))).thenReturn(List.of(cardOf(7L, "山田 太郎", 90.0, List.of())));
        UUID id2 = found();
        assertThatThrownBy(() -> svc.signal(ipad, id2, CounterFaceLookupService.CONFIRM, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
    }

    @Test @DisplayName("名字は空白で分けた最初の語だけ・分けられない名前と法人そのものは出さない・法人の担当者は担当者の名字")
    void familyNameRules() {
        assertThat(CounterFaceLookupService.familyName("山田 太郎")).isEqualTo("山田");
        assertThat(CounterFaceLookupService.familyName(" 山田　太郎 ")).isEqualTo("山田");
        assertThat(CounterFaceLookupService.familyName("山田太郎")).isNull();
        assertThat(CounterFaceLookupService.familyName(null)).isNull();
        Card corp = new Card(9L, null, true, "株式会社 山田商店", null, null, null, null, null, null, 1, null, List.of(), 99, "COUNTER");
        assertThat(CounterFaceLookupService.greetingOf(corp).name()).isNull();
        Card driver = new Card(9L, 3L, true, "株式会社 山田商店", null, "佐藤 次郎", null, null, null, null, 1, null, List.of(), 99, "COUNTER");
        assertThat(CounterFaceLookupService.greetingOf(driver).name()).isEqualTo("佐藤");
        assertThat(CounterFaceLookupService.plateTail("１２３４")).isEqualTo("34");
        assertThat(CounterFaceLookupService.plateTail("8")).isEqualTo("8");
        assertThat(CounterFaceLookupService.plateTail("-")).isNull();
    }

    @Test @DisplayName("カメラの位置は設定から読む・読めない／知らない値は AUTO")
    void cameraSideFromSettings() {
        when(settings.read()).thenReturn(new CounterFaceSearchSettings.Value(true, null, false, 20, "RIGHT"));
        begun();
        assertThat(svc.deliver(ipad).cameraSide()).isEqualTo("RIGHT");
        when(settings.read()).thenReturn(new CounterFaceSearchSettings.Value(true, null, false, 20, "SIDEWAYS"));
        assertThat(svc.deliver(ipad).cameraSide()).isEqualTo("AUTO");
        when(settings.read()).thenThrow(new RuntimeException("db down"));
        assertThat(svc.deliver(ipad).cameraSide()).isEqualTo("AUTO");
        assertThat(svc.deliver(ipad).alignSeconds()).isEqualTo(CounterFaceSearchSettings.ALIGN_DEFAULT);
    }

    @Test @DisplayName("似ている方が居なければ NOT_FOUND・顔庫が失敗したら ERROR（どちらも候補なし）")
    void notFoundAndError() {
        when(search.find(any())).thenReturn(List.of());
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        assertThat(stage(id)).isEqualTo("NOT_FOUND");
        assertThat(svc.view(id).orElseThrow().candidates()).isEmpty();

        when(search.find(any())).thenThrow(new FaceMatcher.FaceEngineException("down", null));
        UUID id2 = begun();
        svc.frame(ipad, id2, img("good"));
        svc.frame(ipad, id2, img("good"));
        later.runAll();
        assertThat(stage(id2)).isEqualTo("ERROR");
        assertThat(svc.view(id2).orElseThrow().candidates()).isEmpty();
    }

    @Test @DisplayName("関所のエンジンが続けて 3 回失敗したら ERROR で終える（1〜2 回は続ける）")
    void engineFailuresEndTheLookup() {
        UUID id = begun();
        svc.frame(ipad, id, img("boom"));
        svc.frame(ipad, id, img("boom"));
        assertThat(stage(id)).isEqualTo("ALIGNING");
        svc.frame(ipad, id, img("far")); // 1 回通れば数え直す
        svc.frame(ipad, id, img("boom"));
        svc.frame(ipad, id, img("boom"));
        assertThat(stage(id)).isEqualTo("ALIGNING");
        assertThat(svc.frame(ipad, id, img("boom")).stage()).isEqualTo("ERROR");
        verify(search, never()).find(any());
    }

    // ── 時間切れ・やめる ───────────────────────────────────

    @Test @DisplayName("設定の秒数（20 秒）＋猶予のうちに合格しなければ NO_SHOT。探さない")
    void alignTimeout() {
        UUID id = begun();
        svc.frame(ipad, id, img("far"));
        clock.advance(Duration.ofSeconds(25)); // 20 + 猶予 5 ちょうどはまだ
        assertThat(stage(id)).isEqualTo("ALIGNING");
        clock.advance(Duration.ofSeconds(1));
        assertThat(stage(id)).isEqualTo("NO_SHOT");
        assertThat(svc.frame(ipad, id, img("good")).verdict()).isNull();
        verify(search, never()).find(any());
    }

    @Test @DisplayName("秒数は設定から読む（45 秒にしたら 45 秒待つ）")
    void alignSecondsFromSettings() {
        when(settings.read()).thenReturn(new CounterFaceSearchSettings.Value(true, null, false, 45, "AUTO"));
        UUID id = begun();
        assertThat(svc.deliver(ipad).alignSeconds()).isEqualTo(45);
        clock.advance(Duration.ofSeconds(50));
        assertThat(stage(id)).isEqualTo("ALIGNING");
        clock.advance(Duration.ofSeconds(1));
        assertThat(stage(id)).isEqualTo("NO_SHOT");
    }

    @Test @DisplayName("時間切れの後「もう一度」で撮り直せる（合格の数は数え直す）")
    void retryAfterTimeout() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.signal(ipad, id, CounterFaceLookupService.GIVE_UP, null);
        assertThat(stage(id)).isEqualTo("NO_SHOT");
        svc.signal(ipad, id, CounterFaceLookupService.BEGIN, null);
        assertThat(stage(id)).isEqualTo("ALIGNING");
        assertThat(svc.frame(ipad, id, img("good")).stage()).isEqualTo("ALIGNING"); // 前の 1 枚は数えない
        assertThat(svc.frame(ipad, id, img("good")).stage()).isEqualTo("MATCHING");
    }

    @Test @DisplayName("🔴 撮れなかった後に PC が閉じたら、iPad の「もう一度」は通らない（閉じた後に撮らない・探さない）")
    void closedLookupCannotRetry() {
        UUID id = begun();
        svc.signal(ipad, id, CounterFaceLookupService.GIVE_UP, null);
        assertThat(stage(id)).isEqualTo("NO_SHOT");
        svc.close(id); // 操作員が伝票のタブを閉じた
        int before = inspector.calls;
        for (String action : List.of(CounterFaceLookupService.BEGIN, CounterFaceLookupService.DECLINE,
                CounterFaceLookupService.GIVE_UP, CounterFaceLookupService.CAMERA_FAILED)) {
            assertThatThrownBy(() -> svc.signal(ipad, id, action, null))
                    .as(action).isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        }
        assertThat(svc.deliver(ipad).stage()).isEqualTo("NO_SHOT"); // 撮り直しの段へ戻っていない
        assertThat(svc.frame(ipad, id, img("good")).verdict()).isNull();
        assertThat(svc.frame(ipad, id, img("good")).verdict()).isNull();
        assertThat(inspector.calls).isEqualTo(before);
        assertThat(later.queue).isEmpty();
        verify(search, never()).find(any());
    }

    @Test @DisplayName("「もう一度」でカメラが開かなかったら CAMERA_FAILED（PC に理由が出る）。撮り直しの猶予を過ぎたら受けない")
    void cameraFailureOnRetry() {
        UUID id = begun();
        svc.signal(ipad, id, CounterFaceLookupService.GIVE_UP, null);
        assertThat(svc.signal(ipad, id, CounterFaceLookupService.CAMERA_FAILED, "NotReadableError").stage()).isEqualTo("CAMERA_FAILED");
        assertThat(stage(id)).isEqualTo("CAMERA_FAILED");

        UUID late = begun();
        svc.signal(ipad, late, CounterFaceLookupService.GIVE_UP, null);
        clock.advance(CounterFaceLookupService.RETRY_WINDOW.plusSeconds(1));
        assertThatThrownBy(() -> svc.signal(ipad, late, CounterFaceLookupService.CAMERA_FAILED, "NotReadableError"))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        assertThat(stage(late)).isEqualTo("NO_SHOT");
    }

    @Test @DisplayName("「ご案内」のまま 2 分誰も押さなければ止まる")
    void introTimeout() {
        UUID id = svc.start(ipad);
        clock.advance(Duration.ofSeconds(120));
        assertThat(stage(id)).isEqualTo("WAITING");
        clock.advance(Duration.ofSeconds(1));
        assertThat(stage(id)).isEqualTo("NO_SHOT");
        assertThatThrownBy(() -> svc.signal(ipad, id, CounterFaceLookupService.GIVE_UP, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
    }

    @Test @DisplayName("お客様が「使わない」→ DECLINED。カメラが開かない → CAMERA_FAILED。どちらも 1 枚も探さない")
    void declineAndCameraFailure() {
        UUID id = svc.start(ipad);
        assertThat(svc.signal(ipad, id, CounterFaceLookupService.DECLINE, null).stage()).isEqualTo("DECLINED");
        UUID id2 = begun();
        assertThat(svc.signal(ipad, id2, CounterFaceLookupService.CAMERA_FAILED, "NotAllowedError").stage()).isEqualTo("CAMERA_FAILED");
        assertThat(svc.frame(ipad, id2, img("good")).verdict()).isNull();
        verify(search, never()).find(any());
        assertThatThrownBy(() -> svc.signal(ipad, id2, "SOMETHING", null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test @DisplayName("1 回の探索で関所に通すのは 90 枚まで（費用の頭打ち）")
    void frameCap() {
        when(settings.read()).thenReturn(new CounterFaceSearchSettings.Value(true, null, false, 60, "AUTO"));
        UUID id = begun();
        for (int i = 0; i < CounterFaceLookupService.MAX_FRAMES; i++) {
            assertThat(svc.frame(ipad, id, img("far")).stage()).isEqualTo("ALIGNING");
        }
        assertThat(svc.frame(ipad, id, img("good")).stage()).isEqualTo("NO_SHOT");
        assertThat(inspector.calls).isEqualTo(CounterFaceLookupService.MAX_FRAMES);
    }

    // ── 止める・閉じる・捨てる ──────────────────────────────

    @Test @DisplayName("PC が止めたら iPad は STOPPED を受け取り、PC からは見えなくなる")
    void stopFromPc() {
        UUID id = begun();
        svc.close(id);
        assertThat(svc.view(id)).isEmpty();
        assertThat(svc.deliver(ipad).stage()).isEqualTo("STOPPED");
        assertThatThrownBy(() -> svc.signal(ipad, id, CounterFaceLookupService.BEGIN, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        assertThat(svc.frame(ipad, id, img("good")).verdict()).isNull();
        svc.close(id); // 何度呼んでもよい
        svc.close(UUID.randomUUID());
    }

    @Test @DisplayName("探している最中に PC が止めたら、返ってきた候補は捨てる")
    void stopWhileMatching() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        svc.close(id);
        later.runAll();
        assertThat(svc.view(id)).isEmpty();
        assertThat(svc.deliver(ipad).stage()).isEqualTo("STOPPED");
        assertThat(svc.probePhoto(id)).isEmpty();
        assertThat(svc.candidatePhoto(id, 7L, null, null)).isEmpty();
        assertThat(svc.heldPhotos()).isZero();
    }

    @Test @DisplayName("関所が 1 枚を見ている間に止まったら、その 1 枚は捨てる（撮らない）")
    void stopWhileInspecting() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        inspector.during = () -> svc.close(id);
        var r = svc.frame(ipad, id, img("good"));
        assertThat(r.stage()).isEqualTo("STOPPED");
        assertThat(later.queue).isEmpty();
        verify(search, never()).find(any());
    }

    @Test @DisplayName("🔴 撮った 1 枚は PC が閉じたらすぐ、遅くとも 10 分で消える")
    void probeIsDropped() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        assertThat(svc.probePhoto(id)).isPresent();
        clock.advance(Duration.ofMinutes(10));
        assertThat(svc.probePhoto(id)).isPresent();
        clock.advance(Duration.ofSeconds(1));
        assertThat(svc.probePhoto(id)).isEmpty();
        assertThat(svc.view(id).orElseThrow().probe()).isFalse();
        assertThat(svc.view(id).orElseThrow().candidates()).containsExactly(card); // 候補は PC が閉じるまで残る

        UUID id2 = begun();
        svc.frame(ipad, id2, img("good"));
        svc.frame(ipad, id2, img("good"));
        later.runAll();
        assertThat(svc.heldPhotos()).isEqualTo(1);
        svc.close(id2);
        assertThat(svc.probePhoto(id2)).isEmpty();
        assertThat(svc.heldPhotos()).as("閉じた瞬間にメモリからも消す（見えなくするだけでは足りない）").isZero();
    }

    @Test @DisplayName("15 分たった探索は跡形なく消える")
    void purgeForgets() {
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        clock.advance(Duration.ofMinutes(15).plusSeconds(1));
        svc.purge();
        assertThat(svc.view(id)).isEmpty();
        assertThat(svc.deliver(ipad).id()).isNull();
    }

    @Test @DisplayName("同じ iPad でもう一度始めたら、前の探索は止まって入れ替わる")
    void restartReplaces() {
        UUID first = begun();
        UUID second = svc.start(ipad);
        assertThat(svc.view(first)).isEmpty();
        assertThat(svc.deliver(ipad).id()).isEqualTo(second);
        assertThatThrownBy(() -> svc.frame(ipad, first, img("good")))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
    }

    @Test @DisplayName("別の iPad は、他の iPad の探索に 1 枚も差し込めない")
    void otherDeviceRejected() {
        UUID id = begun();
        assertThatThrownBy(() -> svc.frame(otherIpad, id, img("good")))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        assertThatThrownBy(() -> svc.signal(otherIpad, id, CounterFaceLookupService.DECLINE, null))
                .isInstanceOf(CounterFaceLookupService.LookupGoneException.class);
        assertThat(inspector.calls).isZero();
    }

    // ── 候補の顔 ─────────────────────────────────────────

    @Test @DisplayName("候補の顔は、この探索の候補に限って出す")
    void candidatePhotoOnlyForHits() {
        when(search.photoOf(any(), any())).thenReturn(java.util.Optional.of(img("face")));
        UUID id = begun();
        assertThat(svc.candidatePhoto(id, 7L, null, null)).isEmpty(); // まだ探していない
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        assertThat(svc.candidatePhoto(id, 7L, null, null)).hasValue(img("face"));
        assertThat(svc.candidatePhoto(id, 8L, null, null)).isEmpty();
        assertThat(svc.candidatePhoto(id, 7L, 3L, null)).isEmpty();
        verify(search, times(1)).photoOf(any(), any());
    }

    @Test @DisplayName("カードにならなかった候補（探した直後に統合された等）は顔も出さない")
    void hitsWithoutCardsAreDropped() {
        Hit gone = new Hit(9L, null, 99.0, "COUNTER");
        when(search.find(any())).thenReturn(List.of(gone, hit));
        when(search.cards(List.of(gone, hit))).thenReturn(List.of(card));
        when(search.photoOf(any(), any())).thenReturn(java.util.Optional.of(img("face")));
        UUID id = begun();
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        assertThat(svc.candidatePhoto(id, 9L, null, null)).isEmpty();
        assertThat(svc.candidatePhoto(id, 7L, null, null)).isPresent();
    }

    // ── 長い poll ────────────────────────────────────────

    @Test @DisplayName("段が変わるたびに待ち手が起きる（iPad の頁がすぐ変わる）")
    void waitersWakeOnChange() {
        List<String> seen = new ArrayList<>();
        Runnable waiter = () -> seen.add(String.valueOf(svc.deliver(ipad).stage()));
        svc.addWaiter(waiter);
        UUID id = svc.start(ipad);
        svc.signal(ipad, id, CounterFaceLookupService.BEGIN, null);
        svc.frame(ipad, id, img("far")); // 段は変わらない → 起こさない
        svc.frame(ipad, id, img("good"));
        svc.frame(ipad, id, img("good"));
        later.runAll();
        svc.close(id);
        assertThat(seen).containsExactly("WAITING", "ALIGNING", "MATCHING", "FOUND", "FOUND");
        svc.removeWaiter(waiter);
        svc.start(ipad);
        assertThat(seen).hasSize(5);
    }

    @Test @DisplayName("iPad が知っている探索・段と違う時だけ「変わった」")
    void changedFor() {
        assertThat(svc.changedFor(ipad, null, null)).isFalse();
        UUID id = svc.start(ipad);
        assertThat(svc.changedFor(ipad, null, null)).isTrue();
        assertThat(svc.changedFor(ipad, id, "WAITING")).isFalse();
        svc.signal(ipad, id, CounterFaceLookupService.BEGIN, null);
        assertThat(svc.changedFor(ipad, id, "WAITING")).isTrue();
        assertThat(svc.changedFor(otherIpad, null, null)).isFalse();
    }

    @Test @DisplayName("大きすぎる・空の 1 枚は受け取らない")
    void rejectsBadPayload() {
        UUID id = begun();
        assertThatThrownBy(() -> svc.frame(ipad, id, new byte[0])).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> svc.frame(ipad, id, new byte[CounterFaceLookupService.MAX_BYTES + 1]))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
