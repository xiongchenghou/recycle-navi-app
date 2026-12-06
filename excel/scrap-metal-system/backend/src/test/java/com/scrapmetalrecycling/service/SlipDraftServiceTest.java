package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.SlipDraft;
import com.scrapmetalrecycling.mapper.SlipDraftMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 伝票下書き（V18）。
 *
 * <p>このサービスの価値は「何をしないか」にある:
 * 検証しない・採番しない・品目マスタを作らない・在庫や売掛金を動かさない。
 * テストもそこを固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipDraftService 伝票下書き")
class SlipDraftServiceTest {

    @Mock private SlipDraftMapper draftMapper;

    @InjectMocks private SlipDraftService service;

    private SlipDraft draft(Long id, Long ownerId, Integer version) {
        return SlipDraft.builder()
                .id(id).operatorId(ownerId).operatorName("四本松 誠")
                .plateNo("8071").customerName("テスト")
                .itemCount(1).totalAmount(new BigDecimal("2280"))
                .payloadJson("{\"tabs\":[]}")
                .version(version)
                .createdAt(LocalDateTime.now()).updatedAt(LocalDateTime.now())
                .build();
    }

    @Nested
    @DisplayName("検証しない — 情報が揃う前に保存できることが目的")
    class NoValidationTests {

        @Test
        @DisplayName("車号だけの下書きでも保存できる")
        void savesWithPlateNoOnly() {
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);

            SlipDraft incoming = SlipDraft.builder()
                    .plateNo("8071")          // 顧客名も品目も無い
                    .payloadJson("{\"tabs\":[{\"plateNo\":\"8071\"}]}")
                    .build();

            service.create(incoming, 3L, "四本松 誠");

            ArgumentCaptor<SlipDraft> captor = ArgumentCaptor.forClass(SlipDraft.class);
            verify(draftMapper).insert(captor.capture());
            assertThat(captor.getValue().getPlateNo()).isEqualTo("8071");
            assertThat(captor.getValue().getCustomerName()).isNull();
            assertThat(captor.getValue().getItemCount()).isZero();
        }

        @Test
        @DisplayName("中身が空でも保存できる")
        void savesEmpty() {
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);
            service.create(SlipDraft.builder().payloadJson("{}").build(), 3L, "op");
            verify(draftMapper).insert(any(SlipDraft.class));
        }

        @Test
        @DisplayName("保存時に伝票番号を採番しない（下書きは番号を消費しない）")
        void doesNotConsumeSlipNo() {
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);
            SlipDraft saved = service.create(
                    SlipDraft.builder().plateNo("8071").payloadJson("{}").build(), 3L, "op");
            // このサービスは SlipMapper も採番シーケンスも一切知らない。
            // 番号は確定して slips になる瞬間に SlipService が採る。
            assertThat(saved.getId()).isNull();   // insert のモックが採番しないため
            verifyNoMoreInteractions(draftMapper);
        }

        @Test
        @DisplayName("作成直後の version は 0 で返る（前端が次の更新で送れるように）")
        void createReturnsVersionZero() {
            // DB の DEFAULT 0 に任せると返り値の version が null になり、
            // 前端が次の PUT で version を送れず楽観ロックが素通りする。
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);

            SlipDraft saved = service.create(
                    SlipDraft.builder().plateNo("8071").payloadJson("{}").build(), 3L, "op");

            assertThat(saved.getVersion()).isZero();
        }
    }

    @Nested
    @DisplayName("所有者 — 下書きは各自の書きかけ")
    class OwnershipTests {

        @Test
        @DisplayName("他人の下書きは取得できない")
        void cannotReadOthers() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 99L, 0));
            assertThatThrownBy(() -> service.get(7L, 3L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("他の担当者");
        }

        @Test
        @DisplayName("他人の下書きは消せない")
        void cannotDeleteOthers() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 99L, 0));
            assertThatThrownBy(() -> service.delete(7L, 3L))
                    .isInstanceOf(IllegalStateException.class);
            verify(draftMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("本人は自分の下書きを消せる（伝票と違い ADMIN を必要としない）")
        void ownerCanDelete() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 0));
            when(draftMapper.deleteById(7L)).thenReturn(1);
            service.delete(7L, 3L);
            verify(draftMapper).deleteById(7L);
        }

        @Test
        @DisplayName("既に無い下書きの削除は成功扱い（冪等）")
        void deleteIsIdempotent() {
            when(draftMapper.selectById(7L)).thenReturn(null);
            service.delete(7L, 3L);
            verify(draftMapper, never()).deleteById(anyLong());
        }
    }

    @Nested
    @DisplayName("上書き保存と競合")
    class UpdateTests {

        @Test
        @DisplayName("版数が合えば上書きできる")
        void updatesWhenVersionMatches() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 2));
            when(draftMapper.updateById(any(SlipDraft.class))).thenReturn(1);

            SlipDraft incoming = draft(7L, 3L, 2);
            incoming.setCustomerName("更新後");
            SlipDraft result = service.update(7L, incoming, 3L);

            assertThat(result.getCustomerName()).isEqualTo("更新後");
        }

        @Test
        @DisplayName("版数が食い違えば 409（他端末が触っている）")
        void rejectsStaleVersion() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 5));
            SlipDraft incoming = draft(7L, 3L, 2);

            assertThatThrownBy(() -> service.update(7L, incoming, 3L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("他の端末");
            verify(draftMapper, never()).updateById(any(SlipDraft.class));
        }

        @Test
        @DisplayName("版数を送らない古い前端は従来どおり後勝ちで通す")
        void allowsWhenVersionOmitted() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 5));
            when(draftMapper.updateById(any(SlipDraft.class))).thenReturn(1);

            SlipDraft incoming = draft(7L, 3L, null);
            service.update(7L, incoming, 3L);

            verify(draftMapper).updateById(any(SlipDraft.class));
        }

        @Test
        @DisplayName("存在しない下書きの更新は 404")
        void updateMissing() {
            when(draftMapper.selectById(7L)).thenReturn(null);
            assertThatThrownBy(() -> service.update(7L, draft(7L, 3L, 0), 3L))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    @Nested
    @DisplayName("掃除 — 下書きは放置されるもの")
    class CleanupTests {

        @Test
        @DisplayName("下書き 30 日・自動の控え 7 日・取りやめ 90 日の境目を渡す")
        void passesThreeCutoffs() {
            org.springframework.test.util.ReflectionTestUtils.setField(service, "retentionDays", 30);
            org.springframework.test.util.ReflectionTestUtils.setField(service, "autoRetentionDays", 7);
            org.springframework.test.util.ReflectionTestUtils.setField(service, "cancelledRetentionDays", 90);
            when(draftMapper.deleteExpired(any(), any(), any())).thenReturn(3);
            LocalDateTime before = LocalDateTime.now();
            service.cleanupExpired();

            ArgumentCaptor<LocalDateTime> manual = ArgumentCaptor.forClass(LocalDateTime.class);
            ArgumentCaptor<LocalDateTime> auto = ArgumentCaptor.forClass(LocalDateTime.class);
            ArgumentCaptor<LocalDateTime> cancelled = ArgumentCaptor.forClass(LocalDateTime.class);
            verify(draftMapper).deleteExpired(manual.capture(), auto.capture(), cancelled.capture());
            assertThat(manual.getValue()).isBetween(before.minusDays(30).minusSeconds(5), before.minusDays(30).plusSeconds(5));
            assertThat(auto.getValue()).isBetween(before.minusDays(7).minusSeconds(5), before.minusDays(7).plusSeconds(5));
            assertThat(cancelled.getValue()).isBetween(before.minusDays(90).minusSeconds(5), before.minusDays(90).plusSeconds(5));
        }

        @Test
        @DisplayName("掃除の失敗はスケジューラを落とさない")
        void swallowsFailure() {
            when(draftMapper.deleteExpired(any(), any(), any())).thenThrow(new RuntimeException("DB down"));
            service.cleanupExpired();   // 例外が外へ出ないこと
        }
    }

    @Nested
    @DisplayName("自動の控え（V179 AUTO）")
    class AutoBackupTests {

        @Test
        @DisplayName("AUTO で作れる。知らない kind は MANUAL")
        void kindOnCreate() {
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);
            assertThat(service.create(SlipDraft.builder().kind("AUTO").payloadJson("{}").build(), 3L, "op").getKind())
                    .isEqualTo("AUTO");
            assertThat(service.create(SlipDraft.builder().kind("WAIT").payloadJson("{}").build(), 3L, "op").getKind())
                    .isEqualTo("MANUAL");
        }

        @Test
        @DisplayName("人が保存した下書きは自動の控えで上書きしない（総司令 10-24 ③・中身も種類も残す）")
        void autoNeverOverwritesManual() {
            SlipDraft existing = draft(7L, 3L, 1);
            existing.setKind("MANUAL");
            existing.setPayloadJson("{\"by\":\"hand\"}");
            when(draftMapper.selectById(7L)).thenReturn(existing);
            SlipDraft incoming = draft(7L, 3L, 1);
            incoming.setKind("AUTO");
            incoming.setPayloadJson("{\"by\":\"auto\"}");
            assertThatThrownBy(() -> service.update(7L, incoming, 3L))
                    .isInstanceOf(SlipDraftService.ManualDraftKeptException.class);
            verify(draftMapper, never()).updateById(any(SlipDraft.class));
            assertThat(existing.getPayloadJson()).isEqualTo("{\"by\":\"hand\"}");
        }

        @Test
        @DisplayName("控えは人の保存の子として別の行に取る。親が伝票になった後は作らせない")
        void autoChildOfManual() {
            SlipDraft parent = draft(7L, 3L, 1);
            parent.setHolderToken("c1:t1");
            when(draftMapper.selectById(7L)).thenReturn(parent);
            when(draftMapper.insert(any(SlipDraft.class))).thenReturn(1);
            SlipDraft child = service.create(SlipDraft.builder().kind("AUTO").autoOfDraftId(7L).holderToken("c1:t1").payloadJson("{}").build(), 3L, "op");
            assertThat(child.getAutoOfDraftId()).isEqualTo(7L);
            // MANUAL の作成は親を持たない
            assertThat(service.create(SlipDraft.builder().autoOfDraftId(7L).payloadJson("{}").build(), 3L, "op").getAutoOfDraftId()).isNull();

            parent.setFinalizedAt(LocalDateTime.now());
            assertThatThrownBy(() -> service.create(SlipDraft.builder().kind("AUTO").autoOfDraftId(7L).holderToken("c1:t1").payloadJson("{}").build(), 3L, "op"))
                    .isInstanceOf(SlipDraftService.DraftFinalizedException.class);
        }

        @Test
        @DisplayName("自動の控えを人が保存したら MANUAL に上がる")
        void manualPromotesAuto() {
            SlipDraft existing = draft(7L, 3L, 1);
            existing.setKind("AUTO");
            when(draftMapper.selectById(7L)).thenReturn(existing);
            when(draftMapper.updateById(any(SlipDraft.class))).thenReturn(1);
            assertThat(service.update(7L, draft(7L, 3L, 1), 3L).getKind()).isEqualTo("MANUAL");
        }
    }

    @Nested
    @DisplayName("⏸ 第2回待ち（V179・大王 2026-10-24）")
    class PendingTests {

        private SlipDraft pending(String holder) {
            SlipDraft d = draft(7L, 3L, 4);
            d.setPendingRound(2);
            d.setPendingAt(LocalDateTime.now());
            d.setHolderToken(holder);
            d.setHolderName("塚田");
            return d;
        }

        @Test
        @DisplayName("下書きが無ければ作ってから待ちの印を付ける（MANUAL・回数・token）")
        void waitCreatesThenMarks() {
            when(draftMapper.insert(any(SlipDraft.class))).thenAnswer(inv -> {
                inv.<SlipDraft>getArgument(0).setId(11L);
                return 1;
            });
            when(draftMapper.markPending(eq(11L), eq(0), eq(2), any(), eq("四本松"), eq("c1:t1"))).thenReturn(1);
            when(draftMapper.selectById(11L)).thenReturn(pending("c1:t1"));

            SlipDraft body = SlipDraft.builder().kind("AUTO").plateNo("8071").holderToken("c1:t1").payloadJson("{}").build();
            service.markWaiting(body, 2, 3L, "四本松");

            ArgumentCaptor<SlipDraft> captor = ArgumentCaptor.forClass(SlipDraft.class);
            verify(draftMapper).insert(captor.capture());
            assertThat(captor.getValue().getKind()).isEqualTo("MANUAL");
            verify(draftMapper).markPending(eq(11L), eq(0), eq(2), any(), eq("四本松"), eq("c1:t1"));
        }

        @Test
        @DisplayName("回数 1 や token なしは受けない")
        void waitRejectsBadInput() {
            SlipDraft body = SlipDraft.builder().holderToken("c1:t1").build();
            assertThatThrownBy(() -> service.markWaiting(body, 1, 3L, "op")).isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> service.markWaiting(SlipDraft.builder().build(), 2, 3L, "op"))
                    .isInstanceOf(IllegalArgumentException.class);
            verifyNoInteractions(draftMapper);
        }

        @Test
        @DisplayName("別の PC が続けて入れた後は、元のタブの保存が「別の PC へ移りました」で止まる（持ち主より先に見る）")
        void movedBlocksOldTab() {
            SlipDraft moved = pending("c2:t9");
            moved.setOperatorId(99L);          // 取った人へ持ち主も移っている
            when(draftMapper.selectById(7L)).thenReturn(moved);
            SlipDraft incoming = draft(7L, 3L, 4);
            incoming.setHolderToken("c1:t1");

            assertThatThrownBy(() -> service.update(7L, incoming, 3L))
                    .isInstanceOf(SlipDraftService.DraftMovedException.class)
                    .hasMessageContaining("別の PC");
            verify(draftMapper, never()).updateById(any(SlipDraft.class));
        }

        @Test
        @DisplayName("同じタブ（同じ token）からは書ける")
        void sameHolderCanWrite() {
            when(draftMapper.selectById(7L)).thenReturn(pending("c1:t1"));
            when(draftMapper.updateById(any(SlipDraft.class))).thenReturn(1);
            SlipDraft incoming = draft(7L, 3L, 4);
            incoming.setHolderToken("c1:t1");
            service.update(7L, incoming, 3L, "四本松");
            verify(draftMapper).updateById(any(SlipDraft.class));
        }

        @Test
        @DisplayName("取りやめた待ちの更新は 404（前端は新しい下書きとして採り直す）")
        void cancelledIsGone() {
            SlipDraft d = pending("c1:t1");
            d.setCancelledAt(LocalDateTime.now());
            when(draftMapper.selectById(7L)).thenReturn(d);
            assertThatThrownBy(() -> service.update(7L, draft(7L, 3L, 4), 3L)).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> service.get(7L, 3L)).isInstanceOf(ResourceNotFoundException.class);
        }

        @Test
        @DisplayName("続けて入れる: 取りやめ済み・伝票済みは 404、待ちでない物は 409")
        void takeFailures() {
            when(draftMapper.take(eq(7L), eq(5L), eq("塚田"), eq("c2:t9"), any())).thenReturn(0);
            when(draftMapper.selectById(7L)).thenReturn(null);
            assertThatThrownBy(() -> service.take(7L, "c2:t9", 5L, "塚田")).isInstanceOf(ResourceNotFoundException.class);

            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 1));
            assertThatThrownBy(() -> service.take(7L, "c2:t9", 5L, "塚田")).isInstanceOf(IllegalStateException.class);
        }

        @Test
        @DisplayName("取りやめは誰でも押せ、二人が同時に押しても片方を失敗にしない")
        void cancelIsIdempotent() {
            when(draftMapper.cancelPending(eq(7L), any(), eq(5L), eq("塚田"))).thenReturn(1, 0);
            service.cancelPending(7L, 5L, "塚田");
            SlipDraft d = pending("c1:t1");
            d.setCancelledAt(LocalDateTime.now());
            when(draftMapper.selectById(7L)).thenReturn(d);
            service.cancelPending(7L, 5L, "塚田");   // 2 回目も例外にならない
            verify(draftMapper, never()).deleteById(anyLong());
        }
    }

    @Nested
    @DisplayName("伝票になった待ち（V179・A 審査 #1088 ②・同じ 1 回目を二度買い取らない）")
    class FinalizedTests {

        private SlipDraft finalized() {
            SlipDraft d = draft(7L, 3L, 2);
            d.setPendingRound(2);
            d.setHolderToken("c2:t9");
            d.setFinalizedAt(LocalDateTime.of(2026, 10, 24, 11, 5));
            d.setFinalizedByName("塚田");
            d.setFinalizedSlipNo(100321);
            return d;
        }

        @Test
        @DisplayName("伝票を作る前: 伝票済みは誰が・いつ・何番を付けて断る。別の PC が取った待ちは MOVED")
        void assertCanBecomeSlip() {
            when(draftMapper.selectForUpdate(7L)).thenReturn(finalized());
            assertThatThrownBy(() -> service.assertCanBecomeSlip(7L, "c2:t9"))
                    .isInstanceOfSatisfying(SlipDraftService.DraftFinalizedException.class, e -> {
                        assertThat(e.getFinalizedByName()).isEqualTo("塚田");
                        assertThat(e.getFinalizedSlipNo()).isEqualTo(100321);
                        assertThat(e.getFinalizedAt()).isEqualTo(LocalDateTime.of(2026, 10, 24, 11, 5));
                    });

            SlipDraft taken = draft(8L, 3L, 1);
            taken.setPendingRound(2);
            taken.setHolderToken("c2:t9");
            taken.setHolderName("塚田");
            when(draftMapper.selectForUpdate(8L)).thenReturn(taken);
            assertThatThrownBy(() -> service.assertCanBecomeSlip(8L, "c1:t1")).isInstanceOf(SlipDraftService.DraftMovedException.class);
            service.assertCanBecomeSlip(8L, "c2:t9");   // 持ち主は通る
        }

        @Test
        @DisplayName("下書きが無い・取りやめた・印の無い呼び出しは伝票にしてよい（営業を止めない）")
        void missingOrCancelledPasses() {
            service.assertCanBecomeSlip(null, null);
            when(draftMapper.selectForUpdate(7L)).thenReturn(null);
            service.assertCanBecomeSlip(7L, "x");
            SlipDraft c = draft(9L, 3L, 0);
            c.setCancelledAt(LocalDateTime.now());
            when(draftMapper.selectForUpdate(9L)).thenReturn(c);
            service.assertCanBecomeSlip(9L, "x");
        }

        @Test
        @DisplayName("伝票にしたら印を付け、控えを片付ける。控えから伝票にしたら親の人の保存にも印")
        void markBecameSlip() {
            when(draftMapper.selectById(7L)).thenReturn(draft(7L, 3L, 0));
            service.markBecameSlip(7L, 55L, 100321, "塚田");
            verify(draftMapper).markFinalized(eq(7L), any(), eq("塚田"), eq(55L), eq(100321));
            verify(draftMapper).deleteAutoOf(7L);

            SlipDraft child = draft(8L, 3L, 0);
            child.setAutoOfDraftId(7L);
            when(draftMapper.selectById(8L)).thenReturn(child);
            service.markBecameSlip(8L, 56L, 100322, "塚田");
            verify(draftMapper).markFinalized(eq(7L), any(), eq("塚田"), eq(56L), eq(100322));
        }

        @Test
        @DisplayName("伝票済みの待ちへの保存・待ち・続ける・読み込みは断り、消す経路は行を残す")
        void everyWriteRefusesFinalized() {
            when(draftMapper.selectById(7L)).thenReturn(finalized());
            SlipDraft incoming = draft(7L, 3L, 2);
            incoming.setHolderToken("c2:t9");
            assertThatThrownBy(() -> service.update(7L, incoming, 3L)).isInstanceOf(SlipDraftService.DraftFinalizedException.class);
            assertThatThrownBy(() -> service.markWaiting(incoming, 3, 3L, "op")).isInstanceOf(SlipDraftService.DraftFinalizedException.class);
            when(draftMapper.take(eq(7L), any(), any(), any(), any())).thenReturn(0);
            assertThatThrownBy(() -> service.take(7L, "c3:t1", 5L, "op")).isInstanceOf(SlipDraftService.DraftFinalizedException.class);
            assertThatThrownBy(() -> service.get(7L, 3L)).isInstanceOf(SlipDraftService.DraftFinalizedException.class);
            service.delete(7L, 3L);
            verify(draftMapper, never()).deleteById(anyLong());
            verify(draftMapper, never()).updateById(any(SlipDraft.class));
            assertThat(service.waitState(7L).state()).isEqualTo("FINALIZED");
            assertThat(service.waitState(7L).finalizedSlipNo()).isEqualTo(100321);
        }
    }

    @Nested
    @DisplayName("待ちの今の態（V179・取られた後に伝票になって行が消えたのを元のタブが知る）")
    class WaitStateTests {

        @Test
        @DisplayName("行が無ければ GONE（別の PC で伝票になった／消された）—— 404 にしない")
        void goneWhenRowMissing() {
            when(draftMapper.selectById(7L)).thenReturn(null);
            assertThat(service.waitState(7L).state()).isEqualTo("GONE");
        }

        @Test
        @DisplayName("取りやめは CANCELLED、待ちは PENDING と持ち主の印、待ちでなければ NOT_PENDING")
        void cancelledPendingNotPending() {
            SlipDraft cancelled = draft(7L, 3L, 0);
            cancelled.setPendingRound(2);
            cancelled.setCancelledAt(LocalDateTime.now());
            SlipDraft pending = draft(8L, 99L, 0);   // 他人の待ちでも見える（全員に見える一覧と同じ）
            pending.setPendingRound(2);
            pending.setHolderToken("tokB");
            pending.setHolderName("佐藤");
            when(draftMapper.selectById(7L)).thenReturn(cancelled);
            when(draftMapper.selectById(8L)).thenReturn(pending);
            when(draftMapper.selectById(9L)).thenReturn(draft(9L, 3L, 0));

            assertThat(service.waitState(7L).state()).isEqualTo("CANCELLED");
            SlipDraftService.WaitState p = service.waitState(8L);
            assertThat(p.state()).isEqualTo("PENDING");
            assertThat(p.holderToken()).isEqualTo("tokB");
            assertThat(p.holderName()).isEqualTo("佐藤");
            assertThat(service.waitState(9L).state()).isEqualTo("NOT_PENDING");
        }
    }
}
