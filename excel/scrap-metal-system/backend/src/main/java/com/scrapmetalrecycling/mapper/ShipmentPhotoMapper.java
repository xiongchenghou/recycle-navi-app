package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ShipmentPhoto;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ShipmentPhotoMapper extends BaseMapper<ShipmentPhoto> {

    @Select("SELECT * FROM shipment_photos WHERE shipment_id = #{shipmentId} ORDER BY taken_at")
    List<ShipmentPhoto> findByShipmentId(@Param("shipmentId") Long shipmentId);

    @Select("SELECT COUNT(*) FROM shipment_photos WHERE shipment_id = #{shipmentId}")
    int countByShipmentId(@Param("shipmentId") Long shipmentId);
}
