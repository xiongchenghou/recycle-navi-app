package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;

/**
 * 監査の極性（V22 {@code cash_audit_log} と同じ）: <b>監査が書けなければ操作ごと失敗</b>。
 *
 * <p>握り潰す実装にすると「見た記録が残っていない閲覧」が成立してしまい、
 * 個人情報の閲覧記録としては最悪の壊れ方をする（V43 で監査行が静かに消えていた
 * のと同じ形）。ここでは例外を素通しすることを断言する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("身分証写しの監査（極性: 書けなければ操作ごと失敗）")
class CustomerIdDocumentAuditServiceTest {

    @Mock
    private JdbcTemplate jdbc;

    @InjectMocks
    private CustomerIdDocumentAuditService audit;

    private static final CurrentActor ACTOR =
            new CurrentActor(3L, "testop", "テスト係員", "ADMIN", Set.of());

    @Test
    @DisplayName("行を 1 本 INSERT し、操作者の身元を列の順どおりに束ねる")
    void recordsTheActorSnapshot() {
        audit.record(11L, 22L, "FRONT", "VIEW", ACTOR, "画像を表示");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture());

        assertThat(sql.getValue())
                .contains("INSERT INTO customer_id_document_audit")
                .contains("(customer_id, document_id, action, document_side, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + " detail, created_at)");

        List<Object> bound = args.getAllValues();
        assertThat(bound.get(0)).as("customer_id").isEqualTo(11L);
        assertThat(bound.get(1)).as("document_id").isEqualTo(22L);
        assertThat(bound.get(2)).as("action").isEqualTo("VIEW");
        assertThat(bound.get(3)).as("document_side").isEqualTo("FRONT");
        assertThat(bound.get(4)).as("actor_operator_id").isEqualTo(3L);
        assertThat(bound.get(5)).as("actor_login_code").isEqualTo("testop");
        assertThat(bound.get(6)).as("actor_name").isEqualTo("テスト係員");
        assertThat(bound.get(7)).as("actor_role").isEqualTo("ADMIN");
        assertThat(bound.get(8)).as("detail").isEqualTo("画像を表示");
        assertThat(bound.get(9)).as("created_at").isInstanceOf(LocalDateTime.class);
    }

    @Test
    @DisplayName("操作者が居ない環境では身元 4 列だけが null になる（行は残る）")
    void anonymousActorLeavesOnlyTheIdentityColumnsNull() {
        audit.record(11L, null, null, "MARK", null, "登録");

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(anyString(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture());

        List<Object> bound = args.getAllValues();
        assertThat(bound.subList(4, 8)).as("身元 4 列").containsOnlyNulls();
        assertThat(bound.get(0)).isEqualTo(11L);
        assertThat(bound.get(2)).isEqualTo("MARK");
        assertThat(bound.get(8)).isEqualTo("登録");
    }

    @Test
    @DisplayName("認証が無い環境（AUTH_ENABLED=false）でも行は残す — 名無しで書く")
    void nullActorStillWritesARow() {
        audit.record(11L, null, null, "MARK", null, null);
        verify(jdbc).update(anyString(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("監査の INSERT が落ちたら例外を素通しする（握り潰さない）")
    void failureIsNotSwallowed() {
        doThrow(new org.springframework.dao.DataIntegrityViolationException("boom"))
                .when(jdbc).update(anyString(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());

        assertThatThrownBy(() -> audit.record(11L, 22L, "FRONT", "VIEW", ACTOR, "画像を表示"))
                .isInstanceOf(org.springframework.dao.DataAccessException.class);
    }

    @Test
    @DisplayName("時刻はアプリが JST で書く（DB の now() は UTC なので使わない）")
    void timestampComesFromTheApplication() {
        LocalDateTime before = LocalDateTime.now().minusSeconds(1);
        audit.record(11L, null, null, "MARK", ACTOR, null);
        LocalDateTime after = LocalDateTime.now().plusSeconds(1);

        ArgumentCaptor<Object> captor = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(anyString(), captor.capture(), captor.capture(), captor.capture(),
                captor.capture(), captor.capture(), captor.capture(), captor.capture(),
                captor.capture(), captor.capture(), captor.capture());
        Object last = captor.getAllValues().get(captor.getAllValues().size() - 1);
        assertThat(last).isInstanceOf(LocalDateTime.class);
        assertThat((LocalDateTime) last).isBetween(before, after);
    }

    @Test
    @DisplayName("🔴 取引履歴の小図（THUMB_VIEW・V145）: 1 頁 1 行・対象は slip_ids・顧客/預かり/控えの 3 列は NULL")
    void thumbViewWritesOneRowPointingAtSlips() {
        audit.recordThumbView(List.of(101L, 102L), 2, 3, ACTOR);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(sql.getValue())
                .contains("VALUES (NULL, NULL, NULL, 'THUMB_VIEW', 'FRONT'")
                .contains("CAST(? AS BIGINT[])");
        List<Object> bound = args.getAllValues();
        assertThat(bound.subList(0, 4)).containsExactly(3L, "testop", "テスト係員", "ADMIN");
        assertThat(bound.get(4)).as("detail は件数だけ（id は列へ）").isEqualTo("取引履歴 小図 2/3 件");
        assertThat(bound.get(5)).isInstanceOf(LocalDateTime.class);
        assertThat(bound.get(6)).as("slip_ids の配列リテラル").isEqualTo("{101,102}");
    }

    @Test
    @DisplayName("対象の無い THUMB_VIEW は書かない（CHECK ck_customer_id_document_audit_thumb_target と同じ約束）")
    void thumbViewNeedsSlips() {
        assertThatThrownBy(() -> audit.recordThumbView(List.of(), 0, 3, ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> audit.recordThumbView(null, 0, 3, ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        org.mockito.Mockito.verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("🔴 顧客管理の一覧の小図（CUSTOMER_THUMB_VIEW・V194）: 1 頁 1 行・対象は customer_ids・顧客/預かり/控えの 3 列は NULL")
    void customerThumbViewWritesOneRowPointingAtCustomers() {
        audit.recordCustomerThumbView(List.of(11L, 12L), 2, 20, ACTOR);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(sql.getValue())
                .contains("VALUES (NULL, NULL, NULL, 'CUSTOMER_THUMB_VIEW', 'FRONT'")
                .contains("customer_ids")
                .doesNotContain("slip_ids")
                .contains("CAST(? AS BIGINT[])");
        List<Object> bound = args.getAllValues();
        assertThat(bound.subList(0, 4)).containsExactly(3L, "testop", "テスト係員", "ADMIN");
        assertThat(bound.get(4)).as("detail は件数だけ（id は列へ）").isEqualTo("顧客一覧 小図 2/20 件");
        assertThat(bound.get(5)).isInstanceOf(LocalDateTime.class);
        assertThat(bound.get(6)).as("customer_ids の配列リテラル").isEqualTo("{11,12}");
    }

    @Test
    @DisplayName("対象の無い CUSTOMER_THUMB_VIEW は書かない（CHECK ck_customer_id_document_audit_customer_thumb_target と同じ約束）")
    void customerThumbViewNeedsCustomers() {
        assertThatThrownBy(() -> audit.recordCustomerThumbView(List.of(), 0, 3, ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> audit.recordCustomerThumbView(null, 0, 3, ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        org.mockito.Mockito.verifyNoInteractions(jdbc);
    }
}
