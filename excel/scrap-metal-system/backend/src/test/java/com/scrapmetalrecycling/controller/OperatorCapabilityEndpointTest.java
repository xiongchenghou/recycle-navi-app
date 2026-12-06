package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.OperatorDeletionService;
import com.scrapmetalrecycling.service.OperatorProfileService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * capability の付与・撤回（CASH_FUND_MANAGE 授権通道）。
 *
 * <p>守るもの:</p>
 * <ul>
 *   <li>白名单（CASH_FUND_MANAGE のみ）— PRICE_PUBLISH / PIN_RESET はこの API から配れない</li>
 *   <li>付与は冪等 — 有効な行があれば二重に作らない
 *       （{@code uk_operator_capability} は全体 UNIQUE なので二重 INSERT は DB でも死ぬが、
 *       500 ではなく現状を返すのが仕事）</li>
 *   <li>再付与は INSERT ではなく revoked_at を消す UPDATE（同じ UNIQUE の帰結）</li>
 *   <li>撤回は行を消さない — revoked_at を書くだけ
 *       （{@code countCapabilityRecords} が撤回済みも数える前提を崩さない）</li>
 *   <li>時刻はアプリ側で入れる（DB の now() は UTC で 9 時間ずれる）</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("POST/DELETE /operators/{id}/capabilities: CASH_FUND_MANAGE 授権通道")
class OperatorCapabilityEndpointTest {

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
    @Mock private OperatorCapabilityMapper capabilityMapper;
    @Mock private CurrentActorService currentActorService;
    @Mock private HttpServletRequest request;

    @InjectMocks private OperatorController controller;

    private static final Long TARGET = 42L;

    private Operator target() {
        return Operator.builder()
                .id(TARGET).name("山田 太郎").loginCode("yamada")
                .role("OPERATOR").active(true).build();
    }

    private void targetExists() {
        when(operatorMapper.selectById(TARGET)).thenReturn(target());
    }

    private void callerIs(Long id, String loginCode) {
        when(currentActorService.resolve(request)).thenReturn(Optional.of(
                new CurrentActor(id, loginCode, "呼び出し者", "ADMIN", Set.of())));
    }

    private Map<String, String> body(String capability) {
        return capability == null ? Map.of() : Map.of("capability", capability);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> bodyOf(ResponseEntity<?> res) {
        return (Map<String, Object>) res.getBody();
    }

    // ====================================================================
    // 白名单
    // ====================================================================

    @Test
    @DisplayName("白名单外（PRICE_PUBLISH / PIN_RESET / 未知値 / 未指定）は 400 — 1 行も書かない")
    void nonWhitelistedCapabilityRejected() {
        for (String cap : new String[]{
                OperatorCapability.PRICE_PUBLISH, OperatorCapability.PIN_RESET,
                "SUDO", null}) {
            ResponseEntity<?> res = controller.grantCapability(TARGET, body(cap), request);
            assertThat(res.getStatusCode().value())
                    .as("capability=%s が白名单を素通りした", cap)
                    .isEqualTo(400);
        }
        verify(capabilityMapper, never()).insert(any(OperatorCapability.class));
        verify(capabilityMapper, never()).reactivate(anyLong(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("撤回側も同じ白名单 — PIN_RESET をこの API から剥がせない")
    void revokeAlsoWhitelisted() {
        ResponseEntity<?> res = controller.revokeCapability(TARGET, OperatorCapability.PIN_RESET, request);
        assertThat(res.getStatusCode().value()).isEqualTo(400);
        verify(capabilityMapper, never()).revokeActive(anyString(), anyString(), any());
    }

    // ====================================================================
    // 付与
    // ====================================================================

    @Test
    @DisplayName("初回付与は INSERT — 鍵は login_code・granted_at はアプリ側の時刻・付与者は JWT から引き直す")
    void firstGrantInserts() {
        targetExists();
        callerIs(7L, "makoto");
        when(capabilityMapper.findByLoginCodeAndCapability("yamada",
                OperatorCapability.CASH_FUND_MANAGE)).thenReturn(null);

        ResponseEntity<?> res = controller.grantCapability(TARGET,
                body(OperatorCapability.CASH_FUND_MANAGE), request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(bodyOf(res)).containsEntry("granted", true);

        ArgumentCaptor<OperatorCapability> captor = ArgumentCaptor.forClass(OperatorCapability.class);
        verify(capabilityMapper).insert(captor.capture());
        OperatorCapability row = captor.getValue();
        assertThat(row.getLoginCode()).isEqualTo("yamada");
        assertThat(row.getCapability()).isEqualTo(OperatorCapability.CASH_FUND_MANAGE);
        assertThat(row.getGrantedAt()).as("時刻は DB の DEFAULT ではなくアプリ側で入れる").isNotNull();
        assertThat(row.getGrantedByOperatorId()).isEqualTo(7L);
        assertThat(row.getGrantedByLoginCode()).isEqualTo("makoto");
        assertThat(row.getGrantedOperatorIdSnapshot()).isEqualTo(TARGET);
        assertThat(row.getRevokedAt()).isNull();
    }

    @Test
    @DisplayName("既に有効なら何もしない（冪等）— granted:false で現状を返す")
    void grantIsIdempotentWhenActive() {
        targetExists();
        callerIs(7L, "makoto");
        when(capabilityMapper.findByLoginCodeAndCapability("yamada",
                OperatorCapability.CASH_FUND_MANAGE)).thenReturn(
                OperatorCapability.builder().id(9L).loginCode("yamada")
                        .capability(OperatorCapability.CASH_FUND_MANAGE)
                        .revokedAt(null).build());

        ResponseEntity<?> res = controller.grantCapability(TARGET,
                body(OperatorCapability.CASH_FUND_MANAGE), request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(bodyOf(res))
                .containsEntry("granted", false)
                .containsEntry("alreadyActive", true);
        verify(capabilityMapper, never()).insert(any(OperatorCapability.class));
        verify(capabilityMapper, never()).reactivate(anyLong(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("撤回済み行がある再付与は INSERT ではなく reactivate — UNIQUE(login_code, capability) に当たるから")
    void regrantReactivatesRevokedRow() {
        targetExists();
        callerIs(7L, "makoto");
        when(capabilityMapper.findByLoginCodeAndCapability("yamada",
                OperatorCapability.CASH_FUND_MANAGE)).thenReturn(
                OperatorCapability.builder().id(9L).loginCode("yamada")
                        .capability(OperatorCapability.CASH_FUND_MANAGE)
                        .revokedAt(OffsetDateTime.now().minusDays(3)).build());

        ResponseEntity<?> res = controller.grantCapability(TARGET,
                body(OperatorCapability.CASH_FUND_MANAGE), request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(bodyOf(res)).containsEntry("granted", true);
        verify(capabilityMapper).reactivate(eq(9L), any(OffsetDateTime.class),
                eq(7L), eq("makoto"), eq(TARGET));
        verify(capabilityMapper, never()).insert(any(OperatorCapability.class));
    }

    @Test
    @DisplayName("存在しない操作員への付与は 404")
    void grantToMissingOperatorIs404() {
        when(operatorMapper.selectById(TARGET)).thenReturn(null);

        assertThatThrownBy(() -> controller.grantCapability(TARGET,
                body(OperatorCapability.CASH_FUND_MANAGE), request))
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        verify(capabilityMapper, never()).insert(any(OperatorCapability.class));
    }

    // ====================================================================
    // 撤回
    // ====================================================================

    @Test
    @DisplayName("撤回は revoked_at を書くだけ — 行は消さない（deleteById を呼ばない）")
    void revokeWritesRevokedAtWithoutDeleting() {
        targetExists();
        when(capabilityMapper.revokeActive(eq("yamada"),
                eq(OperatorCapability.CASH_FUND_MANAGE), any(OffsetDateTime.class)))
                .thenReturn(1);

        ResponseEntity<?> res = controller.revokeCapability(TARGET,
                OperatorCapability.CASH_FUND_MANAGE, request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(bodyOf(res)).containsEntry("revoked", true);
        verify(capabilityMapper).revokeActive(eq("yamada"),
                eq(OperatorCapability.CASH_FUND_MANAGE), any(OffsetDateTime.class));
        verify(capabilityMapper, never()).deleteById(anyLong());
        verify(capabilityMapper, never()).delete(any());
    }

    @Test
    @DisplayName("有効な行が無ければ冪等 200 — revoked:false で「もともと無い」と言う")
    void revokeIsIdempotentWhenNothingActive() {
        targetExists();
        when(capabilityMapper.revokeActive(anyString(), anyString(), any(OffsetDateTime.class)))
                .thenReturn(0);

        ResponseEntity<?> res = controller.revokeCapability(TARGET,
                OperatorCapability.CASH_FUND_MANAGE, request);

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(bodyOf(res)).containsEntry("revoked", false);
    }

    // ====================================================================
    // 詳細パネル
    // ====================================================================

    @Test
    @DisplayName("GET /operators/{id}/detail に有効な capability 一覧が載る（鍵は login_code）")
    void detailIncludesActiveCapabilities() {
        targetExists();
        when(request.getAttribute("operatorId")).thenReturn(7L);
        when(deletionService.assess(any())).thenReturn(
                new com.scrapmetalrecycling.dto.OperatorDeletionAssessment(true, List.of()));
        when(profileService.getOrEmpty(anyLong())).thenReturn(
                com.scrapmetalrecycling.entity.OperatorProfile.builder().operatorId(TARGET).build());
        when(profileService.workStats(any(), any())).thenReturn(Map.of());
        when(capabilityMapper.findActiveCapabilities("yamada"))
                .thenReturn(List.of(OperatorCapability.CASH_FUND_MANAGE));

        Map<String, Object> bodyMap = bodyOf(controller.getDetail(TARGET, request));

        assertThat(bodyMap).containsEntry("capabilities",
                List.of(OperatorCapability.CASH_FUND_MANAGE));
    }

    // ====================================================================
    // 権限（F6PermissionBoundaryTest の全走査でも守られるが、名指しでも固定する）
    // ====================================================================

    @Test
    @DisplayName("付与・撤回とも ADMIN 限定（@RequireRole）")
    void bothEndpointsRequireAdmin() throws NoSuchMethodException {
        RequireRole grant = OperatorController.class
                .getDeclaredMethod("grantCapability", Long.class, Map.class, HttpServletRequest.class)
                .getAnnotation(RequireRole.class);
        RequireRole revoke = OperatorController.class
                .getDeclaredMethod("revokeCapability", Long.class, String.class, HttpServletRequest.class)
                .getAnnotation(RequireRole.class);
        assertThat(grant).isNotNull();
        assertThat(grant.value()).containsExactly("ADMIN");
        assertThat(revoke).isNotNull();
        assertThat(revoke.value()).containsExactly("ADMIN");
    }
}
