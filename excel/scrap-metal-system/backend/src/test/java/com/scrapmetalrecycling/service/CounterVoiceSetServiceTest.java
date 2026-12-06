package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterVoiceSetRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("OCR の声の人: 既定 Bonnie／Poppy／Poppy・言葉の合わない声は選べない")
class CounterVoiceSetServiceTest {

    private final CounterVoiceSetRepository repo = mock(CounterVoiceSetRepository.class);
    private final CounterVoiceSetService service = new CounterVoiceSetService(repo);

    @Test
    @DisplayName("行が無ければ 案内＝Bonnie・スロット日英＝Poppy（大王 10-29）")
    void defaults() {
        when(repo.find()).thenReturn(Optional.empty());
        CounterVoiceSetService.AgentOut a = service.forAgent();
        assertThat(a.guideVoice()).isEqualTo("bp_bonnie");
        assertThat(a.slotVoice()).isEqualTo("bp_poppy");
        assertThat(a.slotVoiceEn()).isEqualTo("bp_poppy");
        // BytePlus だけなら待機画面の署名は出さない
        assertThat(a.credits()).isEmpty();
    }

    @Test
    @DisplayName("待機画面の署名: 選んだ声の VOICEVOX だけ・同じ人は 1 回・案内→スロットの順")
    void creditsForIdleScreen() {
        when(repo.find()).thenReturn(Optional.of(
                new CounterVoiceSetRepository.Row("vv_metan", "vv_sora", "en_dacey", null, null)));
        assertThat(service.forAgent().credits()).containsExactly("VOICEVOX:四国めたん", "VOICEVOX:九州そら");

        when(repo.find()).thenReturn(Optional.of(
                new CounterVoiceSetRepository.Row("vv_metan", "vv_metan", "bp_poppy", null, null)));
        assertThat(service.forAgent().credits()).containsExactly("VOICEVOX:四国めたん");

        when(repo.find()).thenReturn(Optional.of(
                new CounterVoiceSetRepository.Row("bp_bonnie", "vv_hau", "bp_poppy", null, null)));
        assertThat(service.forAgent().credits()).containsExactly("VOICEVOX:雨晴はう");
    }

    @Test
    @DisplayName("一覧: BytePlus の 3 人は ja と en の両方・VOICEVOX は ja だけ・英語ネイティブは en だけ・VOICEVOX だけ署名あり")
    void options() {
        List<CounterVoiceSetService.OptionOut> o = service.options();
        assertThat(o).filteredOn(x -> x.key().equals("bp_poppy")).extracting(CounterVoiceSetService.OptionOut::lang)
                .containsExactly("ja", "en");
        assertThat(o).filteredOn(x -> x.key().equals("vv_metan")).extracting(CounterVoiceSetService.OptionOut::lang)
                .containsExactly("ja");
        assertThat(o).filteredOn(x -> x.key().equals("en_dacey")).extracting(CounterVoiceSetService.OptionOut::lang)
                .containsExactly("en");
        assertThat(o).filteredOn(x -> x.engine().equals("VOICEVOX")).allMatch(x -> x.credit() != null && x.credit().startsWith("VOICEVOX:"));
        assertThat(o).filteredOn(x -> x.engine().equals("BYTEPLUS")).allMatch(x -> x.credit() == null);
        // 規約を人の目で確かめていない 2 人は出さない（大王 10-28）
        assertThat(o).extracting(CounterVoiceSetService.OptionOut::key).doesNotContain("vv_tsumugi", "vv_whitecul");
        assertThat(o.stream().filter(x -> x.lang().equals("ja")).count()).isEqualTo(9);
        assertThat(o.stream().filter(x -> x.lang().equals("en")).count()).isEqualTo(7);
    }

    @Test
    @DisplayName("送った欄だけ変わる・時刻と人を書く")
    void partialChange() {
        when(repo.find()).thenReturn(Optional.of(
                new CounterVoiceSetRepository.Row("bp_bonnie", "bp_poppy", "bp_poppy", null, null)));
        service.change(new CounterVoiceSetService.ChangeIn("vv_metan", null, "en_dacey"), "admin");
        verify(repo).upsert(eq("vv_metan"), eq("bp_poppy"), eq("en_dacey"), eq("admin"), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("英語を話さない声を英語へ・日本語を話さない声を日本語へ・知らない声は 400 で書かない")
    void rejectsWrongLanguage() {
        when(repo.find()).thenReturn(Optional.empty());
        for (CounterVoiceSetService.ChangeIn bad : List.of(
                new CounterVoiceSetService.ChangeIn(null, null, "vv_metan"),
                new CounterVoiceSetService.ChangeIn("en_dacey", null, null),
                new CounterVoiceSetService.ChangeIn(null, "vv_tsumugi", null),
                new CounterVoiceSetService.ChangeIn(null, "../etc", null))) {
            assertThatThrownBy(() -> service.change(bad, "admin")).isInstanceOf(ResponseStatusException.class)
                    .hasMessageContaining("400");
        }
        verify(repo, never()).upsert(anyString(), anyString(), anyString(), anyString(), any());
    }

    @Test
    @DisplayName("一覧から外した声が表に残っていたら既定を渡す（端末が無い録音を探さない）")
    void unknownStoredFallsBack() {
        when(repo.find()).thenReturn(Optional.of(
                new CounterVoiceSetRepository.Row("vv_gone", "vv_gone", "vv_metan", null, "admin")));
        CounterVoiceSetService.AgentOut a = service.forAgent();
        assertThat(a.guideVoice()).isEqualTo("bp_bonnie");
        assertThat(a.slotVoice()).isEqualTo("bp_poppy");
        assertThat(a.slotVoiceEn()).isEqualTo("bp_poppy");
    }
}
