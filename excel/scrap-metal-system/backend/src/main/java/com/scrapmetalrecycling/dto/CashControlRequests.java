package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.service.CashControlException;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.util.Set;

/** Strict request bodies for the append-only cash-control API. */
public final class CashControlRequests {

    private CashControlRequests() { }

    private abstract static class StrictBody {
        @JsonAnySetter
        public final void rejectUnknown(String field, Object ignored) {
            throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, "CASH_UNKNOWN_FIELD",
                    "未対応のフィールドです: " + field);
        }
    }

    public static final class Transfer extends StrictBody {
        private String toAccount;
        private CashDenominationQuantities denominations;
        private String pin;
        private String reason;

        public String getToAccount() { return toAccount; }
        public void setToAccount(String value) { toAccount = value; }
        public CashDenominationQuantities getDenominations() { return denominations; }
        public void setDenominations(CashDenominationQuantities value) { denominations = value; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }
        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
    }

    public static final class ExternalCash extends StrictBody {
        private String direction;
        private String source;
        private String externalReference;
        private CashDenominationQuantities denominations;
        private String pin;
        private String reason;

        public String getDirection() { return direction; }
        public void setDirection(String value) { direction = value; }
        public String getSource() { return source; }
        public void setSource(String value) { source = value; }
        public String getExternalReference() { return externalReference; }
        public void setExternalReference(String value) { externalReference = value; }
        public CashDenominationQuantities getDenominations() { return denominations; }
        public void setDenominations(CashDenominationQuantities value) { denominations = value; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }
        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
    }

    public static final class CustodyInitiate extends StrictBody {
        private Long incomingOperatorId;
        private String reason;

        public Long getIncomingOperatorId() { return incomingOperatorId; }
        public void setIncomingOperatorId(Long value) { incomingOperatorId = value; }
        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
    }

    public static final class PinAction extends StrictBody {
        private String pin;

        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }
    }

    public static final class ReasonAction extends StrictBody {
        private String reason;

        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
    }

    public static final class EmergencyTakeover extends StrictBody {
        private String pin;
        private String reason;

        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }
        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
    }

    /** Explicit confirmation that a current CASH purchase was physically handed over. */
    @JsonDeserialize(using = OrderCashHandover.StrictDeserializer.class)
    public static final class OrderCashHandover extends StrictBody {
        private Integer slipVersion;
        private Long confirmationAmount;
        private String handoverState;
        private String pin;

        public Integer getSlipVersion() { return slipVersion; }
        public void setSlipVersion(Integer value) { slipVersion = value; }
        public Long getConfirmationAmount() { return confirmationAmount; }
        public void setConfirmationAmount(Long value) { confirmationAmount = value; }
        public String getHandoverState() { return handoverState; }
        public void setHandoverState(String value) { handoverState = value; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }

        public static final class StrictDeserializer extends JsonDeserializer<OrderCashHandover> {
            private static final Set<String> FIELDS = Set.of(
                    "slipVersion", "confirmationAmount", "handoverState", "pin");

            @Override
            public OrderCashHandover deserialize(JsonParser parser, DeserializationContext context)
                    throws IOException {
                JsonNode root = parser.getCodec().readTree(parser);
                if (!root.isObject()) throw integerInvalid();
                root.fieldNames().forEachRemaining(field -> {
                    if (!FIELDS.contains(field)) {
                        throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                                "CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                    }
                });
                OrderCashHandover result = new OrderCashHandover();
                result.slipVersion = integer(root, "slipVersion");
                result.confirmationAmount = longInteger(root, "confirmationAmount");
                result.handoverState = text(root, "handoverState");
                result.pin = text(root, "pin");
                return result;
            }

            private static Integer integer(JsonNode root, String field) {
                JsonNode value = root.get(field);
                if (value == null || value.isNull()) return null;
                if (!value.isIntegralNumber() || !value.canConvertToInt()) throw integerInvalid();
                return value.intValue();
            }

            private static Long longInteger(JsonNode root, String field) {
                JsonNode value = root.get(field);
                if (value == null || value.isNull()) return null;
                if (!value.isIntegralNumber() || !value.canConvertToLong()) throw integerInvalid();
                return value.longValue();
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
                        "CASH_INTEGER_INVALID", "現金金額とバージョンは JSON の整数で指定してください");
            }
        }
    }

    /** Explicit full physical return linked to one immutable payout event. */
    @JsonDeserialize(using = CashReturn.StrictDeserializer.class)
    public static final class CashReturn extends StrictBody {
        private Long confirmationAmount;
        private String reason;
        private String pin;

        public Long getConfirmationAmount() { return confirmationAmount; }
        public void setConfirmationAmount(Long value) { confirmationAmount = value; }
        public String getReason() { return reason; }
        public void setReason(String value) { reason = value; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }
        public void setPin(String value) { pin = value; }

        public static final class StrictDeserializer extends JsonDeserializer<CashReturn> {
            private static final Set<String> FIELDS = Set.of("confirmationAmount", "reason", "pin");

            @Override
            public CashReturn deserialize(JsonParser parser, DeserializationContext context)
                    throws IOException {
                JsonNode root = parser.getCodec().readTree(parser);
                if (!root.isObject()) throw integerInvalid();
                root.fieldNames().forEachRemaining(field -> {
                    if (!FIELDS.contains(field)) {
                        throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                                "CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                    }
                });
                CashReturn result = new CashReturn();
                result.confirmationAmount = longInteger(root, "confirmationAmount");
                result.reason = text(root, "reason");
                result.pin = text(root, "pin");
                return result;
            }

            private static Long longInteger(JsonNode root, String field) {
                JsonNode value = root.get(field);
                if (value == null || value.isNull()) return null;
                if (!value.isIntegralNumber() || !value.canConvertToLong()) throw integerInvalid();
                return value.longValue();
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
                        "CASH_INTEGER_INVALID", "返還確認額は JSON の整数で指定してください");
            }
        }
    }
}
