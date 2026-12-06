package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.OperatorDeletionAssessment;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorFootprintMapper;
import com.scrapmetalrecycling.mapper.UiPrefsRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

/**
 * 操作員の物理削除ガード。
 *
 * <p><b>なぜ「痕跡があれば消させない」なのか</b>: このシステムは伝票・出納帳・監査ログの
 * どれもが操作員を <b>{@code operator_name} の文字列スナップショット</b>で持っており、
 * {@code operators} への外部キーは 1 本も無い。つまり行を消しても帳簿は壊れないが、
 * 逆に「誰が入力したのか」を後から辿る唯一の手がかりが名前だけになる。
 * 誤って作った空アカウントは消せてよいが、実務の痕跡が付いた人は無効化に留める。</p>
 *
 * <p><b>capability の履歴を痕跡に数える理由（発見した実穴）</b>:
 * {@code operator_capabilities} は <b>{@code login_code} で権限を判定する</b>（id ではない）。
 * PRICE_PUBLISH を持っていた「makoto」を物理削除すると、後から同じ login_code で
 * 作られた<b>別人</b>が官網価格の発布権を自動的に継承してしまう。
 * 付与履歴があれば削除させない、が最も単純で確実な塞ぎ方。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("OperatorDeletionService: 物理削除の痕跡ガード")
class OperatorDeletionServiceTest {

    @Mock private OperatorFootprintMapper footprintMapper;
    @Mock private UiPrefsRepository uiPrefs;

    @InjectMocks private OperatorDeletionService service;

    private Operator operator() {
        return Operator.builder()
                .id(42L).name("山田 太郎").loginCode("yamada")
                .role("OPERATOR").active(true).build();
    }

    /** 何の痕跡も無い状態（各テストで必要な分だけ上書きする） */
    private void noFootprintAtAll() {
        when(footprintMapper.countSlipsByOperatorName(anyLong(), anyString())).thenReturn(0L);
        when(footprintMapper.countSlipAuditLogs(anyLong(), anyString())).thenReturn(0L);
        when(footprintMapper.countCashAuditLogs(anyLong(), anyString())).thenReturn(0L);
        when(footprintMapper.countCapabilityRecords(anyString())).thenReturn(0L);
        when(footprintMapper.countPricePublishActions(anyLong())).thenReturn(0L);
        when(footprintMapper.countExcelEmergencyActions(anyLong())).thenReturn(0L);
    }

    @Test
    @DisplayName("痕跡が一つも無い操作員は物理削除できる — 誤作成した空アカウントの掃除")
    void cleanOperatorIsDeletable() {
        noFootprintAtAll();

        OperatorDeletionAssessment assessment = service.assess(operator());

        assertThat(assessment.deletable()).isTrue();
        assertThat(assessment.blockers()).isEmpty();
    }

    @Test
    @DisplayName("伝票を切っていれば削除不可 — 件数も返す（「なぜ消せないか」を画面に出すため）")
    void slipsBlockDeletion() {
        noFootprintAtAll();
        when(footprintMapper.countSlipsByOperatorName(42L, "山田 太郎")).thenReturn(1204L);

        OperatorDeletionAssessment assessment = service.assess(operator());

        assertThat(assessment.deletable()).isFalse();
        assertThat(assessment.blockers())
                .singleElement()
                .satisfies(b -> {
                    assertThat(b.kind()).isEqualTo("SLIPS");
                    assertThat(b.count()).isEqualTo(1204L);
                });
    }

    @Test
    @DisplayName("撤回済みでも capability の付与履歴があれば削除不可 — login_code 再利用で権限が継承される穴を塞ぐ")
    void capabilityHistoryBlocksDeletionEvenWhenRevoked() {
        noFootprintAtAll();
        // countCapabilityRecords は revoked_at を問わず数える（撤回済みも 1 件と数える）
        when(footprintMapper.countCapabilityRecords("yamada")).thenReturn(1L);

        OperatorDeletionAssessment assessment = service.assess(operator());

        assertThat(assessment.deletable()).isFalse();
        assertThat(assessment.blockers())
                .extracting(OperatorDeletionAssessment.Blocker::kind)
                .containsExactly("CAPABILITY");
    }

    @Test
    @DisplayName("痕跡が複数あれば全部返す — 一つ消しても次で止まる「もぐら叩き」にしない")
    void allBlockersAreReportedAtOnce() {
        noFootprintAtAll();
        when(footprintMapper.countSlipsByOperatorName(42L, "山田 太郎")).thenReturn(3L);
        when(footprintMapper.countSlipAuditLogs(42L, "山田 太郎")).thenReturn(7L);
        when(footprintMapper.countCashAuditLogs(42L, "山田 太郎")).thenReturn(2L);

        OperatorDeletionAssessment assessment = service.assess(operator());

        assertThat(assessment.deletable()).isFalse();
        assertThat(assessment.blockers())
                .extracting(OperatorDeletionAssessment.Blocker::kind)
                .containsExactlyInAnyOrder("SLIPS", "SLIP_AUDIT", "CASH_AUDIT");
    }

    @Test
    @DisplayName("お気に入りと下書きしか無ければ削除できる — 個人の設定と書きかけは業務の痕跡ではない")
    void personalPreferencesAreNotFootprints() {
        noFootprintAtAll();
        // お気に入り・下書きは assess() が数えもしない（削除時に一緒に消す対象）
        OperatorDeletionAssessment assessment = service.assess(operator());

        assertThat(assessment.deletable()).isTrue();
        verify(footprintMapper, never()).countFavorites(anyLong());
        verify(footprintMapper, never()).countDrafts(anyLong());
    }

    @Test
    @DisplayName("削除すると付属データ（お気に入り・下書き・人事档案）も一緒に消える — 孤児を残さない")
    void deleteAlsoRemovesAttachedRows() {
        service.deleteWithAttachments(operator());

        verify(footprintMapper).deleteFavorites(42L);
        verify(footprintMapper).deleteDrafts(42L);
        verify(footprintMapper).deleteProfile(42L);
        verify(uiPrefs).deleteAll(42L);   // 画面の好み（V149・外部キーが無い）
        verify(footprintMapper).deleteOperator(42L);
    }

    @Test
    @DisplayName("削除は operators 本体を最後に消す — 途中で失敗しても認証行だけ残る事故を避ける")
    void operatorRowIsDeletedLast() {
        service.deleteWithAttachments(operator());

        var inOrder = inOrder(footprintMapper);
        inOrder.verify(footprintMapper).deleteFavorites(42L);
        inOrder.verify(footprintMapper).deleteDrafts(42L);
        inOrder.verify(footprintMapper).deleteProfile(42L);
        inOrder.verify(footprintMapper).deleteOperator(42L);
    }
}
