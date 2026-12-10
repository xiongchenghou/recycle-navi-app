package com.scrapmetalrecycling.guard;

import com.scrapmetalrecycling.controller.CounterAgentController;
import com.scrapmetalrecycling.service.CounterSessionService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 便3 後半: <b>応答に載る項目は、必ず版にも通す</b>ことを機械で守る。
 *
 * <h2>守っていない場合に何が起きるか</h2>
 *
 * <p>{@code /counter-agent/session} は長ポーリングで、「私が持っているのはこの版です」と
 * 言われたら<b>版が変わるまで待つ</b>。応答には載っているのに版へ通していない項目は、
 * 変わっても版が動かないので <b>iPad が起きない</b> ——
 * 画面は古いまま、例外も出ず、テストも緑のまま。</p>
 *
 * <p>だから「record に項目を足したら、版へも足したか」を原文で突き合わせる。
 * 反射で record の要素名を取るので、<b>項目を足した瞬間に赤くなる</b>。</p>
 */
@DisplayName("便3: 応答の項目と版の入力が 1 対 1")
class CounterSessionVersionWiringTest {

    private static final Path CONTROLLER = Path.of(
            "src/main/java/com/scrapmetalrecycling/controller/CounterAgentController.java");

    private static String source() throws IOException {
        assertThat(CONTROLLER).as("原文が見つからない（移動・改名したらこのテストも直す）").exists();
        return Files.readString(CONTROLLER, StandardCharsets.UTF_8);
    }

    /** `CounterSessionVersion.of(` から対応する `);` までの実引数 */
    private static String versionCall() throws IOException {
        String s = source();
        int i = s.indexOf("CounterSessionVersion.of(");
        assertThat(i).as("版を組み立てている所が見つからない").isGreaterThan(-1);
        int end = s.indexOf(");", i);
        assertThat(end).as("版の呼び出しが閉じていない").isGreaterThan(i);
        return s.substring(i, end);
    }

    @Test
    @DisplayName("陽性対照: 原文が読めていて、版を組み立てている")
    void positiveControl() throws IOException {
        assertThat(source()).contains("CounterSessionVersion.of(");
        assertThat(source().length()).isGreaterThan(5_000);
    }

    /**
     * 🔴 {@code ClaimedSession} に項目を足したら、版にも足すこと。
     * 足し忘れると「PC が変えたのに iPad が起きない」になる。
     */
    @Test
    @DisplayName("🔴 ClaimedSession の全要素が版に通っている")
    void claimedSessionFieldsAreHashed() throws IOException {
        String call = versionCall();
        RecordComponent[] cs = CounterSessionService.ClaimedSession.class.getRecordComponents();
        assertThat(cs).as("陽性対照: record の要素が読めている").isNotEmpty();
        for (RecordComponent c : cs) {
            assertThat(call)
                    .as("ClaimedSession.%s が版に通っていない —— 変わっても iPad が起きない", c.getName())
                    .contains("." + c.getName() + "()");
        }
    }

    /**
     * 🔴 Q-20261008-19: 確認後に PC を待っている間は受付の中身が応答に載らない（live==null）ので、明細の指紋を版へ通すこと。
     * 外すと、PC が明細を送り直しても iPad の長ポーリングが上限（約 25 秒）まで起きない。
     */
    @Test
    @DisplayName("🔴 PC 待ちの受付の明細の指紋が版に通っている")
    void awaitingFingerprintIsHashed() throws IOException {
        assertThat(versionCall()).contains("awaitingDisplayFingerprint");
        assertThat(source()).contains("sessions.awaitingDisplayFingerprint(asked, deviceId)");
    }

    /** 🔴 読み取り結果（証件）も同じ。こちらは別の表で進むので更新時刻では拾えない。 */
    @Test
    @DisplayName("🔴 IntakeReading の全要素が版に通っている")
    void intakeReadingFieldsAreHashed() throws IOException {
        String call = versionCall();
        RecordComponent[] cs = CounterSessionService.IntakeReading.class.getRecordComponents();
        assertThat(cs).as("陽性対照: record の要素が読めている").isNotEmpty();
        for (RecordComponent c : cs) {
            assertThat(call)
                    .as("IntakeReading.%s が版に通っていない", c.getName())
                    .contains("reading." + c.getName() + "()");
        }
    }

    /** 受付が終わった理由も画面を変える。 */
    @Test
    @DisplayName("🔴 CurrentResponse に足した項目は全部版に通っている（3-10 greetReturning から）")
    void currentResponseExtrasAreHashed() throws IOException {
        // session / idDocument は上の 2 本が要素ごとに見る。ended は下。version は版そのもの。
        // autoCloseInMs は autoCloseAt（版に通る）から引いた残り時間で、毎回変わるので版に入れない
        java.util.Set<String> coveredElsewhere = java.util.Set.of("session", "ended", "idDocument", "version", "autoCloseInMs");
        String call = versionCall();
        RecordComponent[] cs = CounterAgentController.CurrentResponse.class.getRecordComponents();
        assertThat(java.util.Arrays.stream(cs).map(RecordComponent::getName)).as("陽性対照: 既知の要素が読めている").contains("session", "version");
        for (RecordComponent c : cs) {
            if (coveredElsewhere.contains(c.getName())) continue;
            assertThat(call)
                    .as("CurrentResponse.%s が版に通っていない —— 変わっても iPad が起きない", c.getName())
                    .contains(c.getName());
        }
    }

    @Test
    @DisplayName("ended が版に通っている")
    void endedIsHashed() throws IOException {
        assertThat(versionCall()).contains("ended");
    }

    /**
     * 応答の record に<b>版そのもの</b>が載っていること。載っていなければ
     * 前端は次に何を名乗ればよいか分からず、長ポーリングは一度も成立しない。
     */
    @Test
    @DisplayName("応答に version が載っている")
    void responseCarriesVersion() {
        assertThat(java.util.Arrays.stream(
                        CounterAgentController.CurrentResponse.class.getRecordComponents())
                .map(RecordComponent::getName))
                .contains("version");
    }

    @Test
    @DisplayName("旧入口は版付き・明細付きの実装へ必ず転送する")
    void legacyEntriesDelegateToImplementations() throws IOException {
        String s = Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java"),
                StandardCharsets.UTF_8);
        String[][] entries = {
                {" confirm(UUID sessionId, UUID deviceId, String submittedJson, String completedStep)",
                        "confirm(sessionId,deviceId,submittedJson,completedStep,null);"},
                {" confirm(UUID sessionId,UUID deviceId,String submittedJson,String completedStep,String operatorDocumentChoiceVersion,String seenDetailsRev)",
                        "confirm(sessionId,deviceId,submittedJson,completedStep,operatorDocumentChoiceVersion,seenDetailsRev,false);"},
                {" markStep(UUID sessionId, UUID deviceId, String enteringStep, String declaredJson)",
                        "markStep(sessionId,deviceId,enteringStep,declaredJson,null);"},
                {" updateDisplay(UUID sessionId,String displayJson)",
                        "updateDisplay(sessionId,displayJson,null);"}
        };
        for (String[] entry : entries) {
            int i = s.indexOf(entry[0]);
            assertThat(i).as("旧入口が見つからない: %s", entry[0]).isGreaterThan(-1);
            int body = s.indexOf('{', i);
            int end = s.indexOf('}', body);
            assertThat(body).isGreaterThan(i);
            assertThat(end).as("旧入口の終わりが見つからない").isGreaterThan(body);
            assertThat(s.substring(body + 1, end).replaceAll("\\s+", ""))
                    .isEqualTo(entry[1]);
        }
    }

    /**
     * 🔴 待っている間に内容が変わったとき、<b>起こす側</b>が居ること。
     * PC が触る 4 つの道すべてで待ち手を起こしていなければ、
     * iPad は期限まで古い画面のまま黙る。
     */
    @Test
    @DisplayName("🔴 内容を変える 4 つの道が全部 waiter を起こす")
    void contentChangesWakeWaiters() throws IOException {
        String s = Files.readString(
                Path.of("src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java"),
                StandardCharsets.UTF_8);
        for (String method : new String[] { "updateDisplay", "confirm", "saveDeclared", "markStep" }) {
            // 旧入口の転送だけでは通知したことにならない。更新する実装側を検査する。
            String signature = switch (method) {
                case "confirm" -> " confirm(UUID sessionId,UUID deviceId,String submittedJson,String completedStep,String operatorDocumentChoiceVersion,String seenDetailsRev,boolean perkPending)";
                case "markStep" -> " markStep(UUID sessionId,UUID deviceId,String enteringStep,String declaredJson,String operatorDocumentChoiceVersion)";
                case "updateDisplay" -> " updateDisplay(UUID sessionId,String displayJson,List<CounterQuickVisitService.AssessmentLine> verificationItems)";
                default -> " " + method + "(UUID sessionId";
            };
            int i = s.indexOf(signature);
            assertThat(i).as("%s が見つからない", method).isGreaterThan(-1);
            int next = s.indexOf("\n    }", i);
            assertThat(next).as("%s の終わりが見つからない", method).isGreaterThan(i);
            assertThat(s.substring(i, next))
                    .as("%s が待ち手を起こしていない —— PC が変えても iPad が古いまま黙る", method)
                    .contains("wakeWaitersAfterCommit()");
        }
    }
}
