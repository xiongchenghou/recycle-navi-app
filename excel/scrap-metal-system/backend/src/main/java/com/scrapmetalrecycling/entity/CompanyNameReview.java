package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 法人客の社名を国税庁で点検した控え（V125・BOARD #55/#61 ④）。1 顧客 1 行。
 *
 * <p><b>読むだけ</b>（大王 2026-09-26「先只读，给大王看」）—— ここから顧客マスタへは書かない。
 * {@code checkedName} は点検したときの顧客名で、顧客名が変わったら点検し直す目印になる。</p>
 */
@TableName("company_name_reviews")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompanyNameReview {

    public static final String HIGH = "HIGH";
    public static final String MEDIUM = "MEDIUM";
    public static final String CHECK = "CHECK";
    public static final String NOT_FOUND = "NOT_FOUND";
    public static final String NOT_CORPORATE = "NOT_CORPORATE";

    @TableId(type = IdType.INPUT)
    private Long customerId;

    private String checkedName;

    private String grade;

    private String hitStep;

    private String officialName;

    private String corporateNumber;

    private String registrationNumber;

    /** 登録状況。引けなかったら null（不明 —— 推し量らない） */
    private Boolean invoiceRegistered;

    private String address;

    private Boolean closed;

    private Integer candidateCount;

    /** 理由の符号（カンマ区切り） */
    private String reasons;

    /** 試した検索（段:件数 の並び） */
    private String attempts;

    private Integer ntaCalls;

    /** アプリが JST で書く（DB DEFAULT を置いていない） */
    private LocalDateTime checkedAt;
}
