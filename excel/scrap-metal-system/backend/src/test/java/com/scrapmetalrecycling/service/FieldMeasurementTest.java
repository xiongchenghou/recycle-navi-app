package com.scrapmetalrecycling.service;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class FieldMeasurementTest {
    Map<String,String> raw(String gross,String tare,String rate,String deduction){return Map.of("weight",gross,"tareWeight",tare,"dustRate",rate,"deductionWeight",deduction);}
    @Test void capturedDecimalsRemainExactAndBothDerivedValuesRoundLikePc(){
        var v=FieldMeasurement.from(raw("100.005","2.00","5.0000","1.001"),"kg");
        assertEquals(2,v.version());assertEquals("100.005",v.gross().toPlainString());assertEquals("2.00",v.tare().toPlainString());
        assertEquals("5.0000",v.dustRate().toPlainString());assertEquals("4.90",v.dust().toPlainString());assertEquals("92.10",v.net().toPlainString());
    }
    @Test void legacyPrecisionAndSingleOptionalKeyRemainDistinct(){
        var raw=new HashMap<>(Map.of("weight","0.705","deductionWeight","0"));
        var legacy=FieldMeasurement.from(raw,"kg");assertEquals(1,legacy.version());assertEquals("0.705",legacy.net().toPlainString());
        raw.put("tareWeight","");var modern=FieldMeasurement.from(raw,"kg");assertEquals(2,modern.version());assertEquals("0.71",modern.net().toPlainString());
        raw.remove("tareWeight");raw.put("dustRate","0");assertEquals(2,FieldMeasurement.from(raw,"kg").version());
    }
    @ParameterizedTest @CsvSource({"100,0,100,0,0.00","100,20,5,1,75.00","0.705,0,100,0,INVALID","100,101,0,0,INVALID","100,2,101,0,INVALID","100,2,-1,0,INVALID","100,2,5,93.11,INVALID","100000,0,0,0,INVALID"})
    void rangesAndOverDeductionBeforeRounding(String gross,String tare,String rate,String deduction,String expected){
        if(expected.equals("INVALID"))assertThrows(FieldProtocolException.class,()->FieldMeasurement.from(raw(gross,tare,rate,deduction),"kg"));
        else assertEquals(expected,FieldMeasurement.from(raw(gross,tare,rate,deduction),"kg").net().toPlainString());
    }
    @Test void nonMassUnitsCannotHideDeductions(){
        assertEquals("3.00",FieldMeasurement.from(raw("3","0","0","0"),"本").net().toPlainString());
        for(var raw:List.of(raw("3","1","0","0"),raw("3","0","1","0"),raw("3","0","0","1")))assertThrows(FieldProtocolException.class,()->FieldMeasurement.from(raw,"本"));
    }
    @ParameterizedTest @ValueSource(strings={"weight","tareWeight","dustRate","deductionWeight"})
    void newOriginalsFitTheSourceDecimalLimitBeforeTheyCanBeSaved(String key){
        var values=new HashMap<>(raw("55","0","0","0"));
        String atLimit=(key.equals("weight")?"55.":"0.")+"0".repeat(key.equals("weight")?125:126);
        values.put(key,"000"+atLimit);
        assertDoesNotThrow(()->FieldMeasurement.from(values,"kg"));
        values.put(key,atLimit+"0");
        var e=assertThrows(FieldProtocolException.class,()->FieldMeasurement.from(values,"kg"));
        assertEquals(400,e.status());assertEquals("INVALID_READING",e.code());
    }
    @Test void newSourceLimitDoesNotChangeLegacyInputAcceptance(){
        var value=FieldMeasurement.from(Map.of("weight","55."+"0".repeat(128),"deductionWeight","0"),"kg");
        assertEquals(1,value.version());assertEquals(131,value.gross().toPlainString().length());
    }
}
