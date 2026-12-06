package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.OffsetDateTime;

/**
 * 操作員に明示的に付与された capability（V44）。
 *
 * <p><b>鍵は operator_id ではなく login_code。</b> 9/1 リセットは operators を
 * {@code TRUNCATE ... RESTART IDENTITY} するので、id を鍵にすると
 * 「リセット前に PRICE_PUBLISH を持っていた id=1」の権限が、リセット後に
 * 作り直された<b>別人</b>に付いてしまう。login_code はその人の業務上の識別子で、
 * DataInitializer が作り直しても同じなので、こちらを鍵にする。
 * {@code grantedOperatorIdSnapshot} は付与時点の記録であって、判定には使わない。</p>
 *
 * <p>role とは別物であることが肝心 —— 契約 PPS-DEC-010:
 * 「ADMIN は自動的に capability を含意しない。ADMIN でない者が capability を
 * 誤って持っていても発布できない」。両方を独立に確かめる。</p>
 */
@TableName("operator_capabilities")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OperatorCapability {

    /** 官网公開価格の編制・発布。ADMIN role と<b>両方</b>必要 */
    public static final String PRICE_PUBLISH = "PRICE_PUBLISH";

    /**
     * 他人の PIN を再設定できる（V51・大王裁定「只有 makoto 能改」）。
     * ADMIN であることは含意しない —— rika / ryui / admin も ADMIN だが、これは持たない。
     */
    public static final String PIN_RESET = "PIN_RESET";

    /** SAFE external cash and SAFE-to-drawer/petty funding. ADMIN does not imply it. */
    public static final String CASH_FUND_MANAGE = "CASH_FUND_MANAGE";

    /**
     * 緊急ロック（V219・大王 2026-11-20）: 全員のログインを切る／戻す専用の特別アカウント。
     * 画面からは付与・撤回できない（{@code GRANTABLE_CAPABILITIES} に入れない）。移行で login_code を指して付ける。
     * このアカウントは本人以外の管理者が パスワード・ロール・有効/無効・削除・権限 を変えられない。
     */
    public static final String EMERGENCY_LOCK = "EMERGENCY_LOCK";

    @TableId(type = IdType.AUTO)
    private Long id;

    private String loginCode;

    private String capability;

    private OffsetDateTime grantedAt;

    private Long grantedByOperatorId;

    private String grantedByLoginCode;

    /** 付与時点の operators.id。監査用のスナップショットで、判定には使わない */
    private Long grantedOperatorIdSnapshot;

    /** NULL = 有効。撤回すると時刻が入る（行は消さない — 監査を残す） */
    private OffsetDateTime revokedAt;

    private String note;
}
