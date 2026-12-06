package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.service.CashControlException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CashControlRequestsTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void actorSpoofFieldIsRejected() {
        String json = """
                {"toAccount":"PETTY_CASH","pin":"1234","actorOperatorId":999,
                 "denominations":{"yen10000":1,"yen5000":0,"yen1000":0,"yen500":0,
                 "yen100":0,"yen50":0,"yen10":0,"yen5":0,"yen1":0}}
                """;

        assertThatThrownBy(() -> objectMapper.readValue(json, CashControlRequests.Transfer.class))
                .hasRootCauseInstanceOf(CashControlException.class);
    }

    @Test
    void retiredDenominationIsRejectedEvenWhenNull() {
        String json = """
                {"toAccount":"PETTY_CASH","pin":"1234",
                 "denominations":{"yen10000":1,"yen5000":0,"yen2000":null,"yen1000":0,
                 "yen500":0,"yen100":0,"yen50":0,"yen10":0,"yen5":0,"yen1":0}}
                """;

        assertThatThrownBy(() -> objectMapper.readValue(json, CashControlRequests.Transfer.class))
                .hasRootCauseInstanceOf(RetiredCashDenominationException.class);
    }
}
