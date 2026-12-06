package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.OperatorDeletionAssessment;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorProfile;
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

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.when;

/**
 * 詳細パネルの応答に秘密が混ざらないことを固定する。
 *
 * <p><b>なぜ要るのか</b>: {@code GET /operators/{id}/detail} は今は手書きの白名単で
 * 項目を積んでいるので安全だが、<b>「Operator をそのまま返すほうが短い」</b>という
 * 素直な整理でいつでも壊れる。実際この隣で {@code pinHash} が
 * 「Javadoc では約束しているのに注釈が無い」形で漏れていた（V49・PIN 関卡）。</p>
 *
 * <p>{@code OperatorPinSerializationTest} はエンティティ単体を見る。こちらは
 * <b>実際に外へ出る応答</b>を見る。検査はフィールド名ではなく<b>合言葉（哨兵値）</b>で行う。</p>
 *
 * <h2>この検査が実際に落ちる条件（変異で実測した）</h2>
 * <p><b>これは二枚目の壁であって、一枚目ではない。</b> 導入時に 2 通りの壊し方を注入して
 * 確かめた結果:</p>
 * <ul>
 *   <li>白名単をやめて {@code Operator} をそのまま載せる → <b>落ちない</b>
 *       （{@code @JsonIgnore} が止めるため）</li>
 *   <li>それに加えて {@code @JsonIgnore} も失われる → <b>落ちる</b>
 *       （哨兵値が応答 JSON に現れる）</li>
 * </ul>
 * <p>つまり守っているのは「注釈が外れた<b>うえで</b>白名単もやめた」という二重の失敗。
 * V49 の {@code pinHash} は実際に「Javadoc では約束しているのに注釈が無い」状態で入ってきた
 * ので、注釈だけに頼らない層をもう一枚置く価値がある。
 * <b>一枚目（{@code @JsonIgnore} そのもの）は {@code OperatorPinSerializationTest} が守る</b> —
 * どちらか一方だけでは足りないので、両方消さないこと。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("GET /operators/{id}/detail: 秘密を載せない")
class OperatorDetailSecretExposureTest {

    private static final ObjectMapper MAPPER = new ObjectMapper()
            .findAndRegisterModules();

    private static final String PIN_SENTINEL = "$2a$10$SENTINEL_PIN_DETAIL";
    private static final String PASSWORD_SENTINEL = "$2a$10$SENTINEL_PW_DETAIL";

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
    @Mock private com.scrapmetalrecycling.mapper.OperatorCapabilityMapper capabilityMapper;
    @Mock private com.scrapmetalrecycling.service.CurrentActorService currentActorService;
    @Mock private HttpServletRequest request;

    @InjectMocks private OperatorController controller;

    @Test
    @DisplayName("応答に pinHash / passwordHash の値が一切現れない")
    void detailNeverLeaksSecrets() throws Exception {
        Operator op = Operator.builder()
                .id(42L).name("山田 太郎").loginCode("yamada")
                .role("OPERATOR").active(true)
                .passwordHash(PASSWORD_SENTINEL)
                .pinHash(PIN_SENTINEL)
                .pinGraceHours(24)
                .build();
        when(operatorMapper.selectById(42L)).thenReturn(op);
        when(request.getAttribute("operatorId")).thenReturn(7L);
        when(deletionService.assess(any())).thenReturn(new OperatorDeletionAssessment(true, List.of()));
        when(profileService.getOrEmpty(anyLong()))
                .thenReturn(OperatorProfile.builder().operatorId(42L).build());
        when(profileService.workStats(any(), any())).thenReturn(Map.of("byType", List.of()));

        Object body = controller.getDetail(42L, request).getBody();
        String json = MAPPER.writeValueAsString(body);

        assertThat(json)
                .as("PIN のハッシュが詳細応答に漏れている")
                .doesNotContain(PIN_SENTINEL)
                .doesNotContain("pinHash")
                .doesNotContain("pin_hash");
        assertThat(json)
                .as("パスワードのハッシュが詳細応答に漏れている")
                .doesNotContain(PASSWORD_SENTINEL)
                .doesNotContain("passwordHash");
    }

    @Test
    @DisplayName("削除の応答にも秘密が混ざらない（名前だけ返す）")
    void deleteResponseNeverLeaksSecrets() throws Exception {
        Operator op = Operator.builder()
                .id(42L).name("山田 太郎").loginCode("yamada")
                .role("OPERATOR").active(true)
                .passwordHash(PASSWORD_SENTINEL)
                .pinHash(PIN_SENTINEL)
                .build();
        when(operatorMapper.selectById(42L)).thenReturn(op);
        when(request.getAttribute("operatorId")).thenReturn(7L);
        when(deletionService.assess(any())).thenReturn(new OperatorDeletionAssessment(true, List.of()));

        String json = MAPPER.writeValueAsString(controller.deleteOperator(42L, request).getBody());

        assertThat(json).doesNotContain(PIN_SENTINEL).doesNotContain(PASSWORD_SENTINEL);
    }
}
