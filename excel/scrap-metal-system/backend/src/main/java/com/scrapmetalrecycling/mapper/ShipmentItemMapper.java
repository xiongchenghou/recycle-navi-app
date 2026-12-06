package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ShipmentItem;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ShipmentItemMapper extends BaseMapper<ShipmentItem> {

    @Select("SELECT * FROM shipment_items WHERE shipment_id = #{shipmentId} ORDER BY line_no")
    List<ShipmentItem> findByShipmentId(@Param("shipmentId") Long shipmentId);

    /** 税理士月次報告（F2）: 対象出荷群の明細を一括取得（N+1回避）。行順は line_no */
    @Select("<script>" +
            "SELECT * FROM shipment_items WHERE shipment_id IN " +
            "<foreach item='sid' collection='shipmentIds' open='(' separator=',' close=')'>" +
            "#{sid}" +
            "</foreach> " +
            "ORDER BY shipment_id, line_no" +
            "</script>")
    List<ShipmentItem> findByShipmentIds(@Param("shipmentIds") List<Long> shipmentIds);
}
