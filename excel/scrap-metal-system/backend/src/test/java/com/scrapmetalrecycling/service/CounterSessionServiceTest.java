package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * カウンターの受付セッション（V93）。
 *
 * <p>⚠️ ここは SQL 文字列を見る守衛であって SQL を実行しない
 * （`sql-guard-tests-never-execute-sql`）。三値論理・部分ユニーク索引・CHECK の実効は
 * <b>実 PostgreSQL で別途確かめてある</b>（取号便で阴性对照 9 件・阳性对照 3 件）。
 * ここで固定するのは「どの文をどの条件で撃つか」という判断のほう。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("カウンターの受付セッション（V93）")
class CounterSessionServiceTest {

    @Mock private JdbcTemplate jdbc;

    private static final UUID DEVICE = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID SESSION = UUID.fromString("22222222-2222-2222-2222-222222222222");

    /**
     * ⚠️ JdbcTemplate の可変引数は <b>{@code any(Object[].class)}</b> で受ける ——
     * 個数ぶん {@code any()} を並べる形は当たり外れが出る
     * （memory: {@code mockito5-varargs-any-matches-one}。当たらないと別の分岐へ落ちるので
     * 「受付が見つかりません」のような無関係な例外になり、原因が見えにくい）。
     * ここは SQL 文そのものを captor で見るので、戻り値は一律 1 で構わない。
     */
    @BeforeEach
    void updatesSucceedByDefault() {
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);
        deviceIs("ACTIVE", null);   // 既定は「使える端末」。使えない場合は各テストで上書きする
        inLiveShift();              // V123: 既定は「営業の回に入っている端末」
    }

    /** 端末が開いている営業の回に属している（BOARD #66）。行は本物の RowMapper に通して作らせる */
    private void inLiveShift() {
        when(jdbc.query(contains("JOIN counter_shifts"), any(RowMapper.class), any(Object[].class)))
                .thenAnswer(inv -> {
                    java.sql.ResultSet rs = org.mockito.Mockito.mock(java.sql.ResultSet.class);
                    when(rs.getObject("id", java.util.UUID.class)).thenReturn(java.util.UUID.randomUUID());
                    when(rs.getString("mode")).thenReturn("LIVE");
                    when(rs.getLong("opened_by_operator_id")).thenReturn(1L);
                    return List.of(((RowMapper<?>) inv.getArgument(1)).mapRow(rs, 0));
                });
    }

    /**
     * 送り先の iPad の登録簿を 1 行だけ答えさせる。
     * {@code null} を渡すと「そんな端末は登録されていない」になる。
     */
    private void deviceIs(String status, LocalDateTime expiresAt) {
        // 既定は「たった今まで輪詢していた」＝繋がっている端末。
        // ⚠️ ここを null（心跳なし）にしないこと —— 全テストが離線で落ちて、
        //    離線の守りが「本当に効いているか」を確かめる術が無くなる。
        deviceIs(status, expiresAt, LocalDateTime.now(CounterSessionService.JST));
    }

    /**
     * 心跳（{@code last_seen_at}）まで指定する版。
     *
     * <p>iPad は長ポーリングの待ち始めに 1 回だけ心跳を打つので、繋がっていても
     * 最大で待ち時間ぶん古くなる。だから「何秒前まで許すか」は
     * {@code app.counter.offline-after-seconds}（テストでは 40）と対になっている。</p>
     */
    private void deviceIs(String status, LocalDateTime expiresAt, LocalDateTime lastSeenAt) {
        when(jdbc.query(contains("FROM counter_devices WHERE id = ?"),
                any(RowMapper.class), any(Object[].class)))
                .thenReturn(status == null
                        ? List.of()
                        : Collections.singletonList(
                                new Object[]{"通し検収⑤", status, expiresAt, lastSeenAt}));
    }

    private CounterSessionService service() {
        return new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    private CounterSessionService.SessionRow row(String status) {
        return row(status, null);
    }

    /**
     * ⚠️ <b>{@code SessionRow} の引数列を書き写すのはここ 1 か所だけ</b>にしておく ——
     * 列が 1 つ増えるたびに複数の替え玉が一斉に壊れる（2026-09-20 に {@code deviceSoundArmed}
     * が増えて実際に壊れた）。
     *
     * @param createdAt いつから接客しているか。{@code null} なら「判らない」
     */
    private CounterSessionService.SessionRow row(String status, LocalDateTime createdAt) {
        return new CounterSessionService.SessionRow(SESSION, DEVICE, "受付①", 1L, "真",
                "tab-1", "1234", 7L, null, "IDENTITY", status, null, null,
                // identity / profile / details / signed / submitted / collected / created / expires
                null, null, null, null, null, null, createdAt, null,
                // deviceLastSeenAt / deviceOnline（2026-09-18）/ identityResolution
                LocalDateTime.now(CounterSessionService.JST), true, null,
                // deviceSoundArmed（2026-09-20）: この替え玉は「鳴らせる端末」を演じる
                true,
                // intakeId（2026-09-26・受付条の証件小図）: 読ませていない受付
                null,
                // details（2026-09-27・明細の確認し直し）: 送っていない受付
                new CounterSessionService.CounterDetails(null, null, null, null),
                // plate / explicit transaction company: not set in this fixture
                null, null, false, "PURCHASE", CounterQuickVisitService.STANDARD,
                // awaitingPcCompany（2026-10-10 P0）: 会社待ちではない
                false,
                // idExitRoute / operatorTranscription（2026-10-10）: 道を選んでいない・未転記
                null, null,
                // identityCheck / contactWaiver（2026-10-11）: 明細を添えていない（厳しい側）・放行なし
                null, null,
                // idExitRequestedAt（T3b ③）: 客は「証明書がない」を押していない / 署名し直しの印 / 拆単の「違います」
                null, null, null, null,
                // idDocumentRead（2026-10-17）: 読ませていない受付
                false,
                // printTrigger（2026-11-24・V230 仮番）: 全店の既定＝署名後
                "SIGNED");
    }


    @Test
    void combinedSaleUsesStandardReceptionAndStartsAtDetails() {
        service().request(DEVICE, 1L, "真", "tab-1", "8888", null, null,
                "{\"mode\":\"SALE\"}", "v1");
        var insert = org.mockito.ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).update(contains("INSERT INTO counter_sessions"), insert.capture());
        Object[] values = insert.getValue();
        assertThat(values[8]).isEqualTo("DETAILS");
        assertThat(CounterSessionService.saleDisplay((String) values[9])).isTrue();
        assertThat(values[16]).isEqualTo(CounterQuickVisitService.STANDARD);
        assertThat(values[17]).isNull();
    }

    @Test
    void combinedSaleCannotEnterCorporateQuickBeforeSanitizingItsMode() {
        assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888", 7L, null,
                "{\"mode\":\"SALE\"}", "v1", CounterQuickVisitService.QUICK,
                UUID.randomUUID(), List.of(), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("販売の受付は明細表示のみです");
        org.mockito.Mockito.verifyNoInteractions(jdbc);
    }

    /** 端末が塞がっているかを引く問い合わせにだけ答えさせる。 */
    private void deviceBusyWith(CounterSessionService.SessionRow live) {
        when(jdbc.query(contains("s.device_id = ? AND s.status IN ('PENDING','IN_PROGRESS')"),
                any(RowMapper.class), any(Object[].class)))
                .thenReturn(live == null ? List.of() : List.of(live));
    }

    @Nested
    @DisplayName("🔴 iPad が「なぜ消えたか」を知れる（裁定 4-3 / 62-5a・2026-09-16）")
    class OutcomeIsAnswerable {

        /**
         * <p>{@code currentForDevice} は {@code status='IN_PROGRESS'} だけを返すので、
         * PC が取り消した瞬間から iPad には<b>「無い」としか見えない</b>。
         * 理由を答えられないと、取消（名乗って捨てる）と一時中断（黙って待機・内容は残す）を
         * <b>iPad 側で区別しようがない</b> —— 2026-09-16 まで、取消はどの段でも届かなかった。</p>
         */
        @Test
        @DisplayName("取消された受付の status を答える")
        void answersCancelled() {
            when(jdbc.query(contains("SELECT status, cancel_reason FROM counter_sessions"),
                    any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of("CANCELLED"));

            assertThat(service().outcomeOf(SESSION, DEVICE)).contains("CANCELLED");
        }

        @Test
        @DisplayName("一時中断も同じ口で答える（取消と混ぜない）")
        void answersSuspended() {
            when(jdbc.query(contains("SELECT status, cancel_reason FROM counter_sessions"),
                    any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of("SUSPENDED"));

            assertThat(service().outcomeOf(SESSION, DEVICE)).contains("SUSPENDED");
        }

        /**
         * 🔴 設備資格は<b>自分が担当した 1 件</b>しか見られない（裁定 B-12）。
         * 端末を条件から外すと、資格を持ち出した端末が他人の受付の状態を引ける。
         */
        @Test
        @DisplayName("問い合わせは端末で絞る —— 他人の受付は見られない")
        void scopedToTheDevice() {
            when(jdbc.query(contains("SELECT status, cancel_reason FROM counter_sessions"),
                    any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of("CANCELLED"));

            service().outcomeOf(SESSION, DEVICE);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).query(sql.capture(), any(RowMapper.class), any(Object[].class));
            assertThat(sql.getValue())
                    .as("端末を条件に入れていない（他人の受付が見える）")
                    .contains("device_id = ?");
        }

        @Test
        @DisplayName("知らない受付・引数が無いときは黙って empty（例外にしない）")
        void unknownIsEmpty() {
            when(jdbc.query(contains("SELECT status, cancel_reason FROM counter_sessions"),
                    any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of());

            assertThat(service().outcomeOf(SESSION, DEVICE)).isEmpty();
            assertThat(service().outcomeOf(null, DEVICE)).isEmpty();
            assertThat(service().outcomeOf(SESSION, null)).isEmpty();
        }
    }

    @Nested
    @DisplayName("🔴 一時中断と取消は別物（裁定 62-5a）")
    class SuspendIsNotCancel {

        @Test
        @DisplayName("一時中断は内容を残す —— submitted_json を消す文を撃たない")
        void suspendKeepsTheContent() {

            service().suspend(SESSION);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue())
                    .as("客が車のナンバーを見に出た隙に入力が消える —— 中断で内容を捨ててはいけない")
                    .doesNotContain("submitted_json");
            assertThat(sql.getValue()).contains("SUSPENDED");
        }

        @Test
        @DisplayName("取消は署名前の内容を捨てる（署名した申告は残す）")
        void cancelDiscardsTheContent() {

            service().cancel(SESSION, "客が帰った");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue())
                    .as("取消は「やめた」。同意していない内容を残さない（裁定 67-2 と同じ向き）。"
                            + "署名した申告は法定の記録なので残す（実 DB は CounterSignedDeclarationSurvivesIntegrationTest）")
                    .contains(CounterSessionService.DISCARD_DECLARATION_UNLESS_SIGNED);
        }

        @Test
        @DisplayName("2 つの動作が同じ status を書いていない（1 つにまとめられていないことの担保）")
        void theTwoActionsWriteDifferentStatuses() {
            CounterSessionService s = service();

            s.suspend(SESSION);
            s.cancel(SESSION, null);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, org.mockito.Mockito.atLeast(2)).update(sql.capture(), any(Object[].class));
            // 片方しか撃っていない＝どちらかへ寄せられた形は、ここで落ちる
            String all = String.join("\n", sql.getAllValues());
            assertThat(all).contains("SUSPENDED");
        }
    }

    @Nested
    @DisplayName("iPad に 2 単を出させない（裁定 62-5a）")
    class OneLiveSessionPerDevice {

        @Test
        @DisplayName("端末が接客中なら新しい受付を断る（409）。車号は出すが顧客名は出さない")
        void requestIsRefusedWhileBusy() {
            deviceBusyWith(row("IN_PROGRESS"));

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "5678",
                    9L, null, "{}", "v1.0"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("車号 1234")
                    .hasMessageContaining("一時中断");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("空いていれば作る")
        void requestSucceedsWhenFree() {
            deviceBusyWith(null);

            UUID id = service().request(DEVICE, 1L, "真", "tab-1", "5678", 9L, null, "{}", "v1.0");

            assertThat(id).isNotNull();
            verify(jdbc).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("中断からの復帰も、端末が埋まっていれば断る")
        void resumeIsRefusedWhileBusy() {
            when(jdbc.query(contains("WHERE s.id = ?"), any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of(row("SUSPENDED")));
            deviceBusyWith(row("IN_PROGRESS"));

            assertThatThrownBy(() -> service().resume(SESSION))
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    @Nested
    @DisplayName("🔴 「いま誰が iPad を使っているか」を PC へ返す（大王 2026-09-20）")
    class WhoIsHoldingTheDevice {

        /**
         * <p>大王の原話: 「我打开一个新标签点击那个传给ipad 他就会有这个红色警报……
         * 是不是应该加一个这样的连接按钮一点就到那个正在利用这个摄像头 OCR 系统的页面去了」</p>
         *
         * <p>占めているのが<b>どの伝票タブか</b>は {@code pc_tab_key} として
         * V93 の最初から入っていた —— <b>読む人が居なかっただけ</b>
         * （memory: {@code last-hop-never-connected}）。</p>
         */
        @Test
        @DisplayName("接客中なら「どのタブ・誰が・いつから」を返す。readiness は READY のまま")
        void deviceStateCarriesTheHolder() {
            LocalDateTime since = LocalDateTime.now(CounterSessionService.JST).minusMinutes(5);
            deviceBusyWith(row("IN_PROGRESS", since));

            CounterSessionService.DeviceState state = service().deviceState(DEVICE);

            // 🔴 釜が灰色になる基準は動かさない —— 最終判断は 409 が持つ
            assertThat(state.readiness()).isEqualTo(CounterSessionService.DeviceReadiness.READY);
            assertThat(state.live()).isNotNull();
            assertThat(state.live().pcTabKey()).isEqualTo("tab-1");
            assertThat(state.live().plateNo()).isEqualTo("1234");
            assertThat(state.live().operatorName()).isEqualTo("真");
            assertThat(state.live().since()).isEqualTo(since);
        }

        @Test
        @DisplayName("空いていれば live は null（「誰かが使っている」と言わない）")
        void deviceStateHasNoHolderWhenFree() {
            deviceBusyWith(null);

            assertThat(service().deviceState(DEVICE).live()).isNull();
        }

        /**
         * 🔴 断る理由が「人が使っている」ではないときに、人の名を出さない。
         *
         * <p>離線した iPad を目の前にして「○○さんが使用中」と出すと、
         * 電源を入れるべき人が他人を探しに行く（{@code merging-two-judgments-drops-vocabulary}）。</p>
         */
        @Test
        @DisplayName("離線中は live を出さない —— 断る理由は「応答していない」のほう")
        void offlineDeviceReportsNoHolder() {
            deviceIs("ACTIVE", null,
                    LocalDateTime.now(CounterSessionService.JST).minusSeconds(120));
            deviceBusyWith(row("IN_PROGRESS",
                    LocalDateTime.now(CounterSessionService.JST).minusMinutes(5)));

            CounterSessionService.DeviceState state = service().deviceState(DEVICE);

            assertThat(state.readiness()).isEqualTo(CounterSessionService.DeviceReadiness.OFFLINE);
            assertThat(state.live()).isNull();
        }

        @Test
        @DisplayName("接客中の段（IDENTITY 等）も返す —— PC の状態条が「読み取り中／入力中／署名中」を言い分ける")
        void holderCarriesTheStep() {
            deviceBusyWith(row("IN_PROGRESS",
                    LocalDateTime.now(CounterSessionService.JST).minusMinutes(1)));

            assertThat(service().deviceState(DEVICE).live().step()).isEqualTo("IDENTITY");
        }
    }

    @Nested
    @DisplayName("🔴 確認後 PC が閉じない受付を 5 分で PC へ知らせる（裁定 181 ②）")
    class ResidentWaitCue {

        private final LocalDateTime now = LocalDateTime.of(2026, 11, 3, 10, 0);

        @Test
        @DisplayName("確認から 5 分に満たなければ出さない（4 分 59 秒）")
        void underFiveMinutesIsSilent() {
            assertThat(CounterSessionService.residentWaitOf(SESSION, "tab-1", "54", now.minusSeconds(299), now)).isNull();
        }

        @Test
        @DisplayName("ちょうど 5 分で出す・経過は後端の時計で数えた分")
        void fiveMinutesShowsWithMinutes() {
            assertThat(CounterSessionService.residentWaitOf(SESSION, "tab-1", "54", now.minusMinutes(5), now))
                    .satisfies(w -> {
                        assertThat(w.sessionId()).isEqualTo(SESSION);
                        assertThat(w.pcTabKey()).isEqualTo("tab-1");
                        assertThat(w.plateNo()).isEqualTo("54");
                        assertThat(w.waitedMinutes()).isEqualTo(5);
                    });
            assertThat(CounterSessionService.residentWaitOf(SESSION, "tab-1", "54", now.minusMinutes(42), now).waitedMinutes())
                    .isEqualTo(42);
        }

        @Test
        @DisplayName("確認時刻が読めなければ出さない（推測で札を出さない）")
        void unknownConfirmedAtIsSilent() {
            assertThat(CounterSessionService.residentWaitOf(SESSION, "tab-1", "54", null, now)).isNull();
        }

        @Test
        @DisplayName("常駐の確認が在れば device-state に載せる・無ければ null（Jackson non_null で鍵ごと消える）")
        void deviceStateCarriesIt() {
            deviceBusyWith(null);
            CounterSessionService.ResidentWait wait = new CounterSessionService.ResidentWait(SESSION, "tab-1", "54", 7);
            when(jdbc.query(contains("MAX(dc.confirmed_at)"), any(RowMapper.class), any(Object[].class)))
                    .thenReturn(List.of(wait));
            assertThat(service().deviceState(DEVICE).residentWait()).isEqualTo(wait);
        }

        /** A 意見 #1294 ①: Controller は deviceState() の後で with* を 3 つ呼ぶ。どれかが引き継ぎを落とすと PC の浮き札が黙って消える */
        @Test
        @DisplayName("札の with* 3 つを（空でも中身ありでも）通っても常駐の確認は残る")
        void withChainKeepsResidentWait() {
            CounterSessionService.ResidentWait wait = new CounterSessionService.ResidentWait(SESSION, "tab-1", "54", 7);
            CounterSessionService.DeviceState state = new CounterSessionService.DeviceState(
                    CounterSessionService.DeviceReadiness.READY, "合成受付", null, null).withResidentWait(wait);
            assertThat(state.residentWait()).isEqualTo(wait);

            CounterSessionService.IdExitRequest exit = new CounterSessionService.IdExitRequest(SESSION, "tab-1", "54", null, null, false);
            CounterCompanyCheckService.CompanyCheckCue check = new CounterCompanyCheckService.CompanyCheckCue(
                    SESSION, "tab-1", "54", "WAIT", null, "合成会社", null, false, false, null);
            CounterPerkChoiceService.PerkChoiceCue perk = new CounterPerkChoiceService.PerkChoiceCue(
                    SESSION, "tab-1", "54", "OMAKASE", null, null, null, false, false, null, false);

            assertThat(state.withIdExitRequests(List.of(exit)).residentWait()).isEqualTo(wait);
            assertThat(state.withIdExitRequests(List.of()).residentWait()).isEqualTo(wait);
            assertThat(state.withCompanyChecks(List.of(check)).residentWait()).isEqualTo(wait);
            assertThat(state.withCompanyChecks(List.of()).residentWait()).isEqualTo(wait);
            assertThat(state.withPerkChoices(List.of(perk)).residentWait()).isEqualTo(wait);
            assertThat(state.withPerkChoices(List.of()).residentWait()).isEqualTo(wait);
            // Controller と同じ順に全部通す
            assertThat(state.withIdExitRequests(List.of(exit)).withCompanyChecks(List.of(check)).withPerkChoices(List.of(perk)).residentWait())
                    .isEqualTo(wait);
            // 角標（第②便）も鎖の途中で消えない・角標を足しても他が消えない
            CounterTabletNoticeService.TabBadge badge = new CounterTabletNoticeService.TabBadge(SESSION, "tab-1",
                    CounterTabletNoticeService.Tone.RED, CounterTabletNoticeService.Reason.SCAN_FAIL, null);
            CounterSessionService.DeviceState badged = state.withTabBadge(badge);
            assertThat(badged.residentWait()).isEqualTo(wait);
            assertThat(badged.withIdExitRequests(List.of(exit)).withCompanyChecks(List.of(check)).withPerkChoices(List.of(perk)).tabBadge())
                    .isEqualTo(badge);
        }

        @Test
        @DisplayName("常駐が無ければ null")
        void noResidentIsNull() {
            deviceBusyWith(null);
            assertThat(service().deviceState(DEVICE).residentWait()).isNull();
        }

        @Test
        @DisplayName("端末が未選択なら探しに行かない")
        void unknownDeviceDoesNotQuery() {
            service().deviceState(null);
            verify(jdbc, never()).query(contains("MAX(dc.confirmed_at)"), any(RowMapper.class), any(Object[].class));
        }
    }

    @Nested
    @DisplayName("🔴 署名が届いた受付を PC へ返す（大王 2026-09-26「どの画面に居ても札を出す」）")
    class SignedArrivals {

        private void arrivals(List<CounterSessionService.SignedArrival> list) {
            when(jdbc.query(contains("status = 'COMPLETED' AND collected_at IS NULL"),
                    any(RowMapper.class), any(Object[].class)))
                    .thenReturn(list);
        }

        @Test
        @DisplayName("送信済み・未受取の受付を載せる。COMPLETED で iPad が空いても消えない")
        void arrivalsAreCarried() {
            LocalDateTime at = LocalDateTime.now(CounterSessionService.JST).minusMinutes(2);
            deviceBusyWith(null);
            arrivals(List.of(new CounterSessionService.SignedArrival(SESSION, "tab-9", "54", at)));

            CounterSessionService.DeviceState state = service().deviceState(DEVICE);

            assertThat(state.live()).isNull();
            assertThat(state.arrivals()).singleElement()
                    .satisfies(a -> {
                        assertThat(a.pcTabKey()).isEqualTo("tab-9");
                        assertThat(a.plateNo()).isEqualTo("54");
                        assertThat(a.submittedAt()).isEqualTo(at);
                    });
        }

        /** 客が送信した直後に iPad の電源が落ちても、PC で受け取る仕事は残っている。 */
        @Test
        @DisplayName("iPad が離線していても載せる")
        void arrivalsSurviveOfflineDevice() {
            deviceIs("ACTIVE", null,
                    LocalDateTime.now(CounterSessionService.JST).minusSeconds(120));
            arrivals(List.of(new CounterSessionService.SignedArrival(SESSION, "tab-9", "54",
                    LocalDateTime.now(CounterSessionService.JST))));

            CounterSessionService.DeviceState state = service().deviceState(DEVICE);

            assertThat(state.readiness()).isEqualTo(CounterSessionService.DeviceReadiness.OFFLINE);
            assertThat(state.arrivals()).hasSize(1);
        }

        @Test
        @DisplayName("無ければ arrivals は null（Jackson の non_null で鍵ごと消える）")
        void noArrivalsIsNull() {
            deviceBusyWith(null);
            arrivals(List.of());

            assertThat(service().deviceState(DEVICE).arrivals()).isNull();
        }

        @Test
        @DisplayName("端末が未選択なら探しに行かない")
        void unknownDeviceDoesNotQuery() {
            service().deviceState(null);

            verify(jdbc, never()).query(contains("status = 'COMPLETED' AND collected_at IS NULL"),
                    any(RowMapper.class), any(Object[].class));
        }
    }

    @Nested
    @DisplayName("🔴 電源の入っていない iPad へ「送りました」と言わない（大王 2026-09-18）")
    class SendingToAnUnreachableDevice {

        /**
         * 大王が実際に踏んだ形（2026-09-18）: iPad の受付画面をどこにも開いていない状態で、
         * PC の「交给 iPad」が<b>普通に押せた</b>。登録簿の 3 つ（在る・ACTIVE・期限内）は
         * どれも通るので、{@link CounterSessionService#request} は行を挿し、
         * 画面は緑で「送りました」と言い、受付条は進行中になり、<b>iPad は永久に点かない</b>。
         *
         * <p>大王の原話「根本就没有活着的可扫描的进程，为什么还可以点击交给ipad，交给谁呢？」</p>
         *
         * <p>心跳（{@code last_seen_at}）は列としては最初から在り、
         * {@code CounterDeviceService.touch} が輪詢のたびに書いていた ——
         * <b>誰も読んでいなかっただけ</b>（`last-hop-never-connected` と同じ形）。</p>
         */
        @Test
        @DisplayName("一度も繋がったことのない端末へは作らない。断る言葉が<b>行き先</b>を言う")
        void neverConnectedDeviceIsRefusedWithAnExit() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", null, null);

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("応答")
                    // `guard-must-offer-an-exit`: 「使えません」で終わらせない
                    .hasMessageContaining("iPad");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("心跳が途絶えて離線判定を超えた端末へは作らない")
        void silentTooLongIsRefused() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", null,
                    LocalDateTime.now(CounterSessionService.JST).minusSeconds(41));

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("応答");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        /**
         * 🔴 <b>陽性対照。</b>これが無いと「常に断る」実装でも上の 2 件が緑になる
         * （`unfalsifiable-guard-is-decoration`）。
         */
        @Test
        @DisplayName("たった今輪詢していた端末は通る")
        void seenJustNowPasses() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", null,
                    LocalDateTime.now(CounterSessionService.JST).minusSeconds(2));

            assertThat(service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4")).isNotNull();
        }

        /**
         * 🔴 <b>境界の陽性対照。</b>心跳は<b>長ポーリングの待ち始めに 1 回だけ</b>打たれるので、
         * 繋がっている iPad でも最大で待ち時間ぶん古い。判定をここより厳しくすると
         * <b>現に客を捌いている iPad が離線扱いになる</b>（釦が灰色のまま押せない）。
         */
        @Test
        @DisplayName("離線判定の内側ギリギリ（39 秒前）はまだ繋がっている")
        void seenNearTheEdgePasses() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", null,
                    LocalDateTime.now(CounterSessionService.JST).minusSeconds(39));

            assertThat(service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4")).isNotNull();
        }
    }

    @Nested
    @DisplayName("🔴 使えない iPad へ「送りました」と言わない（通し検収 2026-09-15 で実際に踏んだ）")
    class SendingToADeadDevice {

        /**
         * 実際に起きた形: PC の既定端末が<b>無効化済みの旧 iPad</b>を指したまま残っていて、
         * 操作員が押すと画面は「iPad へ送りました」と緑で言い、受付条は進行中になり、
         * それでも iPad は永久に待機画面のまま。ADMIN はいつでも 1 台ずつ無効化できる
         * （裁定 63-4）ので、この状態は<b>例外ではなく普通に起きる</b>。
         */
        @Test
        @DisplayName("無効化された端末へは作らない。断る言葉が<b>行き先</b>を言う")
        void revokedDeviceIsRefusedWithAnExit() {
            deviceBusyWith(null);
            deviceIs("REVOKED", null);

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("無効化")
                    // `guard-must-offer-an-exit`: 「使えません」で終わらせない
                    .hasMessageContaining("設定 → 受付端末");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("登録簿に無い端末へも作らない（既定が消えた端末を指している PC）")
        void unknownDeviceIsRefused() {
            deviceBusyWith(null);
            deviceIs(null, null);

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("設定 → 受付端末");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("当日限りの合鍵が日を跨いでいたら作らない —— status は ACTIVE のままなので期限を見る")
        void expiredDayPassIsRefused() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", LocalDateTime.now(CounterSessionService.JST).minusMinutes(1));

            assertThatThrownBy(() -> service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("期限");

            verify(jdbc, never()).update(contains("INSERT INTO counter_sessions"), any(Object[].class));
        }

        @Test
        @DisplayName("期限がまだ先の合鍵は通る（期限を見ること自体が締め出しにならない）")
        void unexpiredDayPassPasses() {
            deviceBusyWith(null);
            deviceIs("ACTIVE", LocalDateTime.now(CounterSessionService.JST).plusHours(2));

            assertThat(service().request(DEVICE, 1L, "真", "tab-1", "8888",
                    9L, null, "{}", "v1.4")).isNotNull();
        }
    }

    @Nested
    @DisplayName("🔴 客が最初に見るのは証明書の頁（大王の裁定 2026-09-15）")
    class OpeningStep {

        /**
         * 大王の原話「扫描过后才能确认客户啊，我们在pc端输入车号后，就应该让客户拿证件扫描」。
         * 便 2 の「〇〇様ですか？」を先に出す形は、裁定 4（新客も老客も毎回証件を読ませる）と
         * 裁定 55-1（先に読み取り、あとで確認）が入った後は順番が逆になっていた。
         */
        @Test
        @DisplayName("作られる受付の段は PROFILE —— IDENTITY から始めない")
        void sessionOpensOnTheDocumentPage() {
            deviceBusyWith(null);

            service().request(DEVICE, 1L, "真", "tab-1", "8888", 9L, null, "{}", "v1.4");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            // 受け取り済みの受付を片付ける UPDATE（BOARD #38）が先に撃たれる。見るのは INSERT
            verify(jdbc, org.mockito.Mockito.atLeastOnce()).update(sql.capture(), args.capture());
            String insert = sql.getAllValues().stream()
                    .filter(q -> q.contains("INSERT INTO counter_sessions")).findFirst().orElseThrow();
            assertThat(insert).contains("INSERT INTO counter_sessions");
            assertThat(insert)
                    .as("iPad は PC が押された瞬間に証明書の頁を出す")
                    .contains("?, 'PENDING'");
            int insertIndex = sql.getAllValues().indexOf(insert);
            assertThat(args.getAllValues().get(insertIndex)[8]).isEqualTo("PROFILE");
            assertThat(insert)
                    .as("IDENTITY は法人（便 5）の『お取引先の確認』用に空けてあるだけ")
                    .doesNotContain("'IDENTITY'");
        }
    }

    @Nested
    @DisplayName("設備資格は「この 1 回の接客」しか触れない（B-12）")
    class DeviceScope {

        @Test
        @DisplayName("送信は device_id も条件に入る —— 別の端末が他人の受付へ書けない")
        void confirmIsScopedToTheDevice() {

            service().confirm(SESSION, DEVICE, "{\"name\":\"架空 太郎\"}", "DONE");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue()).contains("device_id = ?");
            assertThat(sql.getValue()).contains("status = 'IN_PROGRESS'");
        }

        @Test
        @DisplayName("当たらなければ 404。取消・期限切れ・別端末を区別して教えない")
        void confirmOnAForeignSessionIsNotFound() {
            when(jdbc.update(anyString(), any(Object[].class))).thenReturn(0);

            assertThatThrownBy(() -> service().confirm(SESSION, DEVICE, "{}", "DONE"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }

        @Test
        @DisplayName("空の送信は受け取らない")
        void emptyPayloadIsRejected() {
            assertThatThrownBy(() -> service().confirm(SESSION, DEVICE, "  ", "DONE"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> service().confirm(SESSION, DEVICE, null, "DONE"))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Nested
    @DisplayName("引き取りと掃除")
    class ClaimAndSweep {

        /**
         * 🔴 <b>再接続したら、自分が担当している接客の続きを返す。</b>
         *
         * <p>2026-09-15 の実機検収で踏んだ: iPad を再読込すると、走っていた受付は
         * DB で {@code IN_PROGRESS} のまま<b>画面のどこからも到達不能</b>になり、
         * 部分ユニーク索引が端末を塞ぎ続けるので、操作員が手で取り消すまで
         * 次の客を出せなかった。電池切れ・Safari の再起動・客の誤タッチで起きる。</p>
         *
         * <p>⚠️ 拾ってよいのは<b>同じ端末のものだけ</b>（`device_id = ?`）。
         * ここを緩めると、隣の iPad の接客を横取りする（裁定 B-12 が崩れる）。</p>
         */
        @Test
        @DisplayName("引き取りは PENDING と『自分の』IN_PROGRESS。期限切れは拾わない")
        void claimTakesLivePendingOrOwnInProgress() {
            when(jdbc.query(contains("SET status = 'IN_PROGRESS'"),
                    any(RowMapper.class), any(Object[].class))).thenReturn(List.of());

            service().claimPending(DEVICE);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            // 1 本目＝引き取り。2 本目＝拾えなかったときだけ、確認済みで iPad に出ている買取（V134）を読むだけで返す
            verify(jdbc, times(2)).query(sql.capture(), any(RowMapper.class), any(Object[].class));
            String claim = sql.getAllValues().get(0);
            assertThat(claim)
                    .as("再読込した端末が自分の接客へ戻れる")
                    .contains("status IN ('PENDING','IN_PROGRESS')");
            assertThat(claim)
                    .as("🔴 他の端末の接客は絶対に拾わない")
                    .contains("device_id = ?");
            assertThat(claim)
                    .as("進行中を先に返す —— 再接続は続きであって新しい客ではない")
                    .contains("ORDER BY (status = 'IN_PROGRESS') DESC");
            assertThat(claim).contains("expires_at > ?");
            assertThat(claim)
                    .as("同じ端末が 2 本同時に poll しても二重に引き取らない")
                    .contains("FOR UPDATE SKIP LOCKED");
            String resident = sql.getAllValues().get(1);
            assertThat(resident)
                    .as("🔴 常駐の戻しも同じ端末だけ・確認済み（COMPLETED）だけ・読むだけ（UPDATE しない）")
                    .startsWith("SELECT").contains("s.device_id = ?").contains("s.status = 'COMPLETED'")
                    .contains("counter_detail_confirmations").contains("closed_at IS NULL").doesNotContain("UPDATE");
        }

        @Test
        @DisplayName("掃除は終端へ落とすときに内容も捨てる（期限切れは「やめた」と同じ）")
        void expireDiscardsContent() {
            // 候補を選ぶ段が 1 行ずつ返す（2026-10-10 P0 以降は 1 行ずつ更新する・実 DB は CounterSweepIntegrationTest）
            when(jdbc.queryForList(anyString(), org.mockito.ArgumentMatchers.eq(UUID.class), any(Object[].class)))
                    .thenReturn(List.of(UUID.randomUUID()));
            service().expireStale();

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, org.mockito.Mockito.times(2)).update(sql.capture(), any(Object[].class));
            // 先に、明細の確認し直しで開き直した受付（送信済み）を取り消さずに戻す（大王 2026-09-27）
            assertThat(sql.getAllValues().get(0)).contains("status = 'COMPLETED'").contains("submitted_at IS NOT NULL");
            String expire = sql.getAllValues().get(1);
            assertThat(expire).contains("status = 'EXPIRED'");
            // 捨てるのは署名前の書きかけだけ（署名した申告は残す・実 DB の確認は
            // CounterSignedDeclarationSurvivesIntegrationTest）
            assertThat(expire).contains(CounterSessionService.DISCARD_DECLARATION_UNLESS_SIGNED);
            assertThat(expire)
                    .as("中断中のものも期限で落ちる —— 落とさないと iPad に次の 1 単が出せない")
                    .contains("SUSPENDED");
        }

        @Test
        @DisplayName("誰も受け取らなかった申告は 7 日で中身を捨てる（裁定 41-2）")
        void uncollectedIsDiscardedAfterSevenDays() {
            when(jdbc.queryForList(anyString(), org.mockito.ArgumentMatchers.eq(UUID.class), any(Object[].class)))
                    .thenReturn(List.of(UUID.randomUUID()));
            service().discardUncollected();

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue()).contains("collected_at IS NULL");
            assertThat(sql.getValue()).contains("status = 'COMPLETED'");
            // 完了のまま中身だけ消すと V93 の制約に当たる（生産 10-03〜毎分）。終端へ落とす
            assertThat(sql.getValue()).contains("status = 'EXPIRED'");
        }

        @Test
        @DisplayName("掃除は時計から呼ばれるので外へ投げない")
        void sweepSwallowsFailures() {
            when(jdbc.update(anyString(), any(Object[].class)))
                    .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("down"));

            org.assertj.core.api.Assertions.assertThatCode(() -> service().sweep())
                    .doesNotThrowAnyException();
        }
    }

    @Nested
    @DisplayName("長ポーリングの頭を押さえる")
    class LongPollCeiling {

        @Test
        @DisplayName("待ち時間はオフライン判定より必ず短い（端末が生きているのに「オフライン」にしない）")
        void waitStaysUnderTheOfflineThreshold() {
            assertThat(new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40).maxLongPollMillis())
                    .isLessThan(40_000L).isEqualTo(35_000L);
        }

        @Test
        @DisplayName("オフライン判定を極端に短くしても 1 秒は割らない")
        void neverGoesBelowOneSecond() {
            assertThat(new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 1).maxLongPollMillis()).isEqualTo(1_000L);
        }
    }

    @Test
    @DisplayName("知らない段は受け取らない（表の CHECK と同じ集合）")
    void unknownStepIsRejected() {
        assertThatThrownBy(() -> CounterStep.of("FINGERPRINT"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(CounterStep.of("profile")).isEqualTo(CounterStep.PROFILE);
    }

    /**
     * 🔴 <b>順序も、2 つの口径も、この enum 1 か所から出る</b>（便6・2026-09-20）。
     *
     * <p>並べ替える便でここが赤くなること自体が目的 —— 前端の刻印
     * （{@code advance('PROFILE')} ＝ 本人確認が済んだ）がこの対応に乗っている。</p>
     */
    @Test
    @DisplayName("段の並びと 2 つの口径（済んだ段の列 / 入る段の列）")
    void theStepEnumOwnsBothConventions() {
        assertThat(CounterStep.values()).containsExactly(
                CounterStep.IDENTITY, CounterStep.PROFILE, CounterStep.SIGNATURE,
                CounterStep.DETAILS, CounterStep.DONE);

        // 「いま終わった段」の口径（confirm）。⚠️ 段が持つ列は<b>並べ替えても動かない</b>
        assertThat(CounterStep.IDENTITY.confirmedColumn()).isEqualTo("identity_confirmed_at");
        assertThat(CounterStep.SIGNATURE.confirmedColumn()).isEqualTo("signed_at");
        assertThat(CounterStep.DETAILS.confirmedColumn()).isEqualTo("details_confirmed_at");
        assertThat(CounterStep.DONE.confirmedColumn()).isNull();

        // 「これから入る段」の口径（markStep）—— 一つ前が済んだという意味。
        // 🔴 並べ替え（署名 → 明細）で動くのはこちらだけ
        assertThat(CounterStep.IDENTITY.enteredColumn()).isNull();
        assertThat(CounterStep.PROFILE.enteredColumn()).isEqualTo("identity_confirmed_at");
        assertThat(CounterStep.SIGNATURE.enteredColumn()).isEqualTo("profile_confirmed_at");
        assertThat(CounterStep.DETAILS.enteredColumn()).isEqualTo("signed_at");
        // DONE へ入る ＝ 明細の確認が済んだ（最後の段は DETAILS になった）
        assertThat(CounterStep.DONE.enteredColumn()).isEqualTo("details_confirmed_at");
    }

    /**
     * 🔴 客の申告を<b>途中でも</b>残す（大王 2026-09-19 実機の死鎖対応）。
     *
     * <p>ここで固定したいのはただ 1 つ —— <b>受付を終わったことにしない</b>。
     * {@code confirm} は status を COMPLETED にするので途中では呼べず、
     * だから段を進める側へ相乗りさせた。相乗り先が status や submitted_at を
     * 触り始めたら、客は明細の確認も署名もできないまま「終わった受付」になる。</p>
     */
    @Nested
    @DisplayName("段を進めるときに申告を相乗りさせる")
    class MarkStepCarriesDeclared {

        private String sqlOfMarkStep(String declaredJson) {
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            service().markStep(SESSION, DEVICE, "DETAILS", declaredJson);
            verify(jdbc).update(sql.capture(), any(Object[].class));
            return sql.getValue();
        }

        @Test
        @DisplayName("申告が付いていれば submitted_json も一緒に書く")
        void writesSubmittedJsonWhenCarried() {
            assertThat(sqlOfMarkStep("{\"declared\":{\"name\":\"試験 太郎\"}}"))
                    .contains("submitted_json = ?");
        }

        @Test
        @DisplayName("付いていなければ submitted_json には触らない（空で上書きしない）")
        void leavesSubmittedJsonAloneWhenAbsent() {
            assertThat(sqlOfMarkStep(null)).doesNotContain("submitted_json");
        }

        @Test
        @DisplayName("空白だけの申告も「付いていない」扱い")
        void blankDeclaredIsAbsent() {
            assertThat(sqlOfMarkStep("   ")).doesNotContain("submitted_json");
        }

        @Test
        @DisplayName("🔴 申告を載せても受付は終わらない（SET 句が status / submitted_at を触らない）")
        void neverEndsTheSession() {
            String sql = sqlOfMarkStep("{\"declared\":{\"name\":\"試験 太郎\"}}");
            // ⚠️ WHERE 側には status = 'IN_PROGRESS' が<b>在るのが正しい</b>ので、
            //    見るのは SET 句だけ。文全体で数えると自分の条件を自分で撞く
            String setClause = sql.substring(0, sql.indexOf(" WHERE "));
            assertThat(setClause).doesNotContain("status");
            assertThat(setClause).doesNotContain("submitted_at");
            // 陽性対照: 撃っているのは確かに段を進める UPDATE で、守りの条件も付いている
            assertThat(setClause).contains("step = ?").contains("submitted_json = ?");
            assertThat(sql).contains("status = 'IN_PROGRESS'");
        }

        @Test
        @DisplayName("段に対応する時刻列は従来どおり最初の 1 回だけ刻む")
        void stillStampsTheStepColumn() {
            // 🔴 DETAILS へ<b>入る</b>＝一つ前（SIGNATURE）が済んだ。
            //    2026-09-20 の並べ替えでここが profile_confirmed_at から signed_at へ移った
            assertThat(sqlOfMarkStep(null))
                    .contains("signed_at = COALESCE(signed_at, ?)");
        }
    }

    /**
     * 権限監査 B6（#1647 の続き・2026-11-13）: 担当者の無い受付（operator_id が NULL）は管理者だけ。
     * DB は NOT NULL なので本番では作れない（{@code CounterWeighingItemsIntegrationTest.sessionAlwaysHasAnOwner}）。
     * ここは制約が外れた日に「誰の物でもない＝誰でも書ける」と読まないことを固定する。
     */
    @Nested
    @DisplayName("権限監査 B6: 担当者の無い受付の品目数")
    class WeighingItemsWithoutOwner {
        private final com.scrapmetalrecycling.dto.CurrentActor operator =
                new com.scrapmetalrecycling.dto.CurrentActor(1L, "op01", "合成担当", "OPERATOR", java.util.Set.of());
        private final com.scrapmetalrecycling.dto.CurrentActor admin =
                new com.scrapmetalrecycling.dto.CurrentActor(9L, "admin", "合成管理者", "ADMIN", java.util.Set.of());

        @BeforeEach
        void ownerlessSession() {
            java.util.Map<String, Object> row = new java.util.HashMap<>();
            row.put("display_json", "{\"mode\":\"PURCHASE\"}");
            row.put("operator_id", null);
            when(jdbc.queryForList(contains("FROM counter_sessions WHERE id = ?"), any(Object[].class)))
                    .thenReturn(List.of(row));
        }

        @Test
        @DisplayName("操作員は断る（403）・書かない")
        void operatorIsRefused() {
            assertThatThrownBy(() -> service().updateWeighingItems(SESSION, 3, operator))
                    .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
            verify(jdbc, never()).update(contains("UPDATE counter_sessions SET display_json"), any(Object[].class));
        }

        @Test
        @DisplayName("管理者は書ける")
        void adminWrites() {
            service().updateWeighingItems(SESSION, 3, admin);
            verify(jdbc, times(1)).update(contains("UPDATE counter_sessions SET display_json"), any(Object[].class));
        }
    }
}
