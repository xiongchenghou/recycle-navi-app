package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.OperatorDeletionAssessment;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.OperatorDeletionService;
import com.scrapmetalrecycling.service.OperatorProfileService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 操作員の物理削除エンドポイント。
 *
 * <p>守るもの: ①自分自身は消せない ②痕跡があれば 409 で止まり、<b>何も消えない</b>
 * ③消してよいときだけ付属データごと消える。</p>
 *
 * <p>「消せません」を返すときに<b>理由（件数つき）</b>を一緒に返すことも固定する。
 * 理由が無いと業主は無効化との使い分けが判断できず、結局 RDS を直接触ることになる。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("DELETE /operators/{id}: 物理削除の門")
class OperatorDeleteEndpointTest {

    @Mock private OperatorMapper operatorMapper;
    @Mock private AuthService authService;
    @Mock private OperatorDeletionService deletionService;
    @Mock private OperatorProfileService profileService;
    // V222〔仮番〕: 変更の記録・人ごとの世代・ログインの記録（裁定 305〔仮番〕）
    @Mock private com.scrapmetalrecycling.service.OperatorChangeEventService changeEvents;
    @Mock private com.scrapmetalrecycling.service.OperatorSessionService sessionService;
    @Mock private com.scrapmetalrecycling.service.OperatorLoginEventService loginEvents;
    @Mock private com.scrapmetalrecycling.service.OperatorRecordsQueryService records;
    @Mock private com.scrapmetalrecycling.service.OperatorAccountWriteService accountWrites;
    @Mock private com.scrapmetalrecycling.service.LoginLockService loginLockService;
    @Mock private com.scrapmetalrecycling.service.CurrentActorService currentActorService;
    @Mock private HttpServletRequest request;

    /** V219: 削除の前に「特別アカウントか」を引く（空＝普通の人） */
    @Mock private com.scrapmetalrecycling.mapper.OperatorCapabilityMapper capabilityMapper;
    @InjectMocks private OperatorController controller;

    private static final Long TARGET = 42L;
    private static final Long CALLER = 7L;

    private Operator target() {
        return Operator.builder()
                .id(TARGET).name("山田 太郎").loginCode("yamada")
                .role("OPERATOR").active(true).build();
    }

    private void callerIs(Long id) {
        when(request.getAttribute("operatorId")).thenReturn(id);
    }

    @Test
    @DisplayName("自分自身は物理削除できない — 最後の ADMIN を自分で消す事故を防ぐ")
    void cannotDeleteSelf() {
        Operator self = target();
        self.setId(CALLER);
        when(operatorMapper.selectById(CALLER)).thenReturn(self);
        callerIs(CALLER);

        ResponseEntity<?> res = controller.deleteOperator(CALLER, request);

        assertThat(res.getStatusCode().value()).isEqualTo(400);
        verify(deletionService, never()).deleteWithAttachments(any());
    }

    @Test
    @DisplayName("痕跡があれば 409 — 1 行も消さずに理由と件数を返す")
    void blockedDeletionReturns409WithReasons() {
        when(operatorMapper.selectById(TARGET)).thenReturn(target());
        callerIs(CALLER);
        when(deletionService.assess(any())).thenReturn(new OperatorDeletionAssessment(false,
                List.of(new OperatorDeletionAssessment.Blocker("SLIPS", "伝票", 1204L))));

        ResponseEntity<?> res = controller.deleteOperator(TARGET, request);

        assertThat(res.getStatusCode().value()).isEqualTo(409);
        assertThat(res.getBody().toString()).contains("1204");
        verify(deletionService, never()).deleteWithAttachments(any());
    }

    @Test
    @DisplayName("痕跡が無ければ削除し、付属データも一緒に消す")
    void cleanOperatorIsDeleted() {
        Operator op = target();
        when(operatorMapper.selectById(TARGET)).thenReturn(op);
        callerIs(CALLER);
        when(deletionService.assess(any())).thenReturn(new OperatorDeletionAssessment(true, List.of()));

        ResponseEntity<?> res = controller.deleteOperator(TARGET, request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        verify(deletionService).deleteWithAttachments(op);
    }

    @Test
    @DisplayName("居ない操作員の削除は 404 — 静かに 200 を返して「消えたつもり」にさせない")
    void missingOperatorIs404() {
        when(operatorMapper.selectById(TARGET)).thenReturn(null);
        callerIs(CALLER);

        assertThat(org.junit.jupiter.api.Assertions.assertThrows(
                com.scrapmetalrecycling.config.ResourceNotFoundException.class,
                () -> controller.deleteOperator(TARGET, request)))
                .hasMessageContaining("操作員");
    }
}
