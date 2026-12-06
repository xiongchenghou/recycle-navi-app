package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.service.CashControlException;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;

/** Strict physical petty-cash expense command; operator and cash facts are server-owned. */
@JsonDeserialize(using = CashExpenseRequest.StrictDeserializer.class)
public class CashExpenseRequest {
    private LocalDate date;
    private LocalDate receiptDate;
    private Long categoryId;
    private String categoryName;
    private Long accountId;
    private Long amount;
    private String description;
    private String pin;

    public LocalDate getDate() { return date; }
    /** 領収書日（任意）。付款日 date とは独立 */
    public LocalDate getReceiptDate() { return receiptDate; }
    public Long getCategoryId() { return categoryId; }
    public String getCategoryName() { return categoryName; }
    public Long getAccountId() { return accountId; }
    public Long getAmount() { return amount; }
    public String getDescription() { return description; }
    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    public String getPin() { return pin; }

    public static final class StrictDeserializer extends JsonDeserializer<CashExpenseRequest> {
        private static final Set<String> FIELDS = Set.of(
                "date", "receiptDate", "categoryId", "categoryName", "accountId", "amount", "description", "pin");

        @Override
        public CashExpenseRequest deserialize(JsonParser parser, DeserializationContext context)
                throws IOException {
            JsonNode root = parser.getCodec().readTree(parser);
            if (!root.isObject()) throw validation("CASH_BODY_INVALID", "費用本文が不正です");
            root.fieldNames().forEachRemaining(field -> {
                if (!FIELDS.contains(field)) {
                    throw validation("CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                }
            });
            CashExpenseRequest result = new CashExpenseRequest();
            result.date = date(root, "date");
            result.receiptDate = receiptDate(root);
            result.categoryId = integer(root, "categoryId");
            result.categoryName = text(root, "categoryName");
            result.accountId = integer(root, "accountId");
            result.amount = integer(root, "amount");
            result.description = text(root, "description");
            result.pin = text(root, "pin");
            return result;
        }

        private static LocalDate date(JsonNode root, String field) {
            String value = text(root, field);
            if (value == null) return null;
            try {
                return LocalDate.parse(value);
            } catch (DateTimeParseException exception) {
                throw validation("CASH_EXPENSE_DATE_INVALID", "費用日付は YYYY-MM-DD で指定してください");
            }
        }

        private static LocalDate receiptDate(JsonNode root) {
            String value = text(root, "receiptDate");
            if (value == null || value.isBlank()) return null;
            try {
                return LocalDate.parse(value);
            } catch (DateTimeParseException exception) {
                throw validation("CASH_RECEIPT_DATE_INVALID", "領収書日は YYYY-MM-DD で指定してください");
            }
        }

        private static Long integer(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) return null;
            if (!value.isIntegralNumber() || !value.canConvertToLong()) {
                throw validation("CASH_INTEGER_INVALID", "金額と ID は JSON の整数で指定してください");
            }
            return value.longValue();
        }

        private static String text(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) return null;
            if (!value.isTextual()) {
                throw validation("CASH_TEXT_INVALID", field + " は文字列で指定してください");
            }
            return value.textValue();
        }

        private static CashControlException validation(String code, String message) {
            return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
        }
    }
}
