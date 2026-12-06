package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** 共有作業の変化の合図（長ポーリング）。Spring も DB も使わない純粋な契約。 */
class SharedWorkChangeHubTest {
    private final SharedWorkChangeHub hub = new SharedWorkChangeHub();

    @AfterEach
    void clearSync() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) TransactionSynchronizationManager.clearSynchronization();
    }

    @Test
    @DisplayName("初回（null）・別の起動の番号・古い番号は待たずに即答、今の番号なら待つ")
    void answersAtOnceUnlessTheCallerAlreadyHasTheCurrentToken() {
        String now = hub.token();
        assertThat(hub.await(null).hasResult()).isTrue();
        assertThat(hub.await("deadbeef:0").hasResult()).isTrue();
        var waiting = hub.await(now);
        assertThat(waiting.hasResult()).isFalse();
        assertThat(hub.waiterCount()).isEqualTo(1);
        hub.afterCommit();
        assertThat(waiting.hasResult()).isTrue();
        assertThat(hub.changedSince(now)).isTrue();
        // 古い番号での待ちも即答（取りこぼした分を読み直させる）
        assertThat(hub.await(now).hasResult()).isTrue();
    }

    @Test
    @DisplayName("🔴 取引の中で書いたら、確定するまで起こさない（確定前に起こすと読んでも見えない）")
    void wakesOnlyAfterCommit() {
        String before = hub.token();
        var waiting = hub.await(before);
        TransactionSynchronizationManager.initSynchronization();
        hub.afterCommit();
        assertThat(waiting.hasResult()).as("確定前").isFalse();
        assertThat(hub.token()).isEqualTo(before);
        List<TransactionSynchronization> syncs = TransactionSynchronizationManager.getSynchronizations();
        assertThat(syncs).hasSize(1);
        syncs.forEach(TransactionSynchronization::afterCommit);
        assertThat(waiting.hasResult()).as("確定後").isTrue();
        assertThat(hub.token()).isNotEqualTo(before);
    }

    @Test
    @DisplayName("巻き戻った取引では番号を進めない")
    void rollbackDoesNotBump() {
        String before = hub.token();
        var waiting = hub.await(before);
        TransactionSynchronizationManager.initSynchronization();
        hub.afterCommit();
        TransactionSynchronizationManager.getSynchronizations()
                .forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        assertThat(waiting.hasResult()).isFalse();
        assertThat(hub.token()).isEqualTo(before);
    }

    @Test
    @DisplayName("答え終わった待ち手は外れる（溜まらない）")
    void completedWaitersAreRemoved() {
        var waiting = hub.await(hub.token());
        assertThat(hub.waiterCount()).isEqualTo(1);
        hub.afterCommit();
        assertThat(waiting.hasResult()).isTrue();
        // DeferredResult の onCompletion は servlet の完了時に呼ばれる。ここでは直接は呼べないので、
        // 次の合図で二重に答えないこと（setResult は 1 回だけ効く）だけを確かめる
        hub.afterCommit();
        assertThat(waiting.getResult()).isNotNull();
    }

    @Test
    @DisplayName("🔴 shared_work_events へ書く箇所は全部、直後に合図を出す（書き足した人が合図を忘れると、その変化だけ相手へすぐ映らない）")
    void everyEventInsertIsFollowedByTheSignal() throws IOException {
        Path root = Path.of("src/main/java/com/scrapmetalrecycling");
        int inserts = 0;
        try (Stream<Path> files = Files.walk(root)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                List<String> lines = Files.readAllLines(f);
                for (int i = 0; i < lines.size(); i++) {
                    if (!lines.get(i).contains("INSERT INTO shared_work_events")) continue;
                    inserts++;
                    assertThat(i + 1 < lines.size() && lines.get(i + 1).trim().matches("changed\\([A-Za-z_.()]+\\);"))
                            .as(f.getFileName() + ":" + (i + 1) + " の直後に changed(作業);（作業を言わない changed(); は相手に全部読み直させる）").isTrue();
                }
            }
        }
        assertThat(inserts).as("母数（2026-10-18 時点 7 箇所: FieldLaunchService を足した）").isGreaterThanOrEqualTo(7);
    }

    // ── 11-09 外場実時同期 ①：合図に「どの作業が変わったか」を載せる（中身は運ばない・2.1 設計 v1 案 A） ──

    private static final UUID SHIFT_A = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID SHIFT_B = UUID.fromString("00000000-0000-0000-0000-00000000000b");

    /** 作業 → 班次を固定の表で答える hub（DB を使わない） */
    private static SharedWorkChangeHub hubWith(Map<UUID, UUID> shiftOfWork) {
        return new SharedWorkChangeHub(shiftOfWork::get);
    }

    @SuppressWarnings("unchecked")
    private static SharedWorkChangeHub.WaitReply reply(org.springframework.web.context.request.async.DeferredResult<?> d) {
        return ((org.springframework.http.ResponseEntity<SharedWorkChangeHub.WaitReply>) d.getResult()).getBody();
    }

    @Test
    @DisplayName("起こした合図は、待ち手の番号から後に変わった作業を（重ねず）列挙する")
    void replyListsTheWorksChangedSinceTheCallersToken() {
        UUID w1 = UUID.randomUUID(), w2 = UUID.randomUUID();
        var h = hubWith(Map.of(w1, SHIFT_A, w2, SHIFT_A));
        String start = h.token();
        var waiting = h.await(start, null);
        h.afterCommit(w1);
        assertThat(reply(waiting).changes()).containsExactly(w1.toString());
        // 前の番号のまま聞き直すと、その後の変化も含めて全部（同じ作業は 1 度だけ）
        h.afterCommit(w2);
        h.afterCommit(w1);
        assertThat(reply(h.await(start, null)).changes()).containsExactlyInAnyOrder(w1.toString(), w2.toString());
    }

    @Test
    @DisplayName("🔴 外場の待ちには自分の班次の作業だけ（他の班次の作業 id を漏らさない）")
    void fieldWaitersOnlyHearTheirOwnShift() {
        UUID mine = UUID.randomUUID(), other = UUID.randomUUID();
        var h = hubWith(Map.of(mine, SHIFT_A, other, SHIFT_B));
        String start = h.token();
        var waiting = h.await(start, SHIFT_A);
        h.afterCommit(other);
        assertThat(waiting.hasResult()).as("他の班次の変化では起こさない").isFalse();
        h.afterCommit(mine);
        assertThat(reply(waiting).changes()).containsExactly(mine.toString());
        assertThat(reply(h.await(start, SHIFT_A)).changes()).containsExactly(mine.toString());
        // 職員（null）は全部
        assertThat(reply(h.await(start, null)).changes()).containsExactlyInAnyOrder(mine.toString(), other.toString());
    }

    @Test
    @DisplayName("分からないとき（初回・別の起動・覚えている範囲より古い・作業の分からない合図）は changes を出さない＝全部読み直す")
    void unknownRangeOmitsChanges() {
        UUID w = UUID.randomUUID();
        var h = hubWith(Map.of(w, SHIFT_A));
        assertThat(reply(h.await(null, null)).changes()).isNull();
        assertThat(reply(h.await("deadbeef:0", null)).changes()).isNull();
        String start = h.token();
        h.afterCommit();               // 作業を言わない旧い呼び方
        h.afterCommit(w);
        assertThat(reply(h.await(start, null)).changes()).isNull();
        String later = h.token();
        for (int i = 0; i <= SharedWorkChangeHub.REMEMBERED; i++) h.afterCommit(w);
        assertThat(reply(h.await(later, null)).changes()).as("覚えている範囲より古い").isNull();
    }

    @Test
    @DisplayName("🔴 変わった作業が多すぎるときは列挙しない（答えの大きさに上限・全部読み直させる）")
    void tooManyChangedWorksOmitsChanges() {
        var many = new java.util.HashMap<UUID, UUID>();
        for (int i = 0; i <= SharedWorkChangeHub.MAX_CHANGES; i++) many.put(UUID.randomUUID(), SHIFT_A);
        var h = hubWith(many);
        String start = h.token();
        var ids = new java.util.ArrayList<>(many.keySet());
        for (int i = 0; i < SharedWorkChangeHub.MAX_CHANGES; i++) h.afterCommit(ids.get(i));
        assertThat(reply(h.await(start, null)).changes()).as("上限ちょうどは列挙する").hasSize(SharedWorkChangeHub.MAX_CHANGES);
        h.afterCommit(ids.get(SharedWorkChangeHub.MAX_CHANGES));
        assertThat(reply(h.await(start, null)).changes()).as("上限を超えたら列挙しない").isNull();
        assertThat(reply(h.await(start, SHIFT_A)).changes()).as("外場の待ち手も同じ").isNull();
    }

    @Test
    @DisplayName("待っている間に何も無ければ、期限の答えは changes=[]（読み直さなくてよい）")
    void timeoutAnswersWithEmptyChanges() {
        var h = hubWith(Map.of());
        var waiting = h.await(h.token(), null);
        assertThat(h.timeoutReply(h.token(), null).changes()).isEmpty();
        assertThat(waiting.hasResult()).isFalse();
    }

    @Test
    @DisplayName("🔴 班次の分からない作業（引けなかった）は、外場の待ち手にも全部読み直させる（黙って落とさない）")
    void unknownShiftForcesFullReadForFieldWaiters() {
        UUID w = UUID.randomUUID();
        var h = hubWith(Map.of());
        String start = h.token();
        var waiting = h.await(start, SHIFT_A);
        h.afterCommit(w);
        assertThat(waiting.hasResult()).isTrue();
        assertThat(reply(waiting).changes()).isNull();
    }
}
