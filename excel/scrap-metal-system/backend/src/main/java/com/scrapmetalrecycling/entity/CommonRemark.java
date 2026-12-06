package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("common_remarks")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CommonRemark {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String text;

    private Integer useCount;

    private LocalDateTime lastUsed;

    private LocalDateTime createdAt;
}
