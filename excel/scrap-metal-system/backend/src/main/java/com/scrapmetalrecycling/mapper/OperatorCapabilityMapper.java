package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.OperatorCapability;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.OffsetDateTime;
import java.util.List;

@Mapper
public interface OperatorCapabilityMapper extends BaseMapper<OperatorCapability> {

    /** 撤回されていない capability だけ。判定は必ずこれを通す */
    @Select("SELECT capability FROM operator_capabilities "
            + "WHERE login_code = #{loginCode} AND revoked_at IS NULL "
            + "ORDER BY capability")
    List<String> findActiveCapabilities(@Param("loginCode") String loginCode);

    /**
     * 付与行の引き当て（撤回済みも含む）。{@code uk_operator_capability} は
     * (login_code, capability) の<b>全体 UNIQUE</b>なので、行は 0 か 1 件。
     * 再付与は INSERT ではなく {@link #reactivate} — INSERT だと UNIQUE に当たる。
     */
    @Select("SELECT * FROM operator_capabilities "
            + "WHERE login_code = #{loginCode} AND capability = #{capability}")
    OperatorCapability findByLoginCodeAndCapability(@Param("loginCode") String loginCode,
                                                    @Param("capability") String capability);

    /**
     * 撤回。行は消さない（監査を残す — {@code OperatorFootprintMapper.countCapabilityRecords}
     * が撤回済みも数える前提）。時刻はアプリ側で渡す（DB の now() は UTC で 9 時間ずれる）。
     */
    @Update("UPDATE operator_capabilities SET revoked_at = #{revokedAt} "
            + "WHERE login_code = #{loginCode} AND capability = #{capability} "
            + "AND revoked_at IS NULL")
    int revokeActive(@Param("loginCode") String loginCode,
                     @Param("capability") String capability,
                     @Param("revokedAt") OffsetDateTime revokedAt);

    /**
     * 撤回済み行の再付与。{@code revoked_at = NULL} は MyBatis Plus の
     * {@code updateById}（FieldStrategy.NOT_NULL）では書けないため専用 SQL。
     * 付与者情報も今回の付与者で上書きする（「いま誰が付けたか」が監査の主語）。
     */
    @Update("UPDATE operator_capabilities SET revoked_at = NULL, "
            + "granted_at = #{grantedAt}, "
            + "granted_by_operator_id = #{grantedByOperatorId}, "
            + "granted_by_login_code = #{grantedByLoginCode}, "
            + "granted_operator_id_snapshot = #{grantedOperatorIdSnapshot} "
            + "WHERE id = #{id} AND revoked_at IS NOT NULL")
    int reactivate(@Param("id") Long id,
                   @Param("grantedAt") OffsetDateTime grantedAt,
                   @Param("grantedByOperatorId") Long grantedByOperatorId,
                   @Param("grantedByLoginCode") String grantedByLoginCode,
                   @Param("grantedOperatorIdSnapshot") Long grantedOperatorIdSnapshot);
}
