package com.scrapmetalrecycling.service;

/** 集成テストから {@link SlipCustomerReassignService} の任意依存（証件・印刷の控え）を差し込む */
public final class SlipCustomerReassignTestWiring {
    private SlipCustomerReassignTestWiring() {}

    public static void wire(SlipCustomerReassignService service, CustomerIdDocumentIntakeService intakes,
                            SlipPrintService print) {
        service.wire(intakes, print);
    }
}
