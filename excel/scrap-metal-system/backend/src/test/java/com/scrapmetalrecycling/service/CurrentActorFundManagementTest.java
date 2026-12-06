package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

@DisplayName("現金資金管理 capability")
class CurrentActorFundManagementTest {

    private final CurrentActorService actors = new CurrentActorService(
            mock(OperatorMapper.class), mock(OperatorCapabilityMapper.class));

    @Test
    @DisplayName("ADMIN role だけでは資金管理を許可しない")
    void adminWithoutExplicitCapabilityIsDenied() {
        CurrentActor admin = new CurrentActor(1L, "admin", "管理者", "ADMIN", Set.of());

        assertThatThrownBy(() -> actors.requireFundManager(admin))
                .isInstanceOf(ForbiddenOperationException.class);
    }

    @Test
    @DisplayName("非 ADMIN でも明示 capability を持つ現役 operator は資金管理できる")
    void nonAdminWithExplicitCapabilityIsAllowed() {
        CurrentActor operator = new CurrentActor(2L, "cash", "資金担当", "OPERATOR",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));

        assertThat(actors.requireFundManager(operator)).isSameAs(operator);
    }
}
