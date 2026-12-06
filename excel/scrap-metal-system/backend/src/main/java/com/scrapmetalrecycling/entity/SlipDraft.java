package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.annotation.Version;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 伝票の下書き（V18）。
 *
 * <p><b>slips とは別テーブルである</b>。下書きは「まだ存在しない伝票」であり、
 * 集計・税理士報告・欠番監視・顧客カルテ・在庫・売掛金の対象になってはならない。
 * slips に status='DRAFT' として混ぜると、それら全ての参照者に除外を覚えさせる契約になり、
 * 参照者が増えるたびに破れる。</p>
 *
 * <p>中身は検証しない。車号だけ、品名だけ、といった中途半端な状態をそのまま受け取る。
 * 検証・採番・副作用（品目マスタ登録、顧客統計、在庫、売掛金、通知）は
 * 確定して slips になる瞬間に、既存の {@code SlipService.createInternal} が一手に行う。</p>
 */
@TableName("slip_drafts")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipDraft {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 誰の下書きか。一覧は本人のものだけを返す */
    private Long operatorId;
    private String operatorName;

    // ---- 一覧表示・絞り込み用の非正規化列（本体は payloadJson）----
    // JSON を開かずに一覧を描くため。customers.total_transactions と同じ手法。
    private String plateNo;
    private String customerName;
    private Integer itemCount;
    private BigDecimal totalAmount;

    /** 入力途中のタブ内容そのもの（前端の SlipTabState 相当を JSON 化したもの） */
    private String payloadJson;

    // ---- 二回計量の合算・自動の控え（V179）----
    /** MANUAL = 人が下書き保存した／AUTO = 黙って取った控え。AUTO は MANUAL を上書きしない */
    private String kind;
    /** 一覧・知らせ用の車牌詳細（湘南 432 せ） */
    private String plateDetail;
    /** null = 待ちではない。2 以上 =「第 N 回待ち」 */
    private Integer pendingRound;
    private LocalDateTime pendingAt;
    private String pendingByName;
    /** 誰かが「続けて入れる」で開いた（待ちは消さない） */
    private LocalDateTime resumedAt;
    private String resumedByName;
    /** いまこの伝票を持っているタブ。別の PC が続けて入れると替わる */
    private String holderToken;
    private String holderName;
    private LocalDateTime holderSeenAt;
    /** 「取りやめ」。行は残し、誰がいつ押したかを持つ */
    private LocalDateTime cancelledAt;
    private Long cancelledById;
    private String cancelledByName;
    /** 伝票になった（誰が・いつ・何番）。行は残し、元のタブの保存・伝票の作成を断る */
    private LocalDateTime finalizedAt;
    private String finalizedByName;
    private Long finalizedSlipId;
    private Integer finalizedSlipNo;
    /** このタブ自身の自動の控え（AUTO）が守っている人の保存（MANUAL）の id。人の保存は上書きしない */
    private Long autoOfDraftId;

    /** 楽観ロック（同じ下書きを 2 端末で開いた場合） */
    @Version
    private Integer version;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
