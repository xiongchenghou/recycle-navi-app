package com.scrapmetalrecycling.dto.sharedwork;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.Plate;
/** 外場へ出す白名単のみ。顧客・金額・署名は持たない。 */
public record SharedWorkSummary(String workId,String callDate,long callNumber,Plate plate,String vehicleHint,String lifecycle,long epoch,long seq) {}
