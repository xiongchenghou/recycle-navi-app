package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.service.CashControlException;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CashCountDenominationsTest {

    private static final String ZERO_VECTOR = """
            {"yen10000":0,"yen5000":0,"yen1000":0,"yen500":0,"yen100":0,
             "yen50":0,"yen10":0,"yen5":0,"yen1":0}
            """;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void acceptsExactlyNineExplicitIntegerQuantitiesIncludingAllZero() throws Exception {
        CashCountDenominations zero = read(ZERO_VECTOR);
        CashCountDenominations counted = read("""
                {"yen10000":1,"yen5000":2,"yen1000":3,"yen500":4,"yen100":5,
                 "yen50":6,"yen10":7,"yen5":8,"yen1":9}
                """);

        assertThat(zero.total()).isZero();
        assertThat(zero.asOrderedMap().keySet())
                .containsExactly(10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1);
        assertThat(counted.total()).isEqualTo(25_919L);
    }

    @Test
    void missingOrNullQuantityIsRejected() {
        assertInvalid(withoutField(ZERO_VECTOR, "\"yen1\":0"),
                "CASH_COUNT_VECTOR_INVALID");
        assertInvalid(ZERO_VECTOR.replace("\"yen1\":0", "\"yen1\":null"),
                "CASH_COUNT_VECTOR_INVALID");
    }

    @Test
    void nonIntegralNegativeAndOverflowQuantitiesAreRejected() {
        List<String> invalidValues = List.of(
                "-1", "0.5", "\"1\"", "true", "{}", "[]", "2147483648");

        for (String invalidValue : invalidValues) {
            assertInvalid(ZERO_VECTOR.replace("\"yen1\":0", "\"yen1\":" + invalidValue),
                    "CASH_COUNT_VECTOR_INVALID");
        }
    }

    @Test
    void retiredAndUnknownFieldsAreRejectedEvenWhenTheirValueIsNullOrZero() {
        for (String retiredValue : List.of("null", "0", "1")) {
            String json = ZERO_VECTOR.replace("}", ",\"yen2000\":" + retiredValue + "}");
            assertThatThrownBy(() -> read(json))
                    .isInstanceOf(RetiredCashDenominationException.class);
        }

        assertInvalid(ZERO_VECTOR.replace("}", ",\"total\":0}"), "CASH_UNKNOWN_FIELD");
    }

    @Test
    void countVectorMustBeAnObject() {
        assertInvalid("null", "CASH_COUNT_VECTOR_INVALID");
        assertInvalid("[]", "CASH_COUNT_VECTOR_INVALID");
        assertInvalid("1", "CASH_COUNT_VECTOR_INVALID");
        assertInvalid("\"nine\"", "CASH_COUNT_VECTOR_INVALID");
    }

    private CashCountDenominations read(String json) throws Exception {
        return objectMapper.readValue(json, CashCountDenominations.class);
    }

    private void assertInvalid(String json, String code) {
        assertThatThrownBy(() -> read(json))
                .isInstanceOfSatisfying(CashControlException.class,
                        exception -> assertThat(exception.code()).isEqualTo(code));
    }

    private String withoutField(String json, String field) {
        return json.replace("," + field, "");
    }
}
