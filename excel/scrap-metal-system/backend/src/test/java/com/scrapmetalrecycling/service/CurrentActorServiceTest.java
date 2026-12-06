package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * 「今の操作員」を JWT subject から引き直す層のテスト（契約 PPS-DEC-010 / DEC-002）。
 *
 * <p>ここで守りたいのは 2 つ。</p>
 * <ol>
 *   <li>トークンのクレームではなく<b>DB の今</b>を見ること
 *       （トークンは 24 時間有効なので、その間に無効化された人も現役に見える）</li>
 *   <li>ADMIN と PRICE_PUBLISH を<b>独立に</b>見ること
 *       （ADMIN は capability を含意しないし、capability だけでも発布できない）</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CurrentActorService: 発布権限は「今の active operator × ADMIN × PRICE_PUBLISH」")
class CurrentActorServiceTest {

    @Mock
    private OperatorMapper operatorMapper;

    @Mock
    private OperatorCapabilityMapper capabilityMapper;

    @InjectMocks
    private CurrentActorService service;

    private MockHttpServletRequest requestFor(Long operatorId) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        if (operatorId != null) {
            req.setAttribute("operatorId", operatorId);
            // トークンのクレーム。<b>ここに書いてある role/name は信用しない</b>
            req.setAttribute("role", "ADMIN");
            req.setAttribute("operatorName", "トークンに載っていた古い名前");
        }
        return req;
    }

    private void operator(Long id, String loginCode, String name, String role, boolean active) {
        when(operatorMapper.selectById(id)).thenReturn(Operator.builder()
                .id(id).loginCode(loginCode).name(name).role(role).active(active).build());
    }

    private void capabilities(String loginCode, String... caps) {
        when(capabilityMapper.findActiveCapabilities(loginCode)).thenReturn(List.of(caps));
    }

    @Nested
    @DisplayName("身元の解決")
    class Resolution {

        @Test
        @DisplayName("トークンの role/name ではなく DB の今の値を返す")
        void readsFromDatabaseNotFromClaims() {
            operator(7L, "makoto", "四本松 誠", "OPERATOR", true);
            capabilities("makoto");

            CurrentActor actor = service.resolve(requestFor(7L)).orElseThrow();

            assertThat(actor.name()).isEqualTo("四本松 誠");
            assertThat(actor.role())
                    .as("トークンには ADMIN と書いてあったが、DB では OPERATOR に降格している")
                    .isEqualTo("OPERATOR");
        }

        @Test
        @DisplayName("無効化された操作員のトークンは通らない（有効期限内でも）")
        void inactiveOperatorIsRejected() {
            operator(7L, "makoto", "四本松 誠", "ADMIN", false);
            assertThat(service.resolve(requestFor(7L))).isEmpty();
        }

        @Test
        @DisplayName("subject に対応する行が消えている場合も通らない（リセットで消えた等）")
        void missingOperatorIsRejected() {
            when(operatorMapper.selectById(7L)).thenReturn(null);
            assertThat(service.resolve(requestFor(7L))).isEmpty();
        }

        @Test
        @DisplayName("認証が無効な開発環境では actor 無し（監査は名無し、発布は拒否）")
        void authDisabledYieldsNoActor() {
            assertThat(service.resolve(requestFor(null))).isEmpty();
            assertThat(service.auditNameFor(requestFor(null))).isNull();
        }

        @Test
        @DisplayName("監査名は DB の今の名前（クライアントが名乗った名前ではない）")
        void auditNameComesFromDatabase() {
            operator(7L, "makoto", "四本松 誠", "ADMIN", true);
            capabilities("makoto");
            assertThat(service.auditNameFor(requestFor(7L))).isEqualTo("四本松 誠");
        }
    }

    @Nested
    @DisplayName("発布権限の 4 通り（契約が名指しで要求している組み合わせ）")
    class PublisherAuthorization {

        @Test
        @DisplayName("① ADMIN かつ PRICE_PUBLISH → 通る")
        void adminWithCapabilityPasses() {
            operator(1L, "makoto", "四本松 誠", "ADMIN", true);
            capabilities("makoto", OperatorCapability.PRICE_PUBLISH);

            CurrentActor actor = service.requirePublisher(requestFor(1L));
            assertThat(actor.loginCode()).isEqualTo("makoto");
            assertThat(actor.capabilitySnapshot()).isEqualTo("PRICE_PUBLISH");
        }

        @Test
        @DisplayName("② ADMIN だが capability 無し → 拒否（ADMIN は capability を含意しない）")
        void adminWithoutCapabilityIsRejected() {
            operator(1L, "makoto", "四本松 誠", "ADMIN", true);
            capabilities("makoto");

            assertThatThrownBy(() -> service.requirePublisher(requestFor(1L)))
                    .isInstanceOf(ForbiddenOperationException.class)
                    .hasMessageContaining("PRICE_PUBLISH");
        }

        @Test
        @DisplayName("③ ADMIN でないのに capability を持っている → 拒否（誤配は権限にしない）")
        void nonAdminWithCapabilityIsRejected() {
            operator(2L, "rika", "四本松 里佳", "OPERATOR", true);
            capabilities("rika", OperatorCapability.PRICE_PUBLISH);

            assertThatThrownBy(() -> service.requirePublisher(requestFor(2L)))
                    .isInstanceOf(ForbiddenOperationException.class)
                    .hasMessageContaining("ADMIN");
        }

        @Test
        @DisplayName("④ 無効化された ADMIN（capability 付き）→ 拒否")
        void inactiveAdminIsRejected() {
            operator(1L, "makoto", "四本松 誠", "ADMIN", false);
            capabilities("makoto", OperatorCapability.PRICE_PUBLISH);

            assertThatThrownBy(() -> service.requirePublisher(requestFor(1L)))
                    .isInstanceOf(ForbiddenOperationException.class);
        }

        @Test
        @DisplayName("撤回済みの capability は数えない（行は残すが判定からは外す）")
        void revokedCapabilityDoesNotCount() {
            operator(1L, "makoto", "四本松 誠", "ADMIN", true);
            // findActiveCapabilities は revoked_at IS NULL しか返さない前提
            capabilities("makoto");

            assertThatThrownBy(() -> service.requirePublisher(requestFor(1L)))
                    .isInstanceOf(ForbiddenOperationException.class);
        }

        @Test
        @DisplayName("ADMIN だけの操作は ADMIN だけでよい（capability は要らない）")
        void adminOnlyNeedsNoCapability() {
            operator(1L, "makoto", "四本松 誠", "ADMIN", true);
            capabilities("makoto");
            assertThat(service.requireAdmin(requestFor(1L)).isAdmin()).isTrue();

            operator(2L, "rika", "四本松 里佳", "OPERATOR", true);
            capabilities("rika", OperatorCapability.PRICE_PUBLISH);
            assertThatThrownBy(() -> service.requireAdmin(requestFor(2L)))
                    .isInstanceOf(ForbiddenOperationException.class);
        }
    }

    @Nested
    @DisplayName("capability の鍵は login_code（リセットで operators の id が振り直されるため）")
    class CapabilityKey {

        @Test
        @DisplayName("引き当ては login_code で行う — id が同じでも別の login_code なら権限は付いてこない")
        void capabilitiesAreLookedUpByLoginCode() {
            // リセット後、id=1 が別人（rika）に振り直された状況
            operator(1L, "rika", "四本松 里佳", "ADMIN", true);
            when(capabilityMapper.findActiveCapabilities("makoto"))
                    .thenReturn(List.of(OperatorCapability.PRICE_PUBLISH));
            when(capabilityMapper.findActiveCapabilities("rika")).thenReturn(List.of());

            assertThatThrownBy(() -> service.requirePublisher(requestFor(1L)))
                    .as("リセット前に id=1 が持っていた権限を、id を再利用した別人が継がないこと")
                    .isInstanceOf(ForbiddenOperationException.class);
        }
    }

    /* ══════════ requireActor: 記録を作る操作の唯一の入口（監査の所見 13、2026-09-04） ══════════ */

    @Nested
    @DisplayName("requireActor — 「誰がやったか」を書けないなら操作させない")
    class RequireActor {

        /**
         * 🔴 `JwtAuthFilter` は署名・期限・token epoch しか見ず `operators.active` を見ない
         * （無効化しても epoch は上がらず JWT は既定 24 時間生きる）。以前は身分証の controller が
         * `resolve(...).orElse(null)` していたため、**無効化された人のブラウザが開いたままなら
         * 登記も OCR 反映も 200 で成功し**、`created_by_*` 3 列・`id_document_copied_by`・
         * 監査の `actor_*` 4 列がすべて NULL で書かれていた。
         * 監査表に行はあるので**件数を数えると正常に見える**が、中身は無記名。
         *
         * 画像を**見る・消す** 2 本は requireAdmin で fail-closed なのに、
         * 記録を**作る**側だけが fail-open という非対称だった。
         */
        @Test
        @DisplayName("無効化された操作員は 403（記録を無記名で作らせない）")
        void deactivatedOperatorIsRefused() {
            operator(9L, "gone", "退職者", "OPERATOR", false);

            assertThatThrownBy(() -> service.requireActor(requestFor(9L)))
                    .isInstanceOf(ForbiddenOperationException.class)
                    .hasMessageContaining("無効化");
        }

        @Test
        @DisplayName("行ごと消えた操作員も 403")
        void missingOperatorIsRefused() {
            when(operatorMapper.selectById(9L)).thenReturn(null);

            assertThatThrownBy(() -> service.requireActor(requestFor(9L)))
                    .isInstanceOf(ForbiddenOperationException.class);
        }

        /**
         * ⚠️ 認証を切った開発環境（`AUTH_ENABLED=false`）でも投げる。
         * `JwtAuthFilter` はそのとき属性を一切設定せず素通しするので、ここは空になる。
         * 「開発なら通す」を入れると**本番と開発で別の道が通る**ことになり、
         * 本番でしか出ない不具合の温床になる。
         */
        @Test
        @DisplayName("認証を切った開発環境でも投げる（本番と別の道を作らない）")
        void anUnauthenticatedRequestIsAlsoRefused() {
            assertThatThrownBy(() -> service.requireActor(new MockHttpServletRequest()))
                    .isInstanceOf(ForbiddenOperationException.class);
        }

        @Test
        @DisplayName("⚠️ 403 を投げる（401 だと前端が本文を捨ててログイン画面へ飛ばす）")
        void itThrowsForbiddenNotUnauthorized() {
            // ForbiddenOperationException は GlobalExceptionHandler で 403 に写る。
            // 401 にすると client.ts の shouldForceLogout に掛かり、この文言は一度も表示されない。
            assertThatThrownBy(() -> service.requireActor(new MockHttpServletRequest()))
                    .isInstanceOf(ForbiddenOperationException.class)
                    .hasMessageContaining("管理者に確認");
        }

        @Test
        @DisplayName("有効な操作員はそのまま通る")
        void anActiveOperatorPassesThrough() {
            operator(9L, "makoto", "係員", "OPERATOR", true);
            capabilities("makoto");

            CurrentActor actor = service.requireActor(requestFor(9L));

            assertThat(actor).isNotNull();
            assertThat(actor.operatorId()).isEqualTo(9L);
        }
    }
}
