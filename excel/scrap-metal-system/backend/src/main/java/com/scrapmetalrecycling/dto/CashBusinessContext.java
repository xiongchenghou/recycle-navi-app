package com.scrapmetalrecycling.dto;

import java.time.LocalDate;
import java.util.Set;

/** Server-authoritative entry capabilities; row-level immutable guards still apply. */
public record CashBusinessContext(Mode mode, LocalDate serverBusinessDate,
                                  Set<Action> allowedActions, boolean pinRequired) {
    public enum Mode { TWO_WALLET, CASH_CONTROL }
    public enum Action {
        RECORD_PETTY_EXPENSE,
        RECORD_PAYABLE_CASH,
        CORRECT_PETTY_EXPENSE,
        DELETE_PETTY_EXPENSE
    }
}
