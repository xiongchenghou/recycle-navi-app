package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.service.CashControlException;
import jakarta.validation.constraints.NotNull;
import lombok.*;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

/**
 * 買掛金支払記録リクエスト — フロント契約:
 * {customerId, paymentDate:"YYYY-MM-DD", method:"CASH"|"TRANSFER", bankName?,
 *  amount, note?, usePrepaid?, allocations?:[{payableId, amount}]}
 * operatorName は契約外のオプション項目（未指定時はJWTコンテキストの操作員を使用）。
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PayablePaymentRequest {

    @NotNull(message = "customerId is required")
    private Long customerId;

    private LocalDate paymentDate;

    /** CASH/TRANSFER */
    private String method;

    private String bankName;

    /** 振込先の支店・種別（普通/当座/貯蓄）・口座番号（全桁）・名義（V127・施行規則 10 条） */
    private String bankBranch;
    private String accountType;
    private String accountNumber;
    private String accountHolder;

    @NotNull(message = "amount is required")
    private BigDecimal amount;

    private String note;

    /** 前払残高を消込プールに含める */
    private Boolean usePrepaid;

    /** 任意の明示配分。省略時は支払期日の古い順に自動配分 */
    private List<AllocationRequest> allocations;

    /** 契約外オプション（互換用） */
    private String operatorName;

    /** CASH only: explicit physical handover confirmation. TRANSFER must omit it. */
    private CashHandover cashHandover;

    @JsonAnySetter
    public void rejectUnknown(String field, Object ignored) {
        throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, "CASH_UNKNOWN_FIELD",
                "未対応の支払フィールドです: " + field);
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class AllocationRequest {
        private Long payableId;
        private BigDecimal amount;
    }

    @Data
    @NoArgsConstructor
    @JsonDeserialize(using = CashHandover.StrictDeserializer.class)
    public static class CashHandover {
        private BigDecimal confirmationAmount;
        private String handoverState;
        @ToString.Exclude
        private String pin;

        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() {
            return pin;
        }

        public static final class StrictDeserializer extends JsonDeserializer<CashHandover> {
            private static final Set<String> FIELDS = Set.of(
                    "confirmationAmount", "handoverState", "pin");

            @Override
            public CashHandover deserialize(JsonParser parser, DeserializationContext context)
                    throws IOException {
                JsonNode root = parser.getCodec().readTree(parser);
                if (!root.isObject()) throw integerInvalid();
                root.fieldNames().forEachRemaining(field -> {
                    if (!FIELDS.contains(field)) {
                        throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                                "CASH_UNKNOWN_FIELD",
                                "未対応の cashHandover フィールドです: " + field);
                    }
                });
                CashHandover result = new CashHandover();
                JsonNode amount = root.get("confirmationAmount");
                if (amount != null && !amount.isNull()) {
                    if (!amount.isIntegralNumber() || !amount.canConvertToLong()) {
                        throw integerInvalid();
                    }
                    result.confirmationAmount = BigDecimal.valueOf(amount.longValue());
                }
                result.handoverState = text(root, "handoverState");
                result.pin = text(root, "pin");
                return result;
            }

            private static String text(JsonNode root, String field) {
                JsonNode value = root.get(field);
                if (value == null || value.isNull()) return null;
                if (!value.isTextual()) {
                    throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                            "CASH_TEXT_INVALID", field + " は文字列で指定してください");
                }
                return value.textValue();
            }

            private static CashControlException integerInvalid() {
                return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                        "CASH_INTEGER_INVALID",
                        "現金支払額は JSON の整数で指定してください");
            }
        }
    }
}
