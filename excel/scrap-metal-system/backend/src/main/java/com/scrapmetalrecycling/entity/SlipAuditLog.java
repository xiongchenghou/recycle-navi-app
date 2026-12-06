package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("slip_audit_log")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipAuditLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;
    private Integer slipNo;
    private String action;      // CREATE, UPDATE, PRINT, VOID, CONFIRM
    private String oldData;     // JSONB → mapped as String
    private String newData;     // JSONB → mapped as String
    private Long operatorId;
    private String operatorName;
    private String ipAddress;
    private LocalDateTime createdAt;
}
