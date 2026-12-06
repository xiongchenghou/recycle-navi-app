package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderDTO;
import com.scrapmetalrecycling.dto.IdDocumentOcrProviderUpdateRequest;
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
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("読み取りエンジンの設定表（V92）")
class IdDocumentOcrProviderServiceTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private AnthropicIdDocumentOcrClient anthropic;
    @Mock private GoogleVisionIdDocumentOcrClient google;

    private static final CurrentActor MAKOTO = new CurrentActor(1L, "makoto", "真", "ADMIN", Set.of());

    private IdDocumentOcrProviderService service() {
        return new IdDocumentOcrProviderService(jdbc, anthropic, google);
    }

    private void rowIs(String provider) {
        when(jdbc.queryForList(contains("SELECT provider FROM id_document_ocr_provider"), eq(String.class)))
                .thenReturn(List.of(provider));
        when(jdbc.query(contains("FROM id_document_ocr_provider"), any(RowMapper.class)))
                .thenReturn(List.of(new IdDocumentOcrProviderDTO(provider, null, null, true, false,
                        null, AnthropicIdDocumentOcrClient.KNOWN_MODELS)));
    }

    @Test
    @DisplayName("current() は表の値をそのまま返す")
    void currentReadsTheRow() {
        rowIs("google");
        assertThat(service().current()).isEqualTo("google");
    }

    @Test
    @DisplayName("行が無い／読めないときは既定 anthropic へ倒す（設定の欠落で読み取りを止めない）")
    void currentFallsBackWhenRowMissing() {
        when(jdbc.queryForList(contains("SELECT provider FROM id_document_ocr_provider"), eq(String.class)))
                .thenReturn(List.of());
        assertThat(service().current()).isEqualTo("anthropic");

        when(jdbc.queryForList(contains("SELECT provider FROM id_document_ocr_provider"), eq(String.class)))
                .thenThrow(new RuntimeException("db down"));
        assertThat(service().current()).isEqualTo("anthropic");
    }

    @Test
    @DisplayName("save は provider・JST 時刻・login_code を 1 文で書き、同じ値なら空振りさせる")
    void saveWritesProviderTimeAndActor() {
        rowIs("google");

        service().save(new IdDocumentOcrProviderUpdateRequest(" Google "), MAKOTO);

        /* V107 でモデルの 3 つ（touchModel / model / WHERE 側の写し）が加わり、
           引数は 4 → 8 になった。位置で読んでいるので並びごと書き直す。 */
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("UPDATE id_document_ocr_provider"),
                args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(0)).isEqualTo("google");          // 小文字へ正規化
        assertThat(args.getAllValues().get(1))
                .as("model を言っていないので触らない")
                .isEqualTo(false);
        assertThat(args.getAllValues().get(3)).isInstanceOf(LocalDateTime.class);
        assertThat(args.getAllValues().get(4)).isEqualTo("makoto");
        assertThat(args.getAllValues().get(5)).isEqualTo("google");          // WHERE provider <> ?
    }

    @Test
    @DisplayName("知らないエンジン名は拒む（表の CHECK と同じ集合）")
    void saveRejectsUnknown() {
        assertThatThrownBy(() -> service().save(new IdDocumentOcrProviderUpdateRequest("azure"), MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service().save(new IdDocumentOcrProviderUpdateRequest(""), MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service().save(null, MAKOTO))
                .isInstanceOf(IllegalArgumentException.class);
        verify(jdbc, never()).update(any(String.class), any(), any(), any(), any());
    }

    @Test
    @DisplayName("誰が切り替えたか分からない保存は拒む（updated_by は必ず対で入る）")
    void saveRejectsAnonymous() {
        assertThatThrownBy(() -> service().save(new IdDocumentOcrProviderUpdateRequest("google"), null))
                .isInstanceOf(IllegalArgumentException.class);
        verify(jdbc, never()).update(any(String.class), any(), any(), any(), any());
    }

    @Test
    @DisplayName("get は鍵の有無を両エンジンに聞いて載せる（鍵そのものは載せない）")
    void getCarriesConfiguredFlags() {
        when(anthropic.isConfigured()).thenReturn(true);
        when(google.isConfigured()).thenReturn(false);
        when(jdbc.query(contains("FROM id_document_ocr_provider"), any(RowMapper.class)))
                .thenAnswer(inv -> {
                    RowMapper<IdDocumentOcrProviderDTO> mapper = inv.getArgument(1);
                    java.sql.ResultSet rs = org.mockito.Mockito.mock(java.sql.ResultSet.class);
                    when(rs.getString("provider")).thenReturn("anthropic");
                    when(rs.getObject("updated_at", LocalDateTime.class)).thenReturn(null);
                    when(rs.getString("updated_by")).thenReturn(null);
                    return List.of(mapper.mapRow(rs, 0));
                });

        IdDocumentOcrProviderDTO dto = service().get();

        assertThat(dto.provider()).isEqualTo("anthropic");
        assertThat(dto.anthropicConfigured()).isTrue();
        assertThat(dto.googleConfigured()).isFalse();
        assertThat(dto.updatedAt()).isNull();
        assertThat(dto.updatedBy()).isNull();
    }

    /* ══════════ モデルの選択（V107・大王裁定 2026-09-18「柔軟に」） ══════════ */

    private void modelRowIs(String model) {
        when(jdbc.queryForList(contains("SELECT model FROM id_document_ocr_provider"), eq(String.class)))
                .thenReturn(model == null ? java.util.Collections.singletonList(null) : List.of(model));
    }

    @Test
    @DisplayName("currentModel() は表の値をそのまま返す")
    void currentModelReadsTheRow() {
        modelRowIs("claude-sonnet-5");
        assertThat(service().currentModel()).isEqualTo("claude-sonnet-5");
    }

    @Test
    @DisplayName("未選択（NULL）は null —— 呼び出し側が設定ファイルの既定を使う")
    void currentModelIsNullWhenUnset() {
        modelRowIs(null);
        assertThat(service().currentModel()).isNull();
    }

    @Test
    @DisplayName("空白だけの値も未選択として扱う（空文字と NULL を混ぜない）")
    void blankModelIsTreatedAsUnset() {
        modelRowIs("   ");
        assertThat(service().currentModel()).isNull();
    }

    @Test
    @DisplayName("読めなくても例外を投げない（設定の欠落で読み取りごと止めない）")
    void currentModelSurvivesAFailingQuery() {
        when(jdbc.queryForList(contains("SELECT model FROM id_document_ocr_provider"), eq(String.class)))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("down"));
        assertThat(service().currentModel()).isNull();
    }

    @Test
    @DisplayName("🔴 知らないモデル名は弾く —— 打ち間違いが入ると全便 FAILED になり、画面には「読めない身分証」としか出ない")
    void unknownModelIsRejected() {
        rowIs("anthropic");
        assertThatThrownBy(() -> service().save(
                new IdDocumentOcrProviderUpdateRequest("anthropic", "claude-opus-4"), MAKOTO))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("claude-opus-4");
    }

    @Test
    @DisplayName("陽性対照: 一覧に在るモデルは通る")
    void knownModelIsAccepted() {
        rowIs("anthropic");
        assertThatCode(() -> service().save(
                new IdDocumentOcrProviderUpdateRequest("anthropic", "claude-haiku-4-5-20251001"), MAKOTO))
                .doesNotThrowAnyException();
    }

    @Test
    @DisplayName("model を言わない便はモデルを触らない（エンジンだけ変えたいとき黙って戻さない）")
    void omittingTheModelLeavesItAlone() {
        rowIs("google");
        service().save(new IdDocumentOcrProviderUpdateRequest("anthropic"), MAKOTO);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("UPDATE id_document_ocr_provider"), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(1)).as("touchModel は false").isEqualTo(false);
    }

    @Test
    @DisplayName("空文字は「既定へ戻す」—— 触らないのとは別の意思表示")
    void emptyModelResetsToTheDefault() {
        rowIs("anthropic");
        service().save(new IdDocumentOcrProviderUpdateRequest("anthropic", ""), MAKOTO);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("UPDATE id_document_ocr_provider"), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(1)).as("touchModel は true").isEqualTo(true);
        assertThat(args.getAllValues().get(2)).as("書き込む値は NULL").isNull();
    }

    @Test
    @DisplayName("選べる一覧は画面へ渡る（DB の CHECK ではなくアプリが持つ・V107）")
    void theKnownModelsReachTheScreen() {
        rowIs("anthropic");
        assertThat(service().get().knownModels())
                .containsExactlyElementsOf(AnthropicIdDocumentOcrClient.KNOWN_MODELS)
                .contains("claude-opus-5");
    }
}
