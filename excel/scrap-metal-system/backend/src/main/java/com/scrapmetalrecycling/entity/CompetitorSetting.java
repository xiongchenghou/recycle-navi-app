package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/** 競合先 1 社の「比較する／しない」（V233）。オフの社は取得・画面・日報のどれにも出さない */
@TableName("competitor_settings")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorSetting {

    @TableId(type = IdType.INPUT)
    private String code;

    private String name;
    private Boolean enabled;
    private Integer sortOrder;
    private LocalDateTime updatedAt;
    private String updatedBy;
}
