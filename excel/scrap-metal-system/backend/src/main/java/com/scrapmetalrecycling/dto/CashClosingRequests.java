package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.scrapmetalrecycling.service.CashControlException;
import lombok.ToString;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/** Strict, server-owned request boundary for blind cash-closing commands. */
public final class CashClosingRequests {

    private CashClosingRequests() { }

    @ToString
    @JsonDeserialize(using = BaselineStart.Deserializer.class)
    public static final class BaselineStart {
        private Long purchaseCustodianOperatorId;
        private Long pettyCustodianOperatorId;
        private String reason;
        @ToString.Exclude
        private String pin;

        public Long getPurchaseCustodianOperatorId() { return purchaseCustodianOperatorId; }
        public Long getPettyCustodianOperatorId() { return pettyCustodianOperatorId; }
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<BaselineStart> {
            private static final Set<String> FIELDS = Set.of(
                    "purchaseCustodianOperatorId", "pettyCustodianOperatorId", "reason", "pin");
            @Override protected BaselineStart read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, FIELDS);
                BaselineStart value = new BaselineStart();
                value.purchaseCustodianOperatorId = integer(root, "purchaseCustodianOperatorId");
                value.pettyCustodianOperatorId = integer(root, "pettyCustodianOperatorId");
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = StartCount.Deserializer.class)
    public static final class StartCount {
        private String countState;
        public String getCountState() { return countState; }

        public static final class Deserializer extends StrictDeserializer<StartCount> {
            @Override protected StartCount read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("countState"));
                StartCount value = new StartCount();
                value.countState = literal(root, "countState", "COUNT_STARTED");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = CountAttempt.Deserializer.class)
    public static final class CountAttempt {
        private String countState;
        private CashCountDenominations denominations;
        public String getCountState() { return countState; }
        public CashCountDenominations getDenominations() { return denominations; }

        public static final class Deserializer extends StrictDeserializer<CountAttempt> {
            @Override protected CountAttempt read(JsonParser parser, JsonNode root) throws IOException {
                rejectUnknown(root, Set.of("countState", "denominations"));
                CountAttempt value = new CountAttempt();
                value.countState = literal(root, "countState", "COUNT_CONFIRMED");
                value.denominations = denominations(parser, root, "denominations");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = Adjudicate.Deserializer.class)
    public static final class Adjudicate {
        private Long selectedAttemptId;
        private String reason;
        @ToString.Exclude
        private String pin;
        public Long getSelectedAttemptId() { return selectedAttemptId; }
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<Adjudicate> {
            @Override protected Adjudicate read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("selectedAttemptId", "reason", "pin"));
                Adjudicate value = new Adjudicate();
                value.selectedAttemptId = integer(root, "selectedAttemptId");
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = CancelCount.Deserializer.class)
    public static final class CancelCount {
        private String reason;
        public String getReason() { return reason; }

        public static final class Deserializer extends StrictDeserializer<CancelCount> {
            @Override protected CancelCount read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("reason"));
                CancelCount value = new CancelCount();
                value.reason = text(root, "reason");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = VarianceSettlement.Deserializer.class)
    public static final class VarianceSettlement {
        private CashCountDenominations settlementDenominations;
        private CashCountDenominations finalDenominations;
        private Long fundsProviderOperatorId;
        private String fundsProviderName;
        private String sealNo;
        private String reason;
        @ToString.Exclude
        private String pin;
        public CashCountDenominations getSettlementDenominations() { return settlementDenominations; }
        public CashCountDenominations getFinalDenominations() { return finalDenominations; }
        public Long getFundsProviderOperatorId() { return fundsProviderOperatorId; }
        public String getFundsProviderName() { return fundsProviderName; }
        public String getSealNo() { return sealNo; }
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<VarianceSettlement> {
            private static final Set<String> FIELDS = Set.of(
                    "settlementDenominations", "finalDenominations", "fundsProviderOperatorId",
                    "fundsProviderName", "sealNo", "reason", "pin");
            @Override protected VarianceSettlement read(JsonParser parser, JsonNode root) throws IOException {
                rejectUnknown(root, FIELDS);
                VarianceSettlement value = new VarianceSettlement();
                value.settlementDenominations = denominations(parser, root, "settlementDenominations");
                value.finalDenominations = denominations(parser, root, "finalDenominations");
                value.fundsProviderOperatorId = integer(root, "fundsProviderOperatorId");
                value.fundsProviderName = text(root, "fundsProviderName");
                value.sealNo = text(root, "sealNo");
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = SafeFinalize.Deserializer.class)
    public static final class SafeFinalize {
        private List<EnvelopeProof> envelopes = List.of();
        private OffsetDateTime nextReviewAt;
        private String reason;
        @ToString.Exclude
        private String pin;
        public List<EnvelopeProof> getEnvelopes() { return envelopes; }
        public OffsetDateTime getNextReviewAt() { return nextReviewAt; }
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<SafeFinalize> {
            @Override protected SafeFinalize read(JsonParser parser, JsonNode root) throws IOException {
                rejectUnknown(root, Set.of("envelopes", "nextReviewAt", "reason", "pin"));
                SafeFinalize value = new SafeFinalize();
                value.envelopes = envelopeProofs(parser, root.get("envelopes"));
                value.nextReviewAt = dateTime(root, "nextReviewAt");
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    /**
     * 金庫の実査の確定（V72）。締めずに帳簿を実際へ合わせるので、封印袋の証跡も
     * 次回確認日時も要らない —— 理由と PIN だけ。
     */
    @ToString
    @JsonDeserialize(using = SpotCountSettle.Deserializer.class)
    public static final class SpotCountSettle {
        private String reason;
        @ToString.Exclude
        private String pin;
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<SpotCountSettle> {
            @Override protected SpotCountSettle read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("reason", "pin"));
                SpotCountSettle value = new SpotCountSettle();
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = EnvelopeProof.Deserializer.class)
    public static final class EnvelopeProof {
        private Long envelopeId;
        private String sealNo;
        public Long getEnvelopeId() { return envelopeId; }
        public String getSealNo() { return sealNo; }

        public static final class Deserializer extends StrictDeserializer<EnvelopeProof> {
            @Override protected EnvelopeProof read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("envelopeId", "sealNo"));
                EnvelopeProof value = new EnvelopeProof();
                value.envelopeId = integer(root, "envelopeId");
                value.sealNo = text(root, "sealNo");
                return value;
            }
        }
    }

    @ToString
    @JsonDeserialize(using = Reopen.Deserializer.class)
    public static final class Reopen {
        private String reason;
        @ToString.Exclude
        private String pin;
        public String getReason() { return reason; }
        @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
        public String getPin() { return pin; }

        public static final class Deserializer extends StrictDeserializer<Reopen> {
            @Override protected Reopen read(JsonParser parser, JsonNode root) {
                rejectUnknown(root, Set.of("reason", "pin"));
                Reopen value = new Reopen();
                value.reason = text(root, "reason");
                value.pin = text(root, "pin");
                return value;
            }
        }
    }

    private abstract static class StrictDeserializer<T> extends JsonDeserializer<T> {
        @Override
        public final T deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            JsonNode root = parser.getCodec().readTree(parser);
            if (root == null || !root.isObject()) {
                throw validation("CASH_REQUEST_INVALID", "request は JSON object で指定してください");
            }
            return read(parser, root);
        }

        protected abstract T read(JsonParser parser, JsonNode root) throws IOException;

        protected static void rejectUnknown(JsonNode root, Set<String> fields) {
            root.fieldNames().forEachRemaining(field -> {
                if (!fields.contains(field)) {
                    throw validation("CASH_UNKNOWN_FIELD", "未対応のフィールドです: " + field);
                }
            });
        }

        protected static String text(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) return null;
            if (!value.isTextual()) {
                throw validation("CASH_TEXT_INVALID", field + " は文字列で指定してください");
            }
            return value.textValue();
        }

        protected static String literal(JsonNode root, String field, String expected) {
            String value = text(root, field);
            if (!expected.equals(value)) {
                throw validation("CASH_COUNT_STATE_INVALID", field + " は " + expected + " を指定してください");
            }
            return value;
        }

        protected static Long integer(JsonNode root, String field) {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) return null;
            if (!value.isIntegralNumber() || !value.canConvertToLong()) {
                throw validation("CASH_INTEGER_INVALID", field + " は JSON integer で指定してください");
            }
            return value.longValue();
        }

        protected static CashCountDenominations denominations(JsonParser parser, JsonNode root,
                                                               String field) throws IOException {
            JsonNode value = root.get(field);
            if (value == null || value.isNull()) {
                throw validation("CASH_COUNT_VECTOR_INVALID", "9 金種を明示してください");
            }
            return parser.getCodec().treeToValue(value, CashCountDenominations.class);
        }

        protected static List<EnvelopeProof> envelopeProofs(JsonParser parser, JsonNode value)
                throws IOException {
            if (value == null || value.isNull()) return List.of();
            if (!value.isArray()) {
                throw validation("CASH_ENVELOPE_SET_INVALID", "envelopes は配列で指定してください");
            }
            List<EnvelopeProof> result = new ArrayList<>();
            for (JsonNode item : value) {
                result.add(parser.getCodec().treeToValue(item, EnvelopeProof.class));
            }
            return Collections.unmodifiableList(result);
        }

        protected static OffsetDateTime dateTime(JsonNode root, String field) {
            String value = text(root, field);
            if (value == null) return null;
            try {
                return OffsetDateTime.parse(value);
            } catch (DateTimeParseException invalid) {
                throw validation("CASH_DATE_INVALID", field + " は ISO-8601 日時で指定してください");
            }
        }

        protected static CashControlException validation(String code, String message) {
            return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
        }
    }
}
