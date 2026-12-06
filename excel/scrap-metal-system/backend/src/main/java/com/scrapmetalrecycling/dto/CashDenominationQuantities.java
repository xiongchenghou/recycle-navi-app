package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.service.CashControlException;
import org.springframework.http.HttpStatus;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.io.IOException;

/** Nine explicit Japanese cash denominations. A missing value is never treated as zero. */
@JsonDeserialize(using = CashDenominationQuantities.StrictDeserializer.class)
public class CashDenominationQuantities {

    private static final Set<String> FIELD_NAMES = Set.of(
            "yen10000", "yen5000", "yen1000", "yen500", "yen100",
            "yen50", "yen10", "yen5", "yen1");

    private Integer yen10000;
    private Integer yen5000;
    private Integer yen1000;
    private Integer yen500;
    private Integer yen100;
    private Integer yen50;
    private Integer yen10;
    private Integer yen5;
    private Integer yen1;

    public CashDenominationQuantities() {
    }

    public CashDenominationQuantities(Integer yen10000, Integer yen5000, Integer yen1000,
                                      Integer yen500, Integer yen100, Integer yen50,
                                      Integer yen10, Integer yen5, Integer yen1) {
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

    public long validatedTotal() {
        long total = 0;
        for (Map.Entry<Integer, Integer> line : asOrderedMap().entrySet()) {
            Integer quantity = line.getValue();
            if (quantity == null) {
                throw validation("CASH_DENOMINATIONS_INCOMPLETE",
                        "9 金種は空白にせず、0 枚も明示してください");
            }
            if (quantity < 0) {
                throw validation("CASH_DENOMINATION_QUANTITY_INVALID",
                        "金種の枚数は 0 以上で指定してください");
            }
            try {
                total = Math.addExact(total, Math.multiplyExact((long) line.getKey(), quantity.longValue()));
            } catch (ArithmeticException exception) {
                throw validation("CASH_DENOMINATION_AMOUNT_TOO_LARGE", "金種合計が上限を超えています");
            }
        }
        if (total == 0) {
            throw validation("CASH_DENOMINATION_TOTAL_ZERO", "現金合計は 0 円より大きくしてください");
        }
        if (total > 99_999_999_999_999L) {
            throw validation("CASH_DENOMINATION_AMOUNT_TOO_LARGE", "現金合計が上限を超えています");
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

    @JsonProperty("yen2000")
    public void rejectRetiredYen2000(Object ignored) {
        throw new RetiredCashDenominationException("yen2000");
    }

    @JsonAnySetter
    public void rejectUnknownField(String field, Object ignored) {
        throw validation("CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
    }

    private CashControlException validation(String code, String message) {
        return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
    }

    public static final class StrictDeserializer extends JsonDeserializer<CashDenominationQuantities> {

        @Override
        public CashDenominationQuantities deserialize(JsonParser parser, DeserializationContext context)
                throws IOException {
            JsonNode root = parser.getCodec().readTree(parser);
            if (!root.isObject()) {
                throw validationError("CASH_DENOMINATION_QUANTITY_INVALID",
                        "金種の枚数は整数で指定してください");
            }
            if (root.has("yen2000")) {
                throw new RetiredCashDenominationException("yen2000");
            }
            root.fieldNames().forEachRemaining(field -> {
                if (!FIELD_NAMES.contains(field)) {
                    throw validationError("CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                }
            });

            CashDenominationQuantities quantities = new CashDenominationQuantities(
                    quantity(root, "yen10000"), quantity(root, "yen5000"),
                    quantity(root, "yen1000"), quantity(root, "yen500"),
                    quantity(root, "yen100"), quantity(root, "yen50"),
                    quantity(root, "yen10"), quantity(root, "yen5"), quantity(root, "yen1"));
            quantities.validatedTotal();
            return quantities;
        }

        private static Integer quantity(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) {
                throw validationError("CASH_DENOMINATIONS_INCOMPLETE",
                        "9 金種は空白にせず、0 枚も明示してください");
            }
            if (!value.isIntegralNumber() || !value.canConvertToInt()) {
                throw validationError("CASH_DENOMINATION_QUANTITY_INVALID",
                        "金種の枚数は整数で指定してください");
            }
            int quantity = value.intValue();
            if (quantity < 0) {
                throw validationError("CASH_DENOMINATION_QUANTITY_INVALID",
                        "金種の枚数は 0 以上で指定してください");
            }
            return quantity;
        }

        private static CashControlException validationError(String code, String message) {
            return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
        }
    }

    public Integer getYen10000() { return yen10000; }
    public void setYen10000(Integer value) { yen10000 = value; }
    public Integer getYen5000() { return yen5000; }
    public void setYen5000(Integer value) { yen5000 = value; }
    public Integer getYen1000() { return yen1000; }
    public void setYen1000(Integer value) { yen1000 = value; }
    public Integer getYen500() { return yen500; }
    public void setYen500(Integer value) { yen500 = value; }
    public Integer getYen100() { return yen100; }
    public void setYen100(Integer value) { yen100 = value; }
    public Integer getYen50() { return yen50; }
    public void setYen50(Integer value) { yen50 = value; }
    public Integer getYen10() { return yen10; }
    public void setYen10(Integer value) { yen10 = value; }
    public Integer getYen5() { return yen5; }
    public void setYen5(Integer value) { yen5 = value; }
    public Integer getYen1() { return yen1; }
    public void setYen1(Integer value) { yen1 = value; }
}
