package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.YardScaleRules;
import com.scrapmetalrecycling.util.YardScaleRules.AtState;
import com.scrapmetalrecycling.util.YardScaleRules.ScaleAt;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class YardScalePlateLookupTest {

    private static final LocalDateTime T = LocalDateTime.of(2026, 11, 24, 10, 15, 30);
    private static final LocalDateTime TRIP = LocalDateTime.of(2026, 11, 24, 10, 14, 50);

    private final YardArrivalService yard = mock(YardArrivalService.class);
    private final YardScalePlateLookup lookup = new YardScalePlateLookup(yard);

    @Test
    @DisplayName("scaleAt の答えを欄ごとに写す（時刻と上秤時刻はそのまま渡す・進場の id は yardEventId）")
    void copiesEveryField() {
        when(yard.scaleAt(T, TRIP)).thenReturn(new ScaleAt(AtState.SOLID, 77L, "1234", "大阪", "100", "あ",
                true, 78L, T.minusSeconds(5), 2, "truck"));

        ScalePlate p = lookup.at(T, TRIP);

        verify(yard).scaleAt(T, TRIP);
        assertThat(p).isEqualTo(new ScalePlate(ScalePlate.State.SOLID, "1234", "大阪", "100", "あ",
                true, 2, "truck", 77L));
    }

    @Test
    @DisplayName("板なし（叉車）も種類を残す・上秤時刻が無ければ null のまま渡す")
    void unplatedKeepsVehicleType() {
        when(yard.scaleAt(T, null)).thenReturn(new ScaleAt(AtState.UNPLATED, null, null, null, null, null,
                false, null, null, 0, "forklift"));

        ScalePlate p = lookup.at(T, null);

        assertThat(p.state()).isEqualTo(ScalePlate.State.UNPLATED);
        assertThat(p.vehicleType()).isEqualTo("forklift");
        assertThat(p.pending()).isFalse();
    }

    @Test
    @DisplayName("6 つの状態は 1 対 1 で写る（UNREAD だけが後でもう一度聞く）")
    void everyStateMapsOneToOne() {
        for (AtState s : AtState.values()) {
            ScalePlate.State mapped = YardScalePlateLookup.stateOf(s);
            assertThat(mapped.name()).isEqualTo(s.name());
            assertThat(new ScalePlate(mapped, null, null, null, null, false, 0, null, null).pending())
                    .isEqualTo(s == AtState.UNREAD);
        }
        assertThat(ScalePlate.State.values()).hasSameSizeAs(YardScaleRules.AtState.values());
    }

    @Test
    @DisplayName("答えが無い（null）なら待読にして、次の回にもう一度聞く")
    void nullAnswerIsUnread() {
        when(yard.scaleAt(T, TRIP)).thenReturn(null);
        assertThat(lookup.at(T, TRIP).pending()).isTrue();
    }

    @Test
    @DisplayName("容器に載る: ScalePlateLookup の実装は部品走査で拾われる 1 つだけ（@Component を外すとナンバーの記録が黙って 0 件になる・A #1856）")
    void scannedAsTheOnlyLookupBean() {
        var scanner = new org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider(false);
        var isLookup = new org.springframework.core.type.filter.AssignableTypeFilter(ScalePlateLookup.class);
        var isComponent = new org.springframework.core.type.filter.AnnotationTypeFilter(org.springframework.stereotype.Component.class);
        scanner.addIncludeFilter((r, f) -> isLookup.match(r, f) && isComponent.match(r, f));
        var found = scanner.findCandidateComponents("com.scrapmetalrecycling").stream()
                .map(org.springframework.beans.factory.config.BeanDefinition::getBeanClassName)
                .filter(n -> !n.contains("Test"))
                .toList();
        assertThat(found).containsExactly(YardScalePlateLookup.class.getName());
    }
}
