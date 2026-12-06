package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import java.util.Set;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 伝票の mark-printed に乗せた「戻し中に強制印刷」の結果札（伝票の返事は何があっても変えない） */
class FieldSlipPrintMarkerTest {
    final FieldLaunchService launch = mock(FieldLaunchService.class);
    final CurrentActorService actors = mock(CurrentActorService.class);
    final HttpServletRequest request = mock(HttpServletRequest.class);
    final CurrentActor actor = new CurrentActor(7L, "synthetic", "synthetic", "OPERATOR", Set.of());
    final String work = UUID.randomUUID().toString();

    @SuppressWarnings("unchecked")
    static ObjectProvider<FieldLaunchService> providerOf(FieldLaunchService launch) {
        ObjectProvider<FieldLaunchService> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(launch);
        return provider;
    }

    FieldSlipPrintMarker marker(boolean enabled) {
        doReturn(actor).when(actors).requireActor(request);
        return new FieldSlipPrintMarker(providerOf(launch), actors, enabled);
    }

    @Test void noWorkIdMeansNoMark() {
        assertThat(marker(true).mark(null, 900, request)).isNull();
        assertThat(marker(true).mark(" ", 900, request)).isNull();
        verifyNoInteractions(launch);
    }

    @Test void markedWhenTheFieldWorkIsFinalized() {
        assertThat(marker(true).mark(work, 900, request)).isEqualTo("MARKED");
        verify(launch).markPrintedFromSlip(actor, UUID.fromString(work), 900L, null);   // 位置を送らない PC（旧版）は null
    }

    @Test void theSeenPositionIsPassedOnlyWhenBothPartsArrive() {
        assertThat(marker(true).mark(work, 900, 2L, 17L, request)).isEqualTo("MARKED");
        verify(launch).markPrintedFromSlip(actor, UUID.fromString(work), 900L, new FieldLaunchService.SeenCursor(2, 17));
        marker(true).mark(work, 901, 2L, null, request);
        verify(launch).markPrintedFromSlip(actor, UUID.fromString(work), 901L, null);
        marker(true).mark(work, 902, null, 17L, request);
        verify(launch).markPrintedFromSlip(actor, UUID.fromString(work), 902L, null);
    }

    @Test void alreadyFinalIsFinalSoThePcStopsRetrying() {
        when(launch.markPrintedFromSlip(any(), any(), anyLong(), any())).thenThrow(new FieldProtocolException(409, "ALREADY_FINAL"));
        assertThat(marker(true).mark(work, 900, request)).isEqualTo("FINAL");
    }

    @Test void slipNotFoundIsFinalSoThePcStopsRetrying() {
        when(launch.markPrintedFromSlip(any(), any(), anyLong(), any())).thenThrow(new FieldProtocolException(404, "SLIP_NOT_FOUND"));
        assertThat(marker(true).mark(work, 900, request)).isEqualTo("FINAL");
    }

    @Test void anyOtherProtocolErrorIsFailedSoThePcRetries() {
        when(launch.markPrintedFromSlip(any(), any(), anyLong(), any())).thenThrow(new FieldProtocolException(401, "NOT_AUTHORIZED"));
        assertThat(marker(true).mark(work, 900, request)).isEqualTo("FAILED");
    }

    @Test void anyRuntimeFailureIsReportedNotThrown() {
        when(launch.markPrintedFromSlip(any(), any(), anyLong(), any())).thenThrow(new IllegalStateException("db down"));
        assertThat(marker(true).mark(work, 900, request)).isEqualTo("FAILED");
        assertThat(marker(true).mark("not-a-uuid", 900, request)).isEqualTo("FAILED");
        doThrow(new IllegalStateException("no actor")).when(actors).requireActor(request);
        assertThat(new FieldSlipPrintMarker(providerOf(launch), actors, true).mark(work, 900, request)).isEqualTo("FAILED");
    }

    @Test void doesNothingWhenTheFieldFeatureIsOff() {
        assertThat(marker(false).mark(work, 900, request)).isEqualTo("FAILED");
        verifyNoInteractions(launch);
    }

    // ---- 作廃した伝票の来場を終わらせる（裁定 145〔仮番〕） ----
    @Test void endVoidedAsksForEachSlipAndCountsOnlyTheEndedOnes() {
        when(launch.endFromVoidedSlip(actor, 900L)).thenReturn(true);
        assertThat(marker(true).endVoided(java.util.Arrays.asList(900L, null, 901L), request)).isEqualTo(1);
        verify(launch).endFromVoidedSlip(actor, 900L);verify(launch).endFromVoidedSlip(actor, 901L);
    }

    @Test void endVoidedSwallowsFailuresOneByOneSoTheVoidReplyNeverChanges() {
        when(launch.endFromVoidedSlip(actor, 900L)).thenThrow(new FieldProtocolException(404, "NOT_AUTHORIZED"));
        when(launch.endFromVoidedSlip(actor, 901L)).thenReturn(true);
        assertThat(marker(true).endVoided(java.util.List.of(900L, 901L), request)).isEqualTo(1);   // 1 枚目が落ちても 2 枚目は終わらせる
    }

    @Test void endVoidedDoesNothingWhenTheFieldIsSwitchedOff() {
        assertThat(marker(false).endVoided(java.util.List.of(900L), request)).isZero();
        assertThat(marker(true).endVoided(java.util.List.of(), request)).isZero();
        verifyNoInteractions(launch);
    }

    // ---- fieldWorkId の無い普通の印刷・記入（裁定 116・2026-10-30） ----
    @Test void markLinkedClosesTheLinkedWorkWithTheOperatorsOwnActor() {
        when(launch.markPrintedFromLinkedSlip(actor, 900L)).thenReturn(true);
        assertThat(marker(true).markLinked(900L, request)).isTrue();
        verify(launch).markPrintedFromLinkedSlip(actor, 900L);
    }

    @Test void markLinkedSwallowsEveryFailureSoThePrintReplyNeverChanges() {
        when(launch.markPrintedFromLinkedSlip(actor, 900L)).thenThrow(new IllegalStateException("db"));
        assertThat(marker(true).markLinked(900L, request)).isFalse();
        // DB の例外（DataAccessException）も呑む —— catch を自前の例外へ狭めると、記入・印刷の返事が 500 に化ける
        when(launch.markPrintedFromLinkedSlip(actor, 901L)).thenThrow(new org.springframework.dao.DataAccessResourceFailureException("db down"));
        assertThat(marker(true).markLinked(901L, request)).isFalse();
        when(launch.markPrintedFromLinkedSlip(actor, 902L)).thenThrow(new FieldProtocolException(409, "ALREADY_FINAL"));
        assertThat(marker(true).markLinked(902L, request)).isFalse();
    }

    @Test void markLinkedDoesNothingWhenTheFieldIsSwitchedOff() {
        assertThat(marker(false).markLinked(900L, request)).isFalse();
        assertThat(marker(true).markLinked(null, request)).isFalse();
        verifyNoInteractions(launch);
    }
}
