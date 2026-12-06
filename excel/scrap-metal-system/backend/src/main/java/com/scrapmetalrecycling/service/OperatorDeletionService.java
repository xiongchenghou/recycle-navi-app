package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.OperatorDeletionAssessment;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorFootprintMapper;
import com.scrapmetalrecycling.mapper.UiPrefsRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;

/**
 * 操作員の物理削除。<b>「痕跡が無いときだけ消す」</b>という一本の規則で運用する。
 *
 * <h2>なぜ全面的に消させないのか</h2>
 * <p>このシステムは伝票・出納帳・監査ログのいずれも操作員を
 * <b>{@code operator_name} の文字列スナップショット</b>で持っており、
 * {@code operators} への外部キーは 1 本も無い。したがって行を消しても帳簿は壊れないが、
 * 「誰が入力したのか」を後から辿る手がかりが名前だけになる。
 * 誤って作った空アカウントは掃除できてよいが、実務の痕跡が付いた人は
 * <b>無効化（{@code active=false}）に留める</b>のが正しい。</p>
 *
 * <h2>capability の履歴を痕跡に数える理由</h2>
 * <p>{@code operator_capabilities} は <b>{@code login_code} で権限を判定する</b>（id ではない）。
 * PRICE_PUBLISH を持っていた「makoto」を物理削除すると、後から同じ login_code で
 * 作られた<b>別人</b>が官網価格の発布権を自動的に継承する。付与履歴があれば
 * 削除させない、が最も単純で確実な塞ぎ方。<b>撤回済みでも数える。</b></p>
 */
@Service
@RequiredArgsConstructor
public class OperatorDeletionService {

    private final OperatorFootprintMapper footprintMapper;
    private final UiPrefsRepository uiPrefs;

    /**
     * 物理削除してよいかを判定する。
     *
     * <p>止める理由は<b>すべて</b>返す。一つ消しては次で止まる「もぐら叩き」にすると、
     * 業主は何回試しても終わりが見えない。</p>
     */
    public OperatorDeletionAssessment assess(Operator op) {
        List<OperatorDeletionAssessment.Blocker> blockers = new ArrayList<>();

        String name = op.getName();
        Long id = op.getId();
        String loginCode = op.getLoginCode();

        add(blockers, "SLIPS", "伝票",
                name == null ? 0L : footprintMapper.countSlipsByOperatorName(id, name));
        add(blockers, "SLIP_AUDIT", "伝票の監査記録",
                name == null ? 0L : footprintMapper.countSlipAuditLogs(id, name));
        add(blockers, "CASH_AUDIT", "現金操作の監査記録",
                name == null ? 0L : footprintMapper.countCashAuditLogs(id, name));
        add(blockers, "CAPABILITY", "権限の付与履歴（撤回済みを含む）",
                loginCode == null ? 0L : footprintMapper.countCapabilityRecords(loginCode));
        add(blockers, "PRICE_PUBLISH", "公開価格の操作記録",
                footprintMapper.countPricePublishActions(id));
        add(blockers, "EXCEL_EMERGENCY", "Excel 緊急モードの操作記録",
                footprintMapper.countExcelEmergencyActions(id));

        return new OperatorDeletionAssessment(blockers.isEmpty(), List.copyOf(blockers));
    }

    /**
     * 操作員本体と、痕跡ではない付属データ（お気に入り・下書き・人事档案）をまとめて消す。
     *
     * <p><b>{@code operators} 本体は必ず最後。</b> 途中で失敗したとき、
     * 認証行だけが残って付属データが消えた状態のほうが、
     * 逆（ログインできない孤児データが残る）より復旧しやすい。</p>
     *
     * <p>呼ぶ前に {@link #assess} が {@code deletable=true} であることを確かめること。</p>
     */
    @Transactional
    public void deleteWithAttachments(Operator op) {
        Long id = op.getId();
        footprintMapper.deleteFavorites(id);
        footprintMapper.deleteDrafts(id);
        footprintMapper.deleteProfile(id);
        uiPrefs.deleteAll(id);      // 画面の好み（V149・外部キーが無いので自分で消す）
        footprintMapper.deleteOperator(id);
    }

    private void add(List<OperatorDeletionAssessment.Blocker> blockers,
                     String kind, String label, long count) {
        if (count > 0) {
            blockers.add(new OperatorDeletionAssessment.Blocker(kind, label, count));
        }
    }
}
