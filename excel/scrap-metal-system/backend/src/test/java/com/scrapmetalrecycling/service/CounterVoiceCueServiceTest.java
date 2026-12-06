package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterVoiceCueRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("OCR の音声案内の開関: 切った句だけ覚える・既定は全部オン")
class CounterVoiceCueServiceTest {

    private final CounterVoiceCueRepository repo = mock(CounterVoiceCueRepository.class);
    private final CounterVoiceCueService service = new CounterVoiceCueService(repo);

    @Test
    @DisplayName("行が無ければ何も切れていない（全部オン）")
    void emptyMeansAllOn() {
        when(repo.all()).thenReturn(List.of());
        CounterVoiceCueService.StateOut s = service.state();
        assertThat(s.disabled()).isEmpty();
        assertThat(s.updatedBy()).isNull();
    }

    @Test
    @DisplayName("オンへ戻した句は disabled に出ない・最後に変えた人を返す")
    void onlyDisabledListed() {
        LocalDateTime t1 = LocalDateTime.of(2026, 10, 19, 9, 0);
        LocalDateTime t2 = LocalDateTime.of(2026, 10, 19, 10, 0);
        when(repo.all()).thenReturn(List.of(
                new CounterVoiceCueRepository.Row("p04", false, t1, "admin1"),
                new CounterVoiceCueRepository.Row("p17_wait", true, t2, "admin2")));
        CounterVoiceCueService.StateOut s = service.state();
        assertThat(s.disabled()).containsExactly("p04");
        assertThat(s.updatedBy()).isEqualTo("admin2");
        assertThat(s.updatedAt()).isEqualTo(t2);
    }

    @Test
    @DisplayName("まとめて変える（グループ・すべて）と全部を同じ人・同じ時刻で書く")
    void batchChange() {
        when(repo.all()).thenReturn(List.of());
        Map<String, Boolean> in = new LinkedHashMap<>();
        in.put("s1", false);
        in.put("s2", false);
        service.change(new CounterVoiceCueService.ChangesIn(in), "admin");
        verify(repo).upsert(eq("s1"), eq(false), eq("admin"), any());
        verify(repo).upsert(eq("s2"), eq(false), eq("admin"), any());
    }

    @Test
    @DisplayName("句の名前が形に合わない・値が null・空の要求は 400 で 1 行も書かない")
    void rejectsBadInput() {
        Map<String, Boolean> bad = new HashMap<>();
        bad.put("p04; DROP", false);
        assertThatThrownBy(() -> service.change(new CounterVoiceCueService.ChangesIn(bad), "admin"))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
        Map<String, Boolean> nullValue = new HashMap<>();
        nullValue.put("p04", null);
        assertThatThrownBy(() -> service.change(new CounterVoiceCueService.ChangesIn(nullValue), "admin"))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.change(new CounterVoiceCueService.ChangesIn(Map.of()), "admin"))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> service.change(null, "admin")).isInstanceOf(ResponseStatusException.class);
        verify(repo, never()).upsert(anyString(), anyBoolean(), any(), any());
    }

    @Test
    @DisplayName("🔴 1 回に変えられるのは 100 句まで: 101 句は 400 で 1 行も書かない・100 句ちょうどは通る（#962 follow-up）")
    void rejectsTooManyChanges() {
        when(repo.all()).thenReturn(List.of());
        Map<String, Boolean> tooMany = new LinkedHashMap<>();
        for (int i = 0; i <= CounterVoiceCueService.MAX_CHANGES; i++) tooMany.put("c" + i, false);
        assertThat(tooMany).hasSize(101);
        assertThatThrownBy(() -> service.change(new CounterVoiceCueService.ChangesIn(tooMany), "admin"))
                .isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("400")
                .hasMessageContaining("多すぎます");
        verify(repo, never()).upsert(anyString(), anyBoolean(), any(), any());

        Map<String, Boolean> limit = new LinkedHashMap<>();
        for (int i = 0; i < CounterVoiceCueService.MAX_CHANGES; i++) limit.put("c" + i, false);
        service.change(new CounterVoiceCueService.ChangesIn(limit), "admin");
        verify(repo, times(100)).upsert(anyString(), eq(false), eq("admin"), any());
    }

    @Test
    @DisplayName("端末へは切った句の名前だけ")
    void agentGetsNamesOnly() {
        when(repo.disabledCues()).thenReturn(List.of("p04", "takeBack"));
        assertThat(service.forAgent().disabled()).containsExactly("p04", "takeBack");
    }
}
