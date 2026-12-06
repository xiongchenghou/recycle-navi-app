package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Map;

/** Exact weighing only. Legacy records retain their unrounded net and original wire shape. */
final class FieldMeasurement {
    private FieldMeasurement() {}
    record Value(int version, BigDecimal gross, BigDecimal deduction, BigDecimal tare,
                 BigDecimal dustRate, BigDecimal dust, BigDecimal net) {}
    private static void valid(boolean ok) { FieldBusinessCodec.require(ok,400,"INVALID_READING"); }
    private static BigDecimal raw(String value,boolean optional) {
        if(optional && (value==null || value.isEmpty()))return BigDecimal.ZERO;
        valid(value!=null && value.matches("[0-9]+(?:\\.[0-9]*)?"));
        try{return new BigDecimal(value);}catch(NumberFormatException e){throw new FieldProtocolException(400,"INVALID_READING");}
    }
    static Value from(Map<String,String> raw,String unit) {
        int version=raw.containsKey("tareWeight")||raw.containsKey("dustRate")?2:1;
        return calculate(version,raw(raw.get("weight"),false),raw(raw.get("deductionWeight"),false),
            raw(raw.get("tareWeight"),true),raw(raw.get("dustRate"),true),unit);
    }
    static Value calculate(int version,BigDecimal gross,BigDecimal deduction,BigDecimal tare,BigDecimal rate,String unit) {
        valid(version==1||version==2);
        // New originals must remain readable by the strict source decimal codec after persistence.
        if(version==2)valid(gross.toPlainString().length()<=128 && deduction.toPlainString().length()<=128
            && tare.toPlainString().length()<=128 && rate.toPlainString().length()<=128);
        valid(gross.signum()>=0 && gross.compareTo(new BigDecimal("99999.9"))<=0 && deduction.signum()>=0
            && tare.signum()>=0 && rate.signum()>=0 && rate.compareTo(new BigDecimal("100"))<=0);
        valid(version==2 || tare.signum()==0 && rate.signum()==0);
        valid("kg".equals(unit) || tare.signum()==0 && rate.signum()==0 && deduction.signum()==0);
        BigDecimal base=gross.subtract(tare);valid(base.signum()>=0);
        BigDecimal dust=version==1?BigDecimal.ZERO:base.multiply(rate).movePointLeft(2).setScale(2,RoundingMode.HALF_UP);
        BigDecimal net=base.subtract(dust).subtract(deduction);valid(net.signum()>=0);
        return new Value(version,gross,deduction,tare,rate,dust,version==1?net:net.setScale(2,RoundingMode.HALF_UP));
    }
}
