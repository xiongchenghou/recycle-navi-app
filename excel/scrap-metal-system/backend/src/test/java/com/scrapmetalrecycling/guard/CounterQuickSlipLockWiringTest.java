package com.scrapmetalrecycling.guard;
import org.junit.jupiter.api.Test;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.assertThat;
/** PG競合試験の共同行ロックが、実際の保存/初回attachの読取りより先にあることを守る。 */
class CounterQuickSlipLockWiringTest {
    @Test void updateLocksBeforeReadingInitialSlipAndCheckingReceipt() throws Exception {
        String source=Files.readString(Path.of("src/main/java/com/scrapmetalrecycling/service/SlipService.java"));
        int start=source.indexOf("public SlipDTO update(Long id, CreateSlipRequest request)");
        int lock=source.indexOf("SELECT id FROM slips WHERE id=? FOR UPDATE",start);
        int initial=source.indexOf("Slip slip = slipMapper.selectById(id)",start);
        int gate=source.indexOf("assertQuickVisit(request,slip,items)",start);
        assertThat(start).isGreaterThan(0);assertThat(lock).isGreaterThan(start).isLessThan(initial);assertThat(gate).isGreaterThan(initial);
    }
    @Test void attachLocksBeforeReadingReceiptAndSavedItems() throws Exception {
        String source=Files.readString(Path.of("src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java"));
        int start=source.indexOf("public void attachSlip(UUID sessionId,Long slipId,boolean replaceVisitVerification, ");
        int lock=source.indexOf("SELECT id FROM slips WHERE id=? FOR UPDATE",start);
        int saleLock=source.indexOf("requireMatchingSlipMode(sessionId, slipId)",start);
        int mode=source.indexOf("boolean quick=isCorporateQuick(sessionId)",start);
        int items=source.indexOf("SELECT product_name,category",start);
        assertThat(start).isGreaterThan(0);assertThat(lock).isGreaterThan(start).isLessThan(mode);assertThat(items).isGreaterThan(mode);
        assertThat(saleLock).isGreaterThan(lock).isLessThan(mode);
    }
}
