package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 「預かった写しを、この取引のお客様へ渡す」1 ホップ（便6）。
 *
 * <h2>なぜ守りが要るか</h2>
 *
 * <p>預かりの表も {@code attach()} も V77 の時点で在った。足りなかったのは
 * <b>呼ぶ人</b>だけで、そのせいで客が読ませた証件は預かりに置き去りになっていた ——
 * 例外も出ず、テストも落ちず、<b>機能だけが一度も起きない</b>。
 * このリポジトリが何度も踏んでいる形なので、呼んでいることを機械で固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("証明書の引き渡し（便6）")
class CounterIdDocumentHandoverTest {

    @Mock private CounterSessionService sessions;
    @Mock private CustomerIdDocumentIntakeService intake;
    @Mock private CounterSignatureService signatures;
    @Mock private SlipLegalLedgerService legalLedger;
    @Mock private CounterDeviceService devices;
    @Mock private CounterCodeHasher hasher;
    @Mock private CurrentActorService actors;
    @Mock private com.scrapmetalrecycling.service.CounterIdAutoTranscribeService autoTranscribe;

    private static final UUID SESSION = UUID.fromString("11111111-2222-3333-4444-555555555555");

    private CounterController controller() {
        return new CounterController(sessions, null, null, intake, signatures, legalLedger, autoTranscribe, devices, hasher, actors);
    }

    @Test
    void unresolvedCorporateContactKeepsTheIntakeButNotTheWholeSlip() {
        handoverAvailable();
        when(sessions.resolveHandoverContact(SESSION, null)).thenThrow(new IllegalStateException("COUNTER_CONTACT_REQUIRED"));
        var response = controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));
        assertThat(response.getBody().attempted()).isTrue();
        assertThat(response.getBody().handedOver()).isFalse();
        verifyNoInteractions(intake);
        verify(signatures).attachToSlip(SESSION, 900L);
    }

    @Test
    void restoredCorporateContactIsPassedToTheIntake() {
        handoverAvailable();
        when(sessions.resolveHandoverContact(SESSION, null)).thenReturn(23L);
        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));
        verify(intake).attach(eq(7L), eq(23L), eq(41L), any(CurrentActor.class));
    }

    private void handoverAvailable() {
        when(sessions.resolveHandoverContact(eq(SESSION), any())).thenAnswer(invocation -> invocation.getArgument(1));
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.of(
                new CounterSessionService.IdDocumentHandover(7L, 41L, 3L, "架空 操作員")));
    }

    /**
     * 🔴 <b>台帳をもう一度書く 1 ホップ</b>（便6 段6）。
     *
     * <p>伝票の保存点でも台帳は書かれるが、その瞬間 {@code counter_sessions.slip_id} は
     * <b>まだ NULL</b>（前端は 保存 → {@code attach-slip} の順）。だから保存点から受付を引くと
     * 必ず空を引き、客が申告した職業・年齢と「確認の方法」が<b>例外も出さずに</b>
     * 永久に NULL のままになる。結び付いた直後のここで書き直して初めて値が載る。</p>
     */
    @Test
    @DisplayName("🔴 伝票を結び付けたら、台帳をこの受付の内容で書き直す（保存点では slip_id がまだ NULL）")
    void theLegalLedgerIsRewrittenAfterTheSlipIsLinked() {
        handoverAvailable();

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    /**
     * 🔴 <b>順序が意味を持つ</b>: 写しが顧客へ移って初めて
     * {@code customer_id_documents} が読めるようになり、書類種別・有効期限・年齢が台帳に載る。
     * 先に台帳を書くと 1 便ぶん古い内容が残る。
     */
    @Test
    @DisplayName("🔴 台帳の書き直しは、写しの引き渡しより後")
    void theLedgerIsRewrittenAfterTheHandover() {
        handoverAvailable();

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(intake, legalLedger);
        order.verify(intake).attach(anyLong(), any(), anyLong(), any());
        order.verify(legalLedger).upsertFor(anyLong(), any(), any());
    }

    @Test
    @DisplayName("🔴 写しを渡せたら、その写しで本人確認の自動認定を試す（大王 09-27 12:5x）—— 台帳の書き直しより前")
    void identityIsAutoConfirmedOnTheHandedOverCopyBeforeTheLedger() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any())).thenReturn(77L);

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(intake, autoTranscribe, legalLedger);
        // 🔴 渡す<b>前</b>に「証件を持っていたか」を控える（渡すと同じ面が置き換わる・大王 2026-09-29）
        order.verify(autoTranscribe).slipCustomerHadIdDocument(900L);
        order.verify(intake).attach(anyLong(), any(), anyLong(), any());
        order.verify(autoTranscribe).confirmIdentity(org.mockito.ArgumentMatchers.eq(SESSION),
                org.mockito.ArgumentMatchers.eq(900L), org.mockito.ArgumentMatchers.eq(77L), any());
        order.verify(legalLedger).upsertFor(anyLong(), any(), any());
    }

    @Test
    @DisplayName("🔴 個人の自動認定に当たらない便（法人の司機）は、その司機の写しの自動確認を試す —— 台帳の前（Q-20261009-05 G1）")
    void aDriverCopyIsConfirmedWhenThePersonalConfirmationDoesNotApply() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any())).thenReturn(77L);
        when(autoTranscribe.confirmIdentity(any(), anyLong(), anyLong(), any())).thenReturn(false);

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(autoTranscribe, legalLedger);
        order.verify(autoTranscribe).confirmIdentity(any(), anyLong(), anyLong(), any());
        order.verify(autoTranscribe).confirmDriverIdentity(org.mockito.ArgumentMatchers.eq(SESSION),
                org.mockito.ArgumentMatchers.eq(900L), org.mockito.ArgumentMatchers.eq(77L), any());
        order.verify(legalLedger).upsertFor(anyLong(), any(), any());

        // 個人の自動認定が済んだ便では、司機の確認は試さない（同じ写しに二重に押さない）
        org.mockito.Mockito.reset(autoTranscribe);
        when(autoTranscribe.confirmIdentity(any(), anyLong(), anyLong(), any())).thenReturn(true);
        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));
        verify(autoTranscribe, org.mockito.Mockito.never()).confirmDriverIdentity(any(), anyLong(), anyLong(), any());
    }

    @Test
    @DisplayName("写しを渡せなかった便・自動認定が落ちた便でも、伝票の紐付けと台帳は続ける")
    void noAutoConfirmWithoutAHandoverAndAFailureIsSwallowed() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any())).thenThrow(new IllegalStateException("別の客"));
        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));
        verify(autoTranscribe, org.mockito.Mockito.never()).confirmIdentity(any(), anyLong(), anyLong(), any());

        org.mockito.Mockito.reset(intake);
        when(intake.attach(anyLong(), any(), anyLong(), any())).thenReturn(77L);
        when(autoTranscribe.confirmIdentity(any(), anyLong(), anyLong(), any())).thenThrow(new IllegalStateException("x"));
        assertThatCode(() -> controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)))
                .doesNotThrowAnyException();
        verify(legalLedger, org.mockito.Mockito.times(2)).upsertFor(anyLong(), any(), any());
    }

    @Test
    @DisplayName("🔴 伝票を結び付けたら、申告の電話・職業を主档へ（写しの無い受付＝証明書なしの便でも）—— 台帳より前（Q-20260927-12）")
    void declaredContactIsFilledEvenWithoutAnIdCopyBeforeTheLedger() {
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.empty());

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(autoTranscribe, legalLedger);
        order.verify(autoTranscribe).fillDeclaredContact(org.mockito.ArgumentMatchers.eq(SESSION),
                org.mockito.ArgumentMatchers.eq(900L), any());
        order.verify(legalLedger).upsertFor(anyLong(), any(), any());
    }

    @Test
    @DisplayName("申告の書き戻しに失敗しても、伝票の紐付けと台帳は続ける")
    void aFailedDeclaredFillDoesNotBreakTheSlipLink() {
        handoverAvailable();
        when(autoTranscribe.fillDeclaredContact(any(), anyLong(), any())).thenThrow(new IllegalStateException("x"));

        assertThatCode(() -> controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)))
                .doesNotThrowAnyException();
        verify(legalLedger).upsertFor(anyLong(), any(), any());
    }

    @Test
    @DisplayName("台帳の書き直しに失敗しても、伝票と署名の紐付けは壊さない")
    void aFailedLedgerRewriteDoesNotBreakTheSlipLink() {
        handoverAvailable();
        org.mockito.Mockito.doThrow(new IllegalStateException("台帳が書けない"))
                .when(legalLedger).upsertFor(anyLong(), any(), any());

        assertThatCode(() -> controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)))
                .doesNotThrowAnyException();
        verify(signatures).attachToSlip(SESSION, 900L);
    }

    @Test
    @DisplayName("🔴 伝票が決まったら、預かった写しをそのお客様へ移す")
    void theIntakeIsHandedOverWhenTheSlipIsAttached() {
        handoverAvailable();

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        verify(intake).attach(eq(7L), any(), eq(41L), any(CurrentActor.class));
    }

    @Test
    @DisplayName("責任者はこの受付を送った操作員（iPad は誰でもない）")
    void theOperatorWhoSentTheSessionIsRecordedAsTheActor() {
        handoverAvailable();
        ArgumentCaptor<CurrentActor> actor = ArgumentCaptor.forClass(CurrentActor.class);

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        verify(intake).attach(anyLong(), any(), anyLong(), actor.capture());
        assertThat(actor.getValue().operatorId()).isEqualTo(3L);
        assertThat(actor.getValue().name()).isEqualTo("架空 操作員");
    }

    @Test
    @DisplayName("お客様か預かりが欠けている便では何もしない（存在しない行を触らない）")
    void nothingHappensWhenThereIsNoIntakeOrCustomer() {
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.empty());

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        verify(intake, never()).attach(anyLong(), any(), anyLong(), any());
    }

    /**
     * 🔴 <b>写しが移らなくても取引は成立している。</b>
     * ここで例外を通すと、署名と伝票の紐付けまで巻き戻り、
     * 三連票の「ごサイン」枠が空で刷られる —— 移せなかった写しは
     * 預かり一覧に残るので、人が後から紐付けられる。
     */
    @Test
    @DisplayName("🔴 引き渡しに失敗しても、伝票と署名の紐付けは壊さない")
    void aFailedHandoverDoesNotBreakTheSlipLink() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any()))
                .thenThrow(new IllegalStateException("別のお客様へ紐付いています"));

        assertThatCode(() -> controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)))
                .doesNotThrowAnyException();

        // 伝票と署名はちゃんと結ばれている
        verify(sessions).attachSlip(SESSION, 900L);
        verify(signatures).attachToSlip(SESSION, 900L);
    }

    /* ══════════════ 握った失敗を画面へ返す（2026-09-18） ══════════════
     *
     * 🔴 本番で 4 回の受付が 4 回とも失敗していたのに、画面は完全に正常に見えた。
     *    原因（目的地の CHECK に 'COUNTER' が無い）は V106 で直したが、
     *    <b>失敗が見えないこと自体が独立した欠陥</b>なので、こちらも塞ぐ。
     *    握るのは正しい判断・黙るのは嘘、という切り分け。
     */

    @Test
    @DisplayName("🔴 引き渡しに失敗したら、そう画面へ返す（黙って 204 を返さない）")
    void aFailedHandoverIsReportedToTheScreen() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any()))
                .thenThrow(new IllegalStateException("別のお客様へ紐付いています"));

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.attempted()).isTrue();
        assertThat(body.handedOver()).isFalse();
        assertThat(body.reason()).isEqualTo("IllegalStateException");
    }

    @Test
    @DisplayName("🔴 預かりは在るのに顧客が付いていない受付は、黙らずに理由を名乗る（2026-09-19 本番 27 件）")
    void anIntakeWithoutACustomerIsReportedInsteadOfBeingSilent() {
        /*
         * 以前は引き当ての WHERE に customer_id IS NOT NULL が混ざっていたので、この形は
         * 0 行＝「移す写しが無かった＝正常」と見分けが付かず、画面は何も言わなかった。
         * 本番では預かりが 27 件たまっていたのに誰も気付けなかった。
         */
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.of(
                new CounterSessionService.IdDocumentHandover(null, 41L, 3L, "架空 操作員")));

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.attempted()).isTrue();     // 「移す物が無かった」ではない
        assertThat(body.handedOver()).isFalse();
        assertThat(body.reason()).isEqualTo("NO_CUSTOMER");
        // 顧客が居ないので写しには触らない（別人へ付けない）
        verifyNoInteractions(intake);
    }

    @Test
    @DisplayName("理由は例外のクラス名まで（本文には顧客名・住所が混ざり得る）")
    void theReasonNeverCarriesTheExceptionMessage() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any()))
                .thenThrow(new IllegalStateException("高橋 太郎 さま（神奈川県…）は別のお客様へ紐付いています"));

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.reason()).doesNotContain("高橋").doesNotContain("神奈川");
    }

    @Test
    @DisplayName("移せたときは移せたと返す")
    void aSuccessfulHandoverIsReported() {
        handoverAvailable();

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.attempted()).isTrue();
        assertThat(body.handedOver()).isTrue();
        assertThat(body.reason()).isNull();
    }

    /**
     * ⚠️ 証件を読ませない普通の受付は<b>毎回ここを通る</b>。
     * {@code attempted=true} にすると、画面が毎回「移せませんでした」と警告し、
     * 本当に移せなかった日の警告がその中に埋もれる。
     */
    @Test
    @DisplayName("🔴 移す写しが無かった便は「失敗」ではない（毎回警告を出さない）")
    void nothingToHandOverIsNotAFailure() {
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.empty());

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.attempted()).isFalse();
        assertThat(body.handedOver()).isFalse();
    }

    /* ════════ 1.3 独審 HOLD（0feb・2026-09-25）: 証件で確かめた人と伝票の顧客が違うとき ════════ */

    /**
     * 🔴 <b>断られたら、後ろの 3 つは 1 つも走らせない。</b>この控制器は「写しの失敗で取引を止めない」ために
     * 例外を握る箇所が多い。受付の結び付けまで握ると、断ったはずの B の伝票へ署名が付き、
     * 写しが B へ渡る（B の本人の写しが A の写しで上書きされる）。
     */
    @Test
    @DisplayName("🔴 証明書の人と伝票の顧客が違って断られたら、署名・写し・台帳のどれにも触らない")
    void aRefusedLinkTouchesNothingElse() {
        handoverAvailable();
        doThrow(new CounterSessionService.CounterIdentityMismatchException(42L, 77L))
                .when(sessions).attachSlip(SESSION, 900L);

        assertThatThrownBy(() -> controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)))
                .isInstanceOf(CounterSessionService.CounterIdentityMismatchException.class);

        verify(signatures, never()).attachToSlip(any(), any());
        verify(intake, never()).attach(anyLong(), any(), anyLong(), any());
        verify(legalLedger, never()).upsertFor(anyLong(), any(), any());
    }

    /**
     * 前端 {@code isCounterIdentityMismatch}（utils/counterAttach.ts）が読む契約。
     * code が無い 409 は「受付の状態が変わりました」等と見分けが付かず、画面が
     * 「預かりから手で登録できます」を出してしまう。
     */
    @Test
    @DisplayName("🔴 断った理由は 409 + COUNTER_IDENTITY_MISMATCH で返す（前端が出口を選べるように）")
    void theRefusalCarriesItsOwnCode() {
        var response = new com.scrapmetalrecycling.config.GlobalExceptionHandler()
                .handleCounterIdentityMismatch(new CounterSessionService.CounterIdentityMismatchException(42L, 77L));

        assertThat(response.getStatusCode().value()).isEqualTo(409);
        assertThat(response.getBody()).containsEntry("code", "COUNTER_IDENTITY_MISMATCH")
                .containsEntry("verifiedCustomerId", 42L)
                .containsEntry("slipCustomerId", 77L);
        assertThat((String) response.getBody().get("message")).contains("42").contains("77");
    }

    /* ───────── 証件から自動転記（大王 2026-09-27・裁定表 #352） ───────── */

    @Test
    @DisplayName("🔴 写しが渡ったら自動転記を呼び、台帳の書き直しはその後（台帳は主档の住所も読む）")
    void autoTranscribeRunsAfterHandoverAndBeforeTheLedger() {
        handoverAvailable();
        when(autoTranscribe.transcribeWithGuard(eq(SESSION), eq(900L), any(), org.mockito.ArgumentMatchers.anyBoolean())).thenReturn(new com.scrapmetalrecycling.service.CounterIdAutoTranscribeService.Result(java.util.List.of(
                new com.scrapmetalrecycling.service.CounterIdAutoTranscribeService.Change("name", "架空 太朗", "架空 太郎")), null));

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(intake, autoTranscribe, legalLedger);
        order.verify(intake).attach(anyLong(), any(), anyLong(), any());
        order.verify(autoTranscribe).transcribeWithGuard(eq(SESSION), eq(900L), any(), org.mockito.ArgumentMatchers.anyBoolean());
        order.verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
        assertThat(body).isNotNull();
        assertThat(body.transcribed()).extracting("field").containsExactly("name");
    }

    @Test
    @DisplayName("写しが渡らなかった受付では自動転記を呼ばない（生年月日を読む写しが無い・別人の可能性）")
    void noAutoTranscribeWithoutHandover() {
        handoverAvailable();
        when(intake.attach(anyLong(), any(), anyLong(), any())).thenThrow(new IllegalStateException("x"));

        controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null));

        // 写しに依る 2 つ（自動転記・本人確認の自動認定）は呼ばない。申告の電話・職業は写しに依らないので別（Q-20260927-12）
        verify(autoTranscribe, org.mockito.Mockito.never()).transcribeWithGuard(any(), anyLong(), any(), org.mockito.ArgumentMatchers.anyBoolean());
        verify(autoTranscribe, org.mockito.Mockito.never()).confirmIdentity(any(), anyLong(), anyLong(), any());
    }

    @Test
    @DisplayName("自動転記が落ちても結び付けは壊さない（伝票・署名・写しは済んでいる）")
    void autoTranscribeFailureDoesNotBreakTheAttach() {
        handoverAvailable();
        when(autoTranscribe.transcribeWithGuard(any(), anyLong(), any(), org.mockito.ArgumentMatchers.anyBoolean())).thenThrow(new IllegalStateException("x"));

        CounterController.AttachSlipResult body =
                controller().attachSlip(null, SESSION, new CounterController.AttachSlipBody(900L, null)).getBody();

        assertThat(body).isNotNull();
        assertThat(body.handedOver()).isTrue();
        assertThat(body.transcribed()).isEmpty();
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }
}
