package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.OutboundShipment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface OutboundShipmentMapper extends BaseMapper<OutboundShipment> {

    @Select("SELECT * FROM outbound_shipments WHERE shipment_date >= #{from} AND shipment_date <= #{to} ORDER BY shipment_date DESC, created_at DESC")
    List<OutboundShipment> findByDateRange(@Param("from") LocalDate from, @Param("to") LocalDate to);

    @Select("SELECT MAX(CAST(SUBSTRING(shipment_no FROM 4) AS INTEGER)) FROM outbound_shipments WHERE shipment_no LIKE 'OS-%'")
    Integer findMaxShipmentNo();
}
