package com.scrapmetalrecycling.service;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.math.BigDecimal;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
class FieldCatalogFiveTest {
    @Test void rateIsExactIndependentDefaultAndDoesNotInvalidateLegacyRevision(){
        var jdbc=mock(JdbcTemplate.class);var row=new HashMap<String,Object>();row.put("id",7L);row.put("name","TEST");row.put("unit","kg");row.put("default_weight_deduction",new BigDecimal("2.00"));row.put("dust_rate",new BigDecimal("5.1200"));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenReturn(List.of(row));var catalog=new FieldCatalogService(jdbc);
        var first=catalog.current("7");assertEquals("5.1200",first.defaultDustRate());assertEquals("2.00",first.defaultDeduction());
        row.put("dust_rate",new BigDecimal("8.0000"));var changed=catalog.current("7");assertEquals(first.revision(),changed.revision());assertEquals("8.0000",changed.defaultDustRate());
        row.put("dust_rate",null);assertNull(catalog.readCurrent("7").defaultDustRate());
    }
}
