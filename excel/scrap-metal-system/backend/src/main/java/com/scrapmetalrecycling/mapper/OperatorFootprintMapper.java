package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 操作員が業務に残した「痕跡」を数える／付属データを消すための問い合わせ。
 *
 * <p>このシステムは伝票・監査ログのいずれも操作員を <b>名前の文字列</b>で持っており、
 * {@code operators} への外部キーは存在しない。そのため痕跡の照会も
 * 「id で引くもの」と「名前で引くもの」が混在する。混ぜないよう引数で明示する。</p>
 *
 * <p>SQL の口径は {@code OperatorFootprintSqlScopeTest} が固定している。</p>
 */
@Mapper
public interface OperatorFootprintMapper {

    // ================= 痕跡を数える（1 件でもあれば物理削除を止める） =================

    /** 伝票は operator_name の文字列スナップショット（slips に operator_id は無い） */
    /**
     * 旧い名前（V222〔仮番〕operator_former_names）も同じ人として数える。
     * 名前を変えた人の伝票は当時の名前で凍っているので、今の名前だけだと痕跡を見落として消せてしまう。
     */
    String FORMER_NAMES = "operator_name IN (SELECT former_name FROM operator_former_names WHERE operator_id = #{id})";

    @Select("SELECT COUNT(*) FROM slips WHERE operator_name = #{name} OR " + FORMER_NAMES)
    long countSlipsByOperatorName(@Param("id") Long id, @Param("name") String name);

    /** 監査ログは id と名前の両方を持つ。どちらかが一致すれば痕跡 */
    @Select("SELECT COUNT(*) FROM slip_audit_log WHERE operator_id = #{id} OR operator_name = #{name} OR " + FORMER_NAMES)
    long countSlipAuditLogs(@Param("id") Long id, @Param("name") String name);

    /** 現金操作の監査は operator_name しか持たない */
    @Select("SELECT COUNT(*) FROM cash_audit_log WHERE operator_name = #{name} OR " + FORMER_NAMES)
    long countCashAuditLogs(@Param("id") Long id, @Param("name") String name);

    /**
     * 権限の付与履歴。<b>revoked_at で絞ってはいけない。</b>
     *
     * <p>operator_capabilities は login_code で権限を判定するため、
     * 付与履歴のある操作員を物理削除すると、後から同じ login_code で作られた
     * <b>別人</b>が権限を継承する。撤回済みでも「持っていた事実」を痕跡として数え、
     * 削除させないことで穴を塞ぐ。</p>
     */
    @Select("SELECT COUNT(*) FROM operator_capabilities WHERE login_code = #{loginCode}")
    long countCapabilityRecords(@Param("loginCode") String loginCode);

    /**
     * 公開価格まわりの操作記録（V44 系）。1 本でもあれば発布の監査が辿れなくなる。
     *
     * <p>⚠️ 表名・列名は <b>information_schema で実在を確かめたもの</b>。
     * 導入時、schema.sql を grep して {@code ALTER TABLE} を直前の {@code CREATE TABLE} に
     * 誤って結び付け、実在しない {@code price_publish_error_receipts} を参照していた
     * （実際の持ち主は {@code excel_emergency_reminders}）。単体テストは Mapper を
     * mock するので緑のまま通り、画面を開いた瞬間に 500 になった。
     * {@code OperatorFootprintSqlExecutionIntegrationTest} が実 DB で流して守る。</p>
     */
    @Select("""
            SELECT (SELECT COUNT(*) FROM controlled_products               WHERE actor_operator_id = #{id})
                 + (SELECT COUNT(*) FROM public_price_mapping_versions     WHERE actor_operator_id = #{id})
                 + (SELECT COUNT(*) FROM public_price_previews             WHERE actor_operator_id = #{id})
                 + (SELECT COUNT(*) FROM publication_revision_reservations WHERE actor_operator_id = #{id})
                 + (SELECT COUNT(*) FROM public_price_publications         WHERE actor_operator_id = #{id})
            """)
    long countPricePublishActions(@Param("id") Long id);

    /** Excel 緊急モードまわりの操作記録（V44/V45 系） */
    @Select("""
            SELECT (SELECT COUNT(*) FROM excel_emergency_mode      WHERE opened_by_operator_id = #{id}
                                                                      OR closed_by_operator_id = #{id})
                 + (SELECT COUNT(*) FROM excel_emergency_audit     WHERE actor_operator_id     = #{id})
                 + (SELECT COUNT(*) FROM excel_price_grants        WHERE issuer_operator_id    = #{id})
                 + (SELECT COUNT(*) FROM excel_import_batches      WHERE actor_operator_id     = #{id})
                 + (SELECT COUNT(*) FROM excel_emergency_reminders WHERE acknowledged_by_operator_id = #{id})
            """)
    long countExcelEmergencyActions(@Param("id") Long id);

    // ============ 痕跡ではない付属データ（削除時に一緒に消す・個人の設定と書きかけ） ============

    @Select("SELECT COUNT(*) FROM favorite_products WHERE operator_id = #{id}")
    long countFavorites(@Param("id") Long id);

    @Select("SELECT COUNT(*) FROM slip_drafts WHERE operator_id = #{id}")
    long countDrafts(@Param("id") Long id);

    @Delete("DELETE FROM favorite_products WHERE operator_id = #{id}")
    int deleteFavorites(@Param("id") Long id);

    @Delete("DELETE FROM slip_drafts WHERE operator_id = #{id}")
    int deleteDrafts(@Param("id") Long id);

    @Delete("DELETE FROM operator_profiles WHERE operator_id = #{id}")
    int deleteProfile(@Param("id") Long id);

    @Delete("DELETE FROM operators WHERE id = #{id}")
    int deleteOperator(@Param("id") Long id);
}
