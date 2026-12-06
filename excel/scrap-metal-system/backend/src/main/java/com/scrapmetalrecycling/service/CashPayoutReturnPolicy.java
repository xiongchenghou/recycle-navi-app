package com.scrapmetalrecycling.service;

import java.util.Optional;

/** Single mapping shared by the authoritative return command and its read-only projection. */
final class CashPayoutReturnPolicy {

    private CashPayoutReturnPolicy() { }

    static Optional<Definition> definitionFor(String payoutEventType) {
        return Optional.ofNullable(switch (payoutEventType) {
            case "CASH_ORDER_PAID_OUT" -> new Definition(
                    "CASH_ORDER_RETURN_IN", CashControlService.PURCHASE);
            case "PETTY_EXPENSE_PAID_OUT" -> new Definition(
                    "PETTY_EXPENSE_RETURN_IN", CashControlService.PETTY);
            case "PAYABLE_CASH_PAID_OUT" -> new Definition(
                    "PAYABLE_CASH_RETURN_IN", CashControlService.SAFE);
            default -> null;
        });
    }

    record Definition(String returnEventType, String accountCode) { }
}
