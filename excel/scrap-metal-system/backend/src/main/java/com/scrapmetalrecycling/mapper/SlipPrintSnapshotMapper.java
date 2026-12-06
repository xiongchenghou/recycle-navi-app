package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.SlipPrintSnapshot;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import java.util.List;

@Mapper
public interface SlipPrintSnapshotMapper extends BaseMapper<SlipPrintSnapshot> {

    /** 伝票の最新スナップショット（再印刷はこれだけを読む） */
    @Select("SELECT * FROM slip_print_snapshots WHERE slip_id = #{slipId} " +
            "ORDER BY version DESC LIMIT 1")
    SlipPrintSnapshot findLatestBySlipId(@Param("slipId") Long slipId);

    @Select("SELECT * FROM slip_print_snapshots WHERE slip_id = #{slipId} ORDER BY version DESC")
    List<SlipPrintSnapshot> findAllBySlipId(@Param("slipId") Long slipId);

    @Select("SELECT * FROM slip_print_snapshots WHERE slip_id = #{slipId} AND version = #{version}")
    SlipPrintSnapshot findBySlipIdAndVersion(@Param("slipId") Long slipId, @Param("version") Integer version);
}
