package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.OffSlipChargeType;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface OffSlipChargeTypeMapper extends BaseMapper<OffSlipChargeType> {

    @Select("SELECT * FROM off_slip_charge_types ORDER BY sort_order, id")
    List<OffSlipChargeType> findAllOrdered();

    @Select("SELECT COALESCE(MAX(sort_order), 0) FROM off_slip_charge_types")
    int maxSortOrder();

    /**
     * 同名が既にあれば何もしない（0 を返す）。唯一キーの違反で取引を中止させないため ON CONFLICT で受ける
     * —— PostgreSQL は違反した取引の中で続けて読むことを許さない（ゴミの同時作成・#1186）
     */
    @Insert("INSERT INTO off_slip_charge_types (name, unit_kind, unit_label, default_price, show_on_entry, sort_order, created_at, updated_at, updated_by) "
            + "VALUES (#{name}, #{unitKind}, #{unitLabel}, #{defaultPrice}, #{showOnEntry}, #{sortOrder}, #{createdAt}, #{updatedAt}, #{updatedBy}) "
            + "ON CONFLICT (name) DO NOTHING")
    int insertIfAbsent(OffSlipChargeType type);
}
