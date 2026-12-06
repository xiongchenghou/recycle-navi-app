package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.service.CashControlException;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** Nine-denomination physical count vector. Unlike movement vectors, zero total is valid. */
@JsonDeserialize(using = CashCountDenominations.StrictDeserializer.class)
public final class CashCountDenominations {

    private static final Set<String> FIELD_NAMES = Set.of(
            "yen10000", "yen5000", "yen1000", "yen500", "yen100",
            "yen50", "yen10", "yen5", "yen1");

    private final int yen10000;
    private final int yen5000;
    private final int yen1000;
    private final int yen500;
    private final int yen100;
    private final int yen50;
    private final int yen10;
    private final int yen5;
    private final int yen1;

    private CashCountDenominations(int yen10000, int yen5000, int yen1000,
                                   int yen500, int yen100, int yen50,
                                   int yen10, int yen5, int yen1) {
        this.yen10000 = yen10000;
        this.yen5000 = yen5000;
        this.yen1000 = yen1000;
        this.yen500 = yen500;
        this.yen100 = yen100;
        this.yen50 = yen50;
        this.yen10 = yen10;
        this.yen5 = yen5;
        this.yen1 = yen1;
    }

    public long total() {
        long total = 0;
        for (Map.Entry<Integer, Integer> line : asOrderedMap().entrySet()) {
            total = Math.addExact(total,
                    Math.multiplyExact((long) line.getKey(), line.getValue().longValue()));
        }
        return total;
    }

    public LinkedHashMap<Integer, Integer> asOrderedMap() {
        LinkedHashMap<Integer, Integer> result = new LinkedHashMap<>();
        result.put(10_000, yen10000);
        result.put(5_000, yen5000);
        result.put(1_000, yen1000);
        result.put(500, yen500);
        result.put(100, yen100);
        result.put(50, yen50);
        result.put(10, yen10);
        result.put(5, yen5);
        result.put(1, yen1);
        return result;
    }

    @JsonProperty("yen10000") public int yen10000() { return yen10000; }
    @JsonProperty("yen5000") public int yen5000() { return yen5000; }
    @JsonProperty("yen1000") public int yen1000() { return yen1000; }
    @JsonProperty("yen500") public int yen500() { return yen500; }
    @JsonProperty("yen100") public int yen100() { return yen100; }
    @JsonProperty("yen50") public int yen50() { return yen50; }
    @JsonProperty("yen10") public int yen10() { return yen10; }
    @JsonProperty("yen5") public int yen5() { return yen5; }
    @JsonProperty("yen1") public int yen1() { return yen1; }

    public static CashCountDenominations fromOrderedMap(Map<Integer, Integer> quantities) {
        if (quantities == null || quantities.size() != 9) throw invalid();
        return new CashCountDenominations(
                serverQuantity(quantities, 10_000), serverQuantity(quantities, 5_000),
                serverQuantity(quantities, 1_000), serverQuantity(quantities, 500),
                serverQuantity(quantities, 100), serverQuantity(quantities, 50),
                serverQuantity(quantities, 10), serverQuantity(quantities, 5),
                serverQuantity(quantities, 1));
    }

    private static int serverQuantity(Map<Integer, Integer> quantities, int denomination) {
        Integer quantity = quantities.get(denomination);
        if (quantity == null || quantity < 0) throw invalid();
        return quantity;
    }

    public static final class StrictDeserializer extends JsonDeserializer<CashCountDenominations> {
        @Override
        public CashCountDenominations getNullValue(DeserializationContext context) {
            throw invalid();
        }

        @Override
        public CashCountDenominations deserialize(JsonParser parser, DeserializationContext context)
                throws IOException {
            JsonNode root = parser.getCodec().readTree(parser);
            if (root == null || !root.isObject()) {
                throw invalid();
            }
            if (root.has("yen2000")) {
                throw new RetiredCashDenominationException("yen2000");
            }
            root.fieldNames().forEachRemaining(field -> {
                if (!FIELD_NAMES.contains(field)) {
                    throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                            "CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                }
            });
            return new CashCountDenominations(
                    quantity(root, "yen10000"), quantity(root, "yen5000"),
                    quantity(root, "yen1000"), quantity(root, "yen500"),
                    quantity(root, "yen100"), quantity(root, "yen50"),
                    quantity(root, "yen10"), quantity(root, "yen5"),
                    quantity(root, "yen1"));
        }

        private static int quantity(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull() || !value.isIntegralNumber()
                    || !value.canConvertToInt() || value.intValue() < 0) {
                throw invalid();
            }
            return value.intValue();
        }

        private static CashControlException invalid() {
            return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "CASH_COUNT_VECTOR_INVALID",
                    "9 金種を 0 以上の整数で明示してください");
        }
    }

    private static CashControlException invalid() {
        return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                "CASH_COUNT_VECTOR_INVALID", "9 金種を 0 以上の整数で明示してください");
    }
}
