package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.SlipDraft;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 伝票下書き（V18）。
 *
 * <p>このテーブルは slips とは独立しており、集計・税理士報告・欠番監視の
 * どのクエリからも参照されない。下書きが正式な伝票の統計に混ざる経路は構造的に存在しない。</p>
 */
@Mapper
public interface SlipDraftMapper extends BaseMapper<SlipDraft> {

    /** 一覧に出す列（payload_json は運ばない — 数十件×明細7行の JSON を毎回運ぶ必要がない） */
    String LIST_COLUMNS = "id, operator_id, operator_name, plate_no, customer_name, " +
            "item_count, total_amount, version, created_at, updated_at, '' AS payload_json, " +
            "kind, plate_detail, pending_round, pending_at, pending_by_name, resumed_at, resumed_by_name, " +
            "holder_token, holder_name, holder_seen_at, auto_of_draft_id ";

    /** 本人の下書き一覧（新しい順）。取りやめた待ち・伝票になった物は出さない（開き直すと 2 枚目の伝票になる） */
    @Select("SELECT " + LIST_COLUMNS +
            "FROM slip_drafts WHERE operator_id = #{operatorId} AND cancelled_at IS NULL AND finalized_at IS NULL " +
            "ORDER BY updated_at DESC LIMIT #{lim}")
    List<SlipDraft> findByOperator(@Param("operatorId") Long operatorId, @Param("lim") int lim);

    /**
     * 全員の「第 N 回待ち」（V179・大王 2026-10-24「全员可见」）。古い順 —— 昨日から待っている客が上に来る。
     * 取りやめは除く。続けて入れている最中（resumed_at あり）も出す（開いたタブを閉じても見失わないため）。
     */
    @Select("SELECT " + LIST_COLUMNS +
            "FROM slip_drafts WHERE pending_round IS NOT NULL AND cancelled_at IS NULL AND finalized_at IS NULL " +
            "ORDER BY pending_at ASC, id ASC LIMIT #{lim}")
    List<SlipDraft> findPending(@Param("lim") int lim);

    /**
     * 待ちにする（内容の保存とは別の 1 文）。版を確かめ、取りやめ済みには掛けない。
     * 続けて入れていた印は消す（もう一度客を待つ）。
     */
    @Update("UPDATE slip_drafts SET pending_round = #{round}, pending_at = #{at}, pending_by_name = #{byName}, " +
            "resumed_at = NULL, resumed_by_name = NULL, " +
            "holder_token = #{holderToken}, holder_name = #{byName}, holder_seen_at = #{at}, " +
            "version = version + 1, updated_at = #{at} " +
            "WHERE id = #{id} AND version = #{version} AND cancelled_at IS NULL AND finalized_at IS NULL")
    int markPending(@Param("id") Long id, @Param("version") int version, @Param("round") int round,
                    @Param("at") LocalDateTime at, @Param("byName") String byName,
                    @Param("holderToken") String holderToken);

    /**
     * 「続けて入れる」。版は見ない —— 客が戻って来た PC が必ず取れることが目的で、
     * 元のタブは holder_token が替わったことで書けなくなる（{@code SlipDraftService.assertHolder}）。
     * 持ち主も開いた人へ移す（以後の控え・確定後の片付けは開いた人の権限で通る）。
     */
    @Update("UPDATE slip_drafts SET operator_id = #{operatorId}, operator_name = #{operatorName}, " +
            "resumed_at = #{at}, resumed_by_name = #{operatorName}, " +
            "holder_token = #{holderToken}, holder_name = #{operatorName}, holder_seen_at = #{at}, " +
            "version = version + 1, updated_at = #{at} " +
            "WHERE id = #{id} AND pending_round IS NOT NULL AND cancelled_at IS NULL AND finalized_at IS NULL")
    int take(@Param("id") Long id, @Param("operatorId") Long operatorId, @Param("operatorName") String operatorName,
             @Param("holderToken") String holderToken, @Param("at") LocalDateTime at);

    /** 「取りやめ」。行は消さずに誰がいつ押したかを残す（大王 2026-10-24 ②） */
    @Update("UPDATE slip_drafts SET cancelled_at = #{at}, cancelled_by_id = #{byId}, cancelled_by_name = #{byName}, " +
            "version = version + 1, updated_at = #{at} " +
            "WHERE id = #{id} AND pending_round IS NOT NULL AND cancelled_at IS NULL AND finalized_at IS NULL")
    int cancelPending(@Param("id") Long id, @Param("at") LocalDateTime at,
                      @Param("byId") Long byId, @Param("byName") String byName);

    /**
     * 期限切れ掃除。<b>待ち（取りやめでない）は日数に関係なく消さない</b>（大王 2026-10-24「当天没回来不自动删」）。
     * 人が保存した下書き＝{@code manualBefore}、黙って取った控え＝{@code autoBefore}、
     * 取りやめた待ち＝取りやめた日から {@code cancelledBefore}。伝票になった記録も同じ日数で消す。
     */
    @Delete("DELETE FROM slip_drafts WHERE " +
            "(cancelled_at IS NULL AND finalized_at IS NULL AND pending_round IS NULL AND kind = 'MANUAL' AND updated_at < #{manualBefore}) " +
            "OR (cancelled_at IS NULL AND finalized_at IS NULL AND pending_round IS NULL AND kind = 'AUTO' AND updated_at < #{autoBefore}) " +
            "OR (cancelled_at IS NOT NULL AND cancelled_at < #{cancelledBefore}) " +
            "OR (finalized_at IS NOT NULL AND finalized_at < #{cancelledBefore})")
    int deleteExpired(@Param("manualBefore") LocalDateTime manualBefore,
                      @Param("autoBefore") LocalDateTime autoBefore,
                      @Param("cancelledBefore") LocalDateTime cancelledBefore);

    /** 伝票を作る取引の中で下書きを錠で押さえて読む（別の PC が同時に伝票にするのを直列にする） */
    @Select("SELECT * FROM slip_drafts WHERE id = #{id} FOR UPDATE")
    SlipDraft selectForUpdate(@Param("id") Long id);

    /** 伝票になった印（誰が・いつ・何番）。行は消さない。既に印のある物には掛けない */
    @Update("UPDATE slip_drafts SET finalized_at = #{at}, finalized_by_name = #{byName}, " +
            "finalized_slip_id = #{slipId}, finalized_slip_no = #{slipNo}, version = version + 1, updated_at = #{at} " +
            "WHERE id = #{id} AND finalized_at IS NULL")
    int markFinalized(@Param("id") Long id, @Param("at") LocalDateTime at, @Param("byName") String byName,
                      @Param("slipId") Long slipId, @Param("slipNo") Integer slipNo);

    /** 人の保存に付いていた自動の控えを片付ける（伝票になった・破棄した・別の PC が取った） */
    @Delete("DELETE FROM slip_drafts WHERE auto_of_draft_id = #{parentId} AND kind = 'AUTO'")
    int deleteAutoOf(@Param("parentId") Long parentId);
}
