package com.scrapmetalrecycling.dto.sharedwork;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
public record SharedWorkLeaseCommand(Context context,String requestId,String workId,long epoch,String lineId,long expectedVersion,long fence,long clientSeq,String action) implements Request {}
