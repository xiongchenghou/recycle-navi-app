package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.mapper.NotificationDeliveryMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class NotificationDeliveryLedgerServiceTest {
    @Mock NotificationDeliveryMapper mapper;

    @Test
    void claimCreatesOneRowForAnEventAndChannel() {
        NotificationDelivery persisted = row(9L, "IN_PROGRESS");
        when(mapper.insertClaim(any())).thenAnswer(invocation -> {
            NotificationDelivery inserted = invocation.getArgument(0);
            inserted.setId(9L);
            return 1;
        });
        when(mapper.selectById(9L)).thenReturn(persisted);

        var result = new NotificationDeliveryLedgerService(mapper)
                .claim("SLIP_CREATED:12", "SLIP_CREATED", "EMAIL", "s", "b", null);

        assertThat(result.created()).isTrue();
        assertThat(result.delivery().getId()).isEqualTo(9L);
    }

    @Test
    void duplicateClaimReturnsExistingSentRowWithoutCreatingAnotherSend() {
        NotificationDelivery sent = row(9L, "SENT");
        when(mapper.insertClaim(any())).thenReturn(0);
        when(mapper.findByEventAndChannel("event", "LINE")).thenReturn(sent);

        var result = new NotificationDeliveryLedgerService(mapper)
                .claim("event", "SYNC_HEALTH", "LINE", null, "body", null);

        assertThat(result.created()).isFalse();
        assertThat(result.delivery().getStatus()).isEqualTo("SENT");
    }

    @Test
    void sentDeliveryCannotBeClaimedForRetry() {
        NotificationDelivery sent = row(9L, "SENT");
        when(mapper.claimRetry(9L)).thenReturn(0);
        when(mapper.selectById(9L)).thenReturn(sent);

        assertThatThrownBy(() -> new NotificationDeliveryLedgerService(mapper).claimRetry(9L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SENT");
    }

    @Test
    void failureReasonIsStoredWithoutLineBreaks() {
        new NotificationDeliveryLedgerService(mapper).complete(9L, false, "bad\nsecret-free reason");
        verify(mapper).markFailed(9L, "bad secret-free reason");
    }

    @Test
    void listingRecoversOnlyMapperDefinedStaleInProgressRows() {
        when(mapper.findRecent(30)).thenReturn(java.util.List.of());

        assertThat(new NotificationDeliveryLedgerService(mapper).recent(30)).isEmpty();

        verify(mapper).recoverStaleInProgress();
    }

    private static NotificationDelivery row(long id, String status) {
        NotificationDelivery row = new NotificationDelivery();
        row.setId(id);
        row.setStatus(status);
        row.setAttemptCount(1);
        return row;
    }
}
