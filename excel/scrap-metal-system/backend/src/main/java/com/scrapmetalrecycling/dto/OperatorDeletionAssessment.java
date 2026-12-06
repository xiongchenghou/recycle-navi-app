package com.scrapmetalrecycling.dto;

import java.util.List;

/**
 * 操作員を物理削除してよいかの判定結果。
 *
 * <p>「消せない」だけでは画面が何も説明できないので、<b>何がどれだけ残っているか</b>を
 * 一緒に返す。ユーザーには「伝票 1,204 枚・監査記録 88 件があるため無効化のみ可能です」
 * のように出す。</p>
 */
public record OperatorDeletionAssessment(boolean deletable, List<Blocker> blockers) {

    /**
     * @param kind  機械可読な種別（SLIPS / SLIP_AUDIT / CASH_AUDIT / CAPABILITY / ...）
     * @param label 画面表示用の日本語
     * @param count 件数
     */
    public record Blocker(String kind, String label, long count) {}
}
