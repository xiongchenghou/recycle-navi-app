package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.HistoryPrintSignatureLinkService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 履歴の印刷前に署名を結ぶ口（大王 2026-11-10「A」・裁定 252〔仮番〕）。
 *
 * <p>結ぶ判断は {@link HistoryPrintSignatureLinkService} の側で固定してある。ここが守るのは
 * 「結べたら開単頁と同じ後始末（写し・台帳）を通す」「何が起きても印刷を止めない」の 2 つ。</p>
 */
@ExtendWith({MockitoExtension.class, OutputCaptureExtension.class})
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("履歴の印刷前に署名を結ぶ口")
class CounterHistoryPrintLinkEndpointTest {

    @Mock private CounterSessionService sessions;
    @Mock private CustomerIdDocumentIntakeService intake;
    @Mock private CounterSignatureService signatures;
    @Mock private SlipLegalLedgerService legalLedger;
    @Mock private CounterDeviceService devices;
    @Mock private CounterCodeHasher hasher;
    @Mock private CurrentActorService actors;
    @Mock private com.scrapmetalrecycling.service.CounterIdAutoTranscribeService autoTranscribe;
    @Mock private HistoryPrintSignatureLinkService links;

    private static final UUID SESSION = UUID.fromString("11111111-2222-3333-4444-555555555555");

    private CounterController controller() {
        CounterController c = new CounterController(sessions, null, null, intake, signatures, legalLedger,
                autoTranscribe, devices, hasher, actors);
        ReflectionTestUtils.setField(c, "historyPrintLinks", links);
        return c;
    }

    private void linked(Long... slipIds) {
        when(links.linkBeforePrint(900L)).thenReturn(new HistoryPrintSignatureLinkService.Result(
                true, HistoryPrintSignatureLinkService.LINKED, 1, SESSION, List.of(slipIds)));
        when(sessions.resolveHandoverContact(eq(SESSION), any())).thenAnswer(i -> i.getArgument(1));
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.of(
                new CounterSessionService.IdDocumentHandover(7L, 41L, 3L, "架空 操作員")));
    }

    @Test
    @DisplayName("結べたら、束の伝票ごとに写しを渡し台帳を書き直す（開単頁の attach-slip と同じ後始末）")
    void linkedSlipsGoThroughTheSamePostAttachSteps() {
        linked(900L, 901L);

        var body = controller().linkSignatureForPrint(null, 900L).getBody();

        assertThat(body.linked()).isTrue();
        assertThat(body.reason()).isEqualTo("LINKED");
        assertThat(body.slipIds()).containsExactly(900L, 901L);
        // 開単頁も束の伝票ごとに attach-slip を撃つ —— 同じ回数だけ通る
        verify(intake, times(2)).attach(eq(7L), eq(null), eq(41L), any(CurrentActor.class));
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
        verify(legalLedger).upsertFor(901L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    @Test
    @DisplayName("法人快速の受付は写しを渡さず、台帳だけ書き直す")
    void corporateQuickOnlyRefreshesTheLedger() {
        linked(900L);
        when(sessions.isCorporateQuick(SESSION)).thenReturn(true);

        controller().linkSignatureForPrint(null, 900L);

        verifyNoInteractions(intake);
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    @Test
    @DisplayName("結ばなかったら理由と件数だけ返し、後始末は一切動かない")
    void skippedLinkTouchesNothing() {
        when(links.linkBeforePrint(900L)).thenReturn(new HistoryPrintSignatureLinkService.Result(
                false, "AMBIGUOUS", 3, null, List.of()));

        var body = controller().linkSignatureForPrint(null, 900L).getBody();

        assertThat(body.linked()).isFalse();
        assertThat(body.reason()).isEqualTo("AMBIGUOUS");
        assertThat(body.count()).isEqualTo(3);
        verifyNoInteractions(intake, legalLedger, signatures);
    }

    @Test
    @DisplayName("🔴 後始末が落ちても印刷を止めない —— 結べた結果をそのまま返し、残りの伝票も続ける")
    void postAttachFailureDoesNotBlockPrinting() {
        linked(900L, 901L);
        when(sessions.isCorporateQuick(SESSION)).thenThrow(new IllegalStateException("x")).thenReturn(true);

        var response = controller().linkSignatureForPrint(null, 900L);

        assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(response.getBody().linked()).isTrue();
        verify(legalLedger, never()).upsertFor(eq(900L), any(), anyString());
        verify(legalLedger).upsertFor(eq(901L), any(), anyString());
        // 🔴 落ちた枚を画面へ返す（監査 08-swallow P1）—— 黙って「結べた」だけにしない
        assertThat(response.getBody().postAttachFailed()).containsExactly(900L);
    }

    @Test
    @DisplayName("🔴 台帳の書き直しが落ちた枚も返す（refreshLegalLedger が中で握っていても画面に届く）")
    void ledgerFailureIsReportedPerSlip() {
        linked(900L, 901L);
        doThrow(new IllegalStateException("x")).when(legalLedger)
                .upsertFor(eq(901L), any(), anyString());

        var body = controller().linkSignatureForPrint(null, 900L).getBody();

        assertThat(body.linked()).isTrue();
        assertThat(body.postAttachFailed()).containsExactly(901L);
    }

    @Test
    @DisplayName("法人快速の台帳が落ちても返す")
    void corporateQuickLedgerFailureIsReported() {
        linked(900L);
        when(sessions.isCorporateQuick(SESSION)).thenReturn(true);
        doThrow(new IllegalStateException("x")).when(legalLedger).upsertFor(eq(900L), any(), anyString());

        assertThat(controller().linkSignatureForPrint(null, 900L).getBody().postAttachFailed()).containsExactly(900L);
    }

    @Test
    @DisplayName("全部通れば失敗の一覧は空（null ではない）")
    void allGoodReportsNoFailures() {
        linked(900L, 901L);

        assertThat(controller().linkSignatureForPrint(null, 900L).getBody().postAttachFailed()).isEmpty();
    }

    @Test
    @DisplayName("🔴 ログには伝票の番号と「型@位置」の鎖を残し、例外の本文（客の資料が混ざり得る）は書かない")
    void logNamesTheSlipAndWhereButNotTheMessage(CapturedOutput out) {
        linked(900L);
        doThrow(new IllegalStateException("架空 住所 東京都架空区1-2-3",
                new IllegalArgumentException("Detail: Key (name)=(架空 太郎)")))
                .when(legalLedger).upsertFor(eq(900L), any(), anyString());

        controller().linkSignatureForPrint(null, 900L);

        assertThat(out.getAll()).contains("slip_id=900")
                .contains("IllegalStateException@").contains("<- IllegalArgumentException@")
                .doesNotContain("架空 住所").doesNotContain("架空 太郎");
    }

    @Test
    @DisplayName("🔴 後始末の外側で落ちた枚（受付の型を読む段など）も、ログは伝票の番号と「型@位置」だけ —— 本文は書かない")
    void outerPostAttachFailureLogsWhereButNotTheMessage(CapturedOutput out) {
        // 変異検証（2026-11-18）: postAttachOne の catch を本文入り（e.toString()）に戻しても、既存の試験は緑のままだった
        //   —— 本文を書かない守りは台帳の段（refreshLegalLedger）の catch にしか当たっていなかった
        linked(900L);
        when(sessions.isCorporateQuick(SESSION)).thenThrow(new IllegalStateException("架空 住所 東京都架空区9-9-9"));

        var body = controller().linkSignatureForPrint(null, 900L).getBody();

        assertThat(body.postAttachFailed()).containsExactly(900L);
        assertThat(out.getAll()).contains("history-print post-attach failed: slip_id=900")
                .contains("IllegalStateException@").doesNotContain("架空 住所");
    }

    @Test
    @DisplayName("🔴 「以前から証件を持っていたか」の確かめが落ちた枚も返す（握るのは正しいが、黙らない）")
    void idDocumentProbeFailureIsReportedPerSlip() {
        // 変異検証（2026-11-18）: hadIdDocumentBefore の catch から failures.mark() を外しても、既存の試験は緑のままだった
        linked(900L);
        when(autoTranscribe.slipCustomerHadIdDocument(900L)).thenThrow(new IllegalStateException("x"));

        assertThat(controller().linkSignatureForPrint(null, 900L).getBody().postAttachFailed()).containsExactly(900L);
        // 落ちても次の段（台帳）は通す —— 1 段の失敗で残りを止めない
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    @Test
    @DisplayName("再試行: 結ばれた受付を引き直して同じ後始末を通し、落ちなければ ok")
    void retryRunsThePostAttachStepsAgain() {
        linked(900L);
        when(sessions.sessionForSlip(900L)).thenReturn(Optional.of(SESSION));

        var body = controller().retryPostAttach(null, 900L).getBody();

        assertThat(body.ok()).isTrue();
        verify(intake).attach(eq(7L), eq(null), eq(41L), any(CurrentActor.class));
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    @Test
    @DisplayName("再試行: また落ちたら ok=false（投げずに返す）")
    void retryReportsAnotherFailure() {
        linked(900L);
        when(sessions.sessionForSlip(900L)).thenReturn(Optional.of(SESSION));
        doThrow(new IllegalStateException("x")).when(legalLedger).upsertFor(eq(900L), any(), anyString());

        var response = controller().retryPostAttach(null, 900L);

        assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(response.getBody().ok()).isFalse();
    }

    /** 再試行の前置き: 伝票 900 は受付に結ばれていて、写しは id 55 として渡る（本人確認まで通る） */
    private void retryable() {
        linked(900L);
        when(sessions.sessionForSlip(900L)).thenReturn(Optional.of(SESSION));
        when(intake.attach(anyLong(), any(), anyLong(), any(CurrentActor.class))).thenReturn(55L);
    }

    @Test
    @DisplayName("🔴 再試行: 台帳は書けても、主档の補い（証件で補う）が落ちたら ok=false（Codex #1654 P2）")
    void retryReportsTranscribeFailure() {
        retryable();
        when(autoTranscribe.transcribeWithGuard(eq(SESSION), eq(900L), any(), any(Boolean.class)))
                .thenThrow(new IllegalStateException("x"));

        assertThat(controller().retryPostAttach(null, 900L).getBody().ok()).isFalse();
        // 落ちた後も次の段（台帳）は通す —— 1 段の失敗で残りを止めない
        verify(legalLedger).upsertFor(900L, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
    }

    @Test
    @DisplayName("🔴 再試行: 本人確認の自動印が落ちたら ok=false")
    void retryReportsIdentityConfirmationFailure() {
        retryable();
        when(autoTranscribe.confirmIdentity(eq(SESSION), eq(900L), eq(55L), any()))
                .thenThrow(new IllegalStateException("x"));

        assertThat(controller().retryPostAttach(null, 900L).getBody().ok()).isFalse();
    }

    @Test
    @DisplayName("🔴 再試行: 申告の電話・職業の書き込みが落ちたら ok=false")
    void retryReportsDeclaredContactFailure() {
        retryable();
        doThrow(new IllegalStateException("x")).when(autoTranscribe).fillDeclaredContact(eq(SESSION), eq(900L), any());

        assertThat(controller().retryPostAttach(null, 900L).getBody().ok()).isFalse();
    }

    @Test
    @DisplayName("🔴 印刷前の結び付け: 写しの引き渡しが例外で落ちた枚も返す")
    void handoverExceptionIsReportedPerSlip() {
        linked(900L);
        when(intake.attach(anyLong(), any(), anyLong(), any(CurrentActor.class))).thenThrow(new IllegalStateException("x"));

        assertThat(controller().linkSignatureForPrint(null, 900L).getBody().postAttachFailed()).containsExactly(900L);
    }

    @Test
    @DisplayName("顧客の付いていない預かり（NO_CUSTOMER）は例外ではない —— 再試行で直らないので失敗の一覧に入れない")
    void noCustomerHandoverIsNotAPostAttachFailure() {
        when(links.linkBeforePrint(900L)).thenReturn(new HistoryPrintSignatureLinkService.Result(
                true, HistoryPrintSignatureLinkService.LINKED, 1, SESSION, List.of(900L)));
        when(sessions.idDocumentHandover(SESSION)).thenReturn(Optional.of(
                new CounterSessionService.IdDocumentHandover(null, 41L, 3L, "架空 操作員")));

        assertThat(controller().linkSignatureForPrint(null, 900L).getBody().postAttachFailed()).isEmpty();
    }

    @Test
    @DisplayName("再試行: 受付に結ばれていない伝票は何も動かさず NO_SESSION")
    void retryWithoutSessionTouchesNothing() {
        when(sessions.sessionForSlip(900L)).thenReturn(Optional.empty());

        var body = controller().retryPostAttach(null, 900L).getBody();

        assertThat(body.ok()).isFalse();
        assertThat(body.reason()).isEqualTo("NO_SESSION");
        verifyNoInteractions(intake, legalLedger);
    }

    @Test
    @DisplayName("再試行: 売りの受付は後始末が無いので ok（何も動かさない）")
    void retryOnSaleSessionDoesNothing() {
        when(sessions.sessionForSlip(900L)).thenReturn(Optional.of(SESSION));
        when(sessions.isSaleSession(SESSION)).thenReturn(true);

        assertThat(controller().retryPostAttach(null, 900L).getBody().ok()).isTrue();
        verifyNoInteractions(intake, legalLedger);
    }

    @Test
    @DisplayName("結ぶ側の部品が無い構成でも断らず、REFUSED を返す")
    void missingServiceAnswersRefused() {
        CounterController c = new CounterController(sessions, null, null, intake, signatures, legalLedger,
                autoTranscribe, devices, hasher, actors);

        var body = c.linkSignatureForPrint(null, 900L).getBody();

        assertThat(body.linked()).isFalse();
        assertThat(body.reason()).isEqualTo("REFUSED");
        assertThat(body.slipIds()).isEmpty();
    }
}
