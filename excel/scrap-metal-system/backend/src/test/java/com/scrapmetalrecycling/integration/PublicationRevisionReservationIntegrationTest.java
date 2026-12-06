package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PublicationHeadState;
import com.scrapmetalrecycling.dto.RevisionReservation;
import com.scrapmetalrecycling.service.PublicationRevisionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * revision の 2 段階予約と single-flight を<b>実 PostgreSQL</b>で確かめる。
 *
 * <h2>なぜ実 DB でなければならないのか</h2>
 * <p>ここで守っているものは、ほぼ全部が「どの行を、どの事務で、どの順にロックするか」
 * という SQL の性質。マッパをモックした瞬間にロックも事務境界も消えるので、
 * <b>モックでは 1 つも検証できない</b>。並行 confirm も、crash 後の取り残しも、
 * 実 DB でしか再現しない。</p>
 *
 * <p>Docker が無い環境では丸ごとスキップされる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: revision の 2 段階予約と single-flight（実 DB）")
class PublicationRevisionReservationIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired PublicationRevisionService revisions;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final String BASE_CHECKSUM = "sha256:" + "a".repeat(64);

    private final CurrentActor makoto = new CurrentActor(
            3L, "makoto", "四本松 誠", "ADMIN", Set.of("PRICE_PUBLISH"));
    private final CurrentActor another = new CurrentActor(
            9L, "admin2", "もう一人の管理者", "ADMIN", Set.of("PRICE_PUBLISH"));

    @BeforeEach
    void resetState() {
        jdbc.update("DELETE FROM publication_revision_reservations");
        jdbc.update("UPDATE publication_revision_counter SET last_revision = 0 WHERE id = 1");
        jdbc.update("UPDATE publication_head SET current_event_id = NULL, current_status = NULL, "
                + "current_revision = NULL WHERE id = 1");
    }

    private String cmd() {
        return "cmd-" + SEQ.incrementAndGet() + "-" + UUID.randomUUID();
    }

    private RevisionReservation reserve(String commandId, String previewId, String candidateId,
                                        long baseRevision, CurrentActor actor) {
        return revisions.reserve(commandId, previewId, candidateId, baseRevision, BASE_CHECKSUM, 2L, actor);
    }

    // ================================================================

    @Nested
    @DisplayName("番号の払い出し")
    class Allocation {

        @Test
        @DisplayName("revision は必ず baseRevision より大きい（カウンタが遅れていても跳ばして追い越す）")
        void revisionIsAlwaysGreaterThanBase() {
            // カウンタは 0 のまま、官网の base は 128 —— 素直に +1 すると 1 になって契約違反
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 128L, makoto);

            assertThat(r.revision()).isGreaterThan(128L).isEqualTo(129L);
            assertThat(r.status()).isEqualTo(RevisionReservation.RESERVED);
        }

        @Test
        @DisplayName("予約は<b>独立した事務で COMMIT 済み</b>（主事務が落ちても番号は戻らない）")
        void reservationIsCommittedIndependently() {
            String commandId = cmd();
            RevisionReservation r = reserve(commandId, UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);

            // 別の接続から見えるということは COMMIT されている
            Long visible = jdbc.queryForObject(
                    "SELECT revision FROM publication_revision_reservations WHERE command_id = ?",
                    Long.class, commandId);
            assertThat(visible).isEqualTo(r.revision());
        }
    }

    @Nested
    @DisplayName("commandId の冪等性")
    class CommandIdempotency {

        @Test
        @DisplayName("同じ commandId を再送しても 2 本目の revision は出ない")
        void replayDoesNotAllocateSecondRevision() {
            String commandId = cmd();
            String previewId = UUID.randomUUID().toString();
            String candidateId = UUID.randomUUID().toString();

            RevisionReservation first = reserve(commandId, previewId, candidateId, 0L, makoto);
            RevisionReservation replay = reserve(commandId, previewId, candidateId, 0L, makoto);

            assertThat(replay.revision()).isEqualTo(first.revision());
            assertThat(replay.id()).isEqualTo(first.id());
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM publication_revision_reservations", Integer.class)).isEqualTo(1);
        }

        @Test
        @DisplayName("同じ commandId を<b>別の preview/candidate</b>に使ったら衝突（番号は出さない）")
        void sameCommandDifferentBindingConflicts() {
            String commandId = cmd();
            reserve(commandId, UUID.randomUUID().toString(), UUID.randomUUID().toString(), 0L, makoto);

            assertThatThrownBy(() -> reserve(commandId, UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("別の preview/candidate");

            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM publication_revision_reservations", Integer.class)).isEqualTo(1);
        }
    }

    @Nested
    @DisplayName("single-flight")
    class SingleFlight {

        @Test
        @DisplayName("未終結の事象があるあいだは新しい予約を作れない（busy と現在の event/status を返す）")
        void blockedWhileAnEventIsUnfinished() {
            reserve(cmd(), UUID.randomUUID().toString(), UUID.randomUUID().toString(), 0L, makoto);

            assertThatThrownBy(() -> reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, another))
                    .isInstanceOf(PublicationRevisionService.PublicationBusyException.class)
                    .hasMessageContaining("RESERVED");
        }

        @Test
        @DisplayName("DELIVERY_FAILED と DEAD_LETTER でもヘッドは解放されない（まだ再送し得る／人手で終結が要る）")
        void failedAndDeadLetterKeepTheHead() {
            for (String status : List.of("DELIVERY_FAILED", "DEAD_LETTER", "RECONCILIATION_REQUIRED")) {
                revisions.updateHead(null, status, 5L);
                assertThat(revisions.peekHead().isBusy()).as(status + " は塞ぐ").isTrue();
                assertThatThrownBy(() -> reserve(cmd(), UUID.randomUUID().toString(),
                        UUID.randomUUID().toString(), 0L, makoto))
                        .isInstanceOf(PublicationRevisionService.PublicationBusyException.class);
            }
        }

        @Test
        @DisplayName("DELIVERED / 人手で終結した ABANDONED・CANCELLED の後だけ次へ進める")
        void terminalStatesReleaseTheHead() {
            for (String status : PublicationHeadState.TERMINAL) {
                resetState();
                revisions.updateHead(null, status, 5L);
                assertThat(revisions.peekHead().isFree()).as(status + " は解放").isTrue();
                assertThat(reserve(cmd(), UUID.randomUUID().toString(),
                        UUID.randomUUID().toString(), 0L, makoto).revision()).isPositive();
            }
        }

        @Test
        @DisplayName("2 人の管理者が同時に confirm しても、予約は<b>1 本だけ</b>できる")
        void twoAdminsRacingProduceExactlyOneReservation() throws Exception {
            int racers = 8;
            ExecutorService pool = Executors.newFixedThreadPool(racers);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<String>> futures = new java.util.ArrayList<>();

            for (int i = 0; i < racers; i++) {
                final CurrentActor actor = (i % 2 == 0) ? makoto : another;
                futures.add(pool.submit(() -> {
                    start.await();
                    try {
                        RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                                UUID.randomUUID().toString(), 0L, actor);
                        return "OK:" + r.revision();
                    } catch (PublicationRevisionService.PublicationBusyException e) {
                        return "BUSY";
                    } catch (Exception e) {
                        return "ERR:" + e.getClass().getSimpleName();
                    }
                }));
            }
            start.countDown();
            List<String> results = new java.util.ArrayList<>();
            for (Future<String> f : futures) results.add(f.get(30, TimeUnit.SECONDS));
            pool.shutdownNow();

            long ok = results.stream().filter(s -> s.startsWith("OK")).count();
            assertThat(ok).as("勝者はちょうど 1 人: " + results).isEqualTo(1);
            assertThat(results.stream().filter(s -> s.startsWith("ERR")).toList())
                    .as("busy 以外の失敗が出てはいけない").isEmpty();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM publication_revision_reservations", Integer.class))
                    .as("予約行も 1 本だけ").isEqualTo(1);
        }
    }

    @Nested
    @DisplayName("終結と欠番")
    class ResolutionAndGaps {

        @Test
        @DisplayName("主事務が成功すれば CONSUMED になり publication に紐づく")
        void consumedOnSuccess() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            String publicationId = UUID.randomUUID().toString();

            revisions.markConsumed(r.id(), publicationId);

            RevisionReservation after = revisions.findById(r.id()).orElseThrow();
            assertThat(after.isConsumed()).isTrue();
            assertThat(after.publicationId()).isEqualTo(publicationId);
        }

        @Test
        @DisplayName("二重消費はできない（同じ予約から 2 つの publication が生えない）")
        void doubleConsumeIsRejected() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            revisions.markConsumed(r.id(), UUID.randomUUID().toString());

            assertThatThrownBy(() -> revisions.markConsumed(r.id(), UUID.randomUUID().toString()))
                    .isInstanceOf(IllegalStateException.class);
        }

        @Test
        @DisplayName("予約の後・publication の前で落ちると RESERVED が残る（＝番号は戻らない）")
        void crashAfterReservationLeavesReserved() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            // 主事務はここで落ちた、という想定。何もしない。

            assertThat(revisions.findById(r.id()).orElseThrow().isReserved()).isTrue();
            assertThat(revisions.findStaleReservations(OffsetDateTime.now().plusMinutes(1)))
                    .extracting(RevisionReservation::revision)
                    .contains(r.revision());
        }

        @Test
        @DisplayName("対帳で ABANDONED にすると理由が残り、ヘッドも解放される")
        void reconcilerAbandonsWithAReason() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);

            revisions.markAbandoned(r.id(), "主事務が Outbox 書き込みで失敗（対帳 2026-08-14）");

            RevisionReservation after = revisions.findById(r.id()).orElseThrow();
            assertThat(after.isAbandoned()).isTrue();
            assertThat(after.abandonReason()).contains("対帳");
            assertThat(revisions.peekHead().isBusy()).as("ヘッドが解放されて次へ進める").isFalse();
        }

        @Test
        @DisplayName("放棄には理由が必須（説明できない欠番を残さない）")
        void abandonRequiresAReason() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            assertThatThrownBy(() -> revisions.markAbandoned(r.id(), "  "))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("放棄した番号は<b>二度と使われない</b>（次は必ずその先）")
        void abandonedRevisionIsNeverReused() {
            RevisionReservation first = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            revisions.markAbandoned(first.id(), "テスト: 主事務が落ちた");

            RevisionReservation second = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);

            assertThat(second.revision())
                    .as("欠番 " + first.revision() + " を埋め戻さない")
                    .isGreaterThan(first.revision());
            assertThat(revisions.findAuditGaps())
                    .extracting(RevisionReservation::revision)
                    .containsExactly(first.revision());
        }

        @Test
        @DisplayName("同じ番号を 2 行作ろうとしても DB が拒む（最後の砦）")
        void revisionUniquenessIsEnforcedByTheDatabase() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            assertThatThrownBy(() -> jdbc.update(
                    "INSERT INTO publication_revision_reservations "
                            + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                            + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_role) "
                            + "VALUES (?::uuid, ?, 'RESERVED', ?, ?::uuid, ?::uuid, 0, ?, 2, 1, 'x', 'ADMIN')",
                    UUID.randomUUID().toString(), r.revision(), cmd(),
                    UUID.randomUUID().toString(), UUID.randomUUID().toString(), BASE_CHECKSUM))
                    .hasMessageContaining("revision");
        }
    }

    // ══════════════ Codex 復審 P1-02: 予約とヘッドの原子的な終結 ══════════════

    @Nested
    @DisplayName("crash reconciler と遅れて動く終結（復審 P1-02）")
    class AtomicTermination {

        private long headRevision() {
            Number n = jdbc.queryForObject(
                    "SELECT current_revision FROM publication_head WHERE id = 1", Number.class);
            return n == null ? -1L : n.longValue();
        }

        private String headStatus() {
            return jdbc.queryForObject(
                    "SELECT current_status FROM publication_head WHERE id = 1", String.class);
        }

        @Test
        @DisplayName("【本丸】遅れて動いた終結は、<b>新しい予約が取ったヘッド</b>を解放しない")
        void lateAbandonDoesNotReleaseANewerHead() {
            RevisionReservation old = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            // 古い予約を先に終結（ここでヘッドも解放される）
            revisions.markAbandoned(old.id(), "テスト: 主事務が落ちた");
            assertThat(headStatus()).isEqualTo("ABANDONED");

            // 別の命令が新しい番号でヘッドを取る
            RevisionReservation fresh = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, another);
            assertThat(headStatus()).isEqualTo(RevisionReservation.RESERVED);
            assertThat(headRevision()).isEqualTo(fresh.revision());

            // 遅れて起きた古い reconciler がもう一度同じ予約を終結させようとする。
            // 修正前はヘッドの条件が current_status='RESERVED' だけだったので、
            // <b>新しい予約のヘッドを解放できてしまった</b>（single-flight が破れる）
            revisions.markAbandoned(old.id(), "テスト: 遅れて動いた reconciler");

            assertThat(headStatus()).as("新しい予約のヘッドは無傷").isEqualTo(RevisionReservation.RESERVED);
            assertThat(headRevision()).isEqualTo(fresh.revision());
        }

        @Test
        @DisplayName("CONSUMED の予約を終結させようとしてもヘッドを奪わない")
        void consumedReservationIsNeverAbandoned() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            jdbc.update("UPDATE publication_revision_reservations SET status = 'CONSUMED' "
                    + "WHERE id = ?::uuid", r.id());
            jdbc.update("UPDATE publication_head SET current_status = 'DELIVERY_PENDING' WHERE id = 1");

            revisions.markAbandoned(r.id(), "テスト: 成功した発布を誤って終結させようとする");

            assertThat(headStatus()).as("成功した発布のヘッドは奪わない").isEqualTo("DELIVERY_PENDING");
        }

        @Test
        @DisplayName("【本丸】予約は ABANDONED なのにヘッドが RESERVED で取り残された状態を自己修復する")
        void orphanHeadIsHealed() {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);
            // 「予約 UPDATE は通ったがヘッド UPDATE の前に落ちた」を人工的に作る
            jdbc.update("UPDATE publication_revision_reservations SET status = 'ABANDONED', "
                    + "abandon_reason = 'テスト: 途中で落ちた', resolved_at = now() WHERE id = ?::uuid", r.id());
            assertThat(headStatus()).as("前提: ヘッドは塞がったまま")
                    .isEqualTo(RevisionReservation.RESERVED);

            // 修正前: reconciler は RESERVED な<b>予約</b>しか探さないので、
            // この状態は永久に見つからず、以後のプレビューと確認が busy で弾かれ続けた
            int healed = revisions.reconcileStaleReservations(java.time.Duration.ofMinutes(0));

            assertThat(healed).isPositive();
            assertThat(headStatus()).as("ヘッドが解放される").isEqualTo("ABANDONED");
        }

        @Test
        @DisplayName("同じ予約を 2 つの reconciler が同時に終結させても、ヘッドは 1 回しか動かない")
        void concurrentReconcilersAreSafe() throws Exception {
            RevisionReservation r = reserve(cmd(), UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), 0L, makoto);

            int n = 8;
            ExecutorService pool = Executors.newFixedThreadPool(n);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<String>> futures = new java.util.ArrayList<>();
            for (int i = 0; i < n; i++) {
                futures.add(pool.submit(() -> {
                    go.await();
                    try {
                        revisions.markAbandoned(r.id(), "テスト: 並行 reconciler");
                        return "ok";
                    } catch (RuntimeException e) {
                        return "err:" + e.getClass().getSimpleName();
                    }
                }));
            }
            go.countDown();
            pool.shutdown();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
            for (Future<String> f : futures) {
                assertThat(f.get()).as("例外で落ちない（二重終結は黙って何もしない）").isEqualTo("ok");
            }

            assertThat(jdbc.queryForObject(
                    "SELECT status FROM publication_revision_reservations WHERE id = ?::uuid",
                    String.class, r.id())).isEqualTo("ABANDONED");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM publication_revision_reservations "
                            + "WHERE revision = ? AND status = 'ABANDONED'",
                    Integer.class, r.revision())).isEqualTo(1);
            assertThat(headStatus()).isEqualTo("ABANDONED");
        }
    }
}
