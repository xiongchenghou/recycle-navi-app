package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashBusinessContext;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.EnumSet;

import static com.scrapmetalrecycling.dto.CashBusinessContext.Action.*;

@Service
public class CashBusinessContextService {
    private final CashControlService control;
    private final CashControlRepository cash;
    private final CashClosingQueryService closing;

    public CashBusinessContextService(CashControlService control, CashControlRepository cash,
                                      CashClosingQueryService closing) {
        this.control = control;
        this.cash = cash;
        this.closing = closing;
    }

    // FOR UPDATE account locks are required to observe one consistent side of baseline start.
    @Transactional
    public CashBusinessContext get(HttpServletRequest request) {
        var actor = control.requireBusinessActor(request);
        CashTwoWalletCommandService.requireTwoWalletActor(actor);
        control.lockBusinessAccounts();
        var date = control.closingServerTime().businessDate();
        var actions = EnumSet.of(CORRECT_PETTY_EXPENSE, DELETE_PETTY_EXPENSE);
        if (!cash.hasCashControlStarted()) {
            actions.add(RECORD_PETTY_EXPENSE);
            actions.add(RECORD_PAYABLE_CASH);
            return new CashBusinessContext(CashBusinessContext.Mode.TWO_WALLET, date, actions, true);
        }
        // Existing unlinked expenses remain correctable in either mode. New physical-cash
        // commands retain the old workspace's custody, capability and period requirements.
        var oldActions = closing.workspace(request).globalAllowedActions();
        if (oldActions.contains(CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE)) {
            actions.add(RECORD_PETTY_EXPENSE);
        }
        if (oldActions.contains(CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH)) {
            actions.add(RECORD_PAYABLE_CASH);
        }
        return new CashBusinessContext(CashBusinessContext.Mode.CASH_CONTROL, date, actions, true);
    }
}
