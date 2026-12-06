package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ShipmentAdjustment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ShipmentAdjustmentMapper extends BaseMapper<ShipmentAdjustment> {

    @Select("SELECT * FROM shipment_adjustments WHERE shipment_id = #{shipmentId} ORDER BY created_at")
    List<ShipmentAdjustment> findByShipmentId(@Param("shipmentId") Long shipmentId);
}
