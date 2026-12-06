package com.scrapmetalrecycling.dto.sharedwork;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
public record SharedWorkCreateCommand(Context context,String requestId,Plate plate,String vehicleHint) implements Request {}
