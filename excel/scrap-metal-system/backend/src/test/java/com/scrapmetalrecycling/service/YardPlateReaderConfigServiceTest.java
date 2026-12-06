package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigDTO;
import com.scrapmetalrecycling.dto.YardPlateReaderConfigUpdateRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("看车牌のモデル設定表（V234）")
class YardPlateReaderConfigServiceTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private AnthropicYardPlateReader anthropic;

    private static final CurrentActor MAKOTO = new CurrentActor(1L, "makoto", "真", "ADMIN", Set.of());
    private static final String HAIKU = "claude-haiku-5-5";
    private static final String SONNET = "claude-sonnet-5-5";

    private YardPlateReaderConfigService service(String defaultModel) {
        return new YardPlateReaderConfigService(jdbc, defaultModel, anthropic);
    }

    private void rowIs(String model) {
        when(jdbc.queryForList(contains("SELECT model FROM yard_plate_reader_config"), eq(String.class)))
                .thenReturn(java.util.Collections.singletonList(model));
        when(jdbc.query(contains("FROM yard_plate_reader_config"), any(RowMapper.class)))
                .thenReturn(List.of(new YardPlateReaderConfigDTO(model, model == null ? HAIKU : model,
                        YardPlateReaderConfigService.CHOICES, true, null, null)));
    }

    @Test
    @DisplayName("選べるのは Haiku と Sonnet だけ（Vision は追いつくまで入れない）")
    void choicesAreHaikuAndSonnet() {
        assertThat(YardPlateReaderConfigService.CHOICES).containsExactly(HAIKU, SONNET);
    }

    @Test
    @DisplayName("画面で選んだモデルを毎回読んで返す")
    void effectiveModelReadsTheRow() {
        rowIs(SONNET);
        assertThat(service(HAIKU).effectiveModel()).isEqualTo(SONNET);
        rowIs(HAIKU);
        assertThat(service(SONNET).effectiveModel()).isEqualTo(HAIKU);
    }

    @Test
    @DisplayName("未選択・行なし・知らない名前・読めない ⇒ 設定ファイルの既定（読み取りを止めない）")
    void effectiveModelFallsBackToTheDefault() {
        rowIs(null);
        assertThat(service(SONNET).effectiveModel()).isEqualTo(SONNET);

        when(jdbc.queryForList(contains("SELECT model FROM yard_plate_reader_config"), eq(String.class)))
                .thenReturn(List.of());
        assertThat(service(SONNET).effectiveModel()).isEqualTo(SONNET);

        when(jdbc.queryForList(contains("SELECT model FROM yard_plate_reader_config"), eq(String.class)))
                .thenReturn(List.of("claude-opus-5-5"));
        assertThat(service(HAIKU).effectiveModel()).isEqualTo(HAIKU);

        when(jdbc.queryForList(contains("SELECT model FROM yard_plate_reader_config"), eq(String.class)))
                .thenThrow(new RuntimeException("db down"));
        assertThat(service(HAIKU).effectiveModel()).isEqualTo(HAIKU);
    }

    @Test
    @DisplayName("save はモデル・JST 時刻・login_code を書き、同じ値なら空振りさせる")
    void saveWritesModelTimeAndActor() {
        rowIs(SONNET);

        service(HAIKU).save(new YardPlateReaderConfigUpdateRequest(" " + SONNET + " "), MAKOTO);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(sql.getValue()).contains("UPDATE yard_plate_reader_config")
                .contains("model IS DISTINCT FROM ?");
        List<Object> v = args.getAllValues();
        assertThat(v.get(0)).isEqualTo(SONNET);
        assertThat((LocalDateTime) v.get(1))
                .isCloseTo(LocalDateTime.now(YardPlateReaderConfigService.JST),
                        org.assertj.core.api.Assertions.within(1, ChronoUnit.MINUTES));
        assertThat(v.get(2)).isEqualTo("makoto");
        assertThat(v.get(3)).isEqualTo(SONNET);
    }

    @Test
    @DisplayName("選べない名前・空・操作員不明は 400（打ち間違いで全便失敗させない）")
    void saveRejectsUnknownModelAndMissingActor() {
        rowIs(HAIKU);
        assertThatThrownBy(() -> service(HAIKU).save(new YardPlateReaderConfigUpdateRequest("google"), MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service(HAIKU).save(new YardPlateReaderConfigUpdateRequest(null), MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service(HAIKU).save(null, MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service(HAIKU).save(new YardPlateReaderConfigUpdateRequest(SONNET),
                new CurrentActor(1L, " ", "x", "ADMIN", Set.of())))
                .isInstanceOf(IllegalArgumentException.class);
        verify(jdbc, never()).update(anyString(), any(), any(), any(), any());
    }
}
