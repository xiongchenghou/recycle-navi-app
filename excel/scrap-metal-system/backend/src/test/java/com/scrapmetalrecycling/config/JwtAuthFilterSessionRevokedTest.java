package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.OperatorSessionService;
import com.scrapmetalrecycling.service.OperatorSessionService.SessionState;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("人ごとの世代の判定: 止めた人だけを理由つきで落とす（V222〔仮番〕・裁定 305〔仮番〕）")
class JwtAuthFilterSessionRevokedTest {

    @Test
    @DisplayName("世代が同じで在籍中なら通す")
    void sameEpochPasses() {
        assertThat(JwtAuthFilter.revokedReason(new SessionState(3, true, "ROLE_CHANGED", "A→B", null), 3)).isNull();
    }

    @Test
    @DisplayName("行が無い（消された）・停止中は世代に関係なく DEACTIVATED")
    void goneOrInactive() {
        assertThat(JwtAuthFilter.revokedReason(null, 1)).isEqualTo(OperatorSessionService.DEACTIVATED);
        assertThat(JwtAuthFilter.revokedReason(new SessionState(1, false, null, null, null), 1))
                .isEqualTo(OperatorSessionService.DEACTIVATED);
    }

    @Test
    @DisplayName("世代が違えば残っている理由・理由が無ければ管理者のログアウトと読む")
    void staleEpoch() {
        assertThat(JwtAuthFilter.revokedReason(new SessionState(2, true, "PASSWORD_RESET", null, null), 1))
                .isEqualTo("PASSWORD_RESET");
        assertThat(JwtAuthFilter.revokedReason(new SessionState(2, true, null, null, null), 1))
                .isEqualTo(OperatorSessionService.LOGGED_OUT_BY_ADMIN);
    }
}
