package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("shipment_photos")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentPhoto {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long shipmentId;

    /** 写真種別: LOADING, WEIGHING, QUALITY, VEHICLE, OTHER */
    private String photoType;

    /** base64エンコード画像データ */
    private String imageData;

    private String fileName;

    private LocalDateTime takenAt;
}
