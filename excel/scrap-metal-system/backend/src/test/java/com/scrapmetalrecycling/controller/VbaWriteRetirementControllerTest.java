package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.entity.OutboundShipment;
import com.scrapmetalrecycling.service.InventoryService;
import com.scrapmetalrecycling.service.SlipAuditService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.VbaHeartbeatService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Excel/VBA は Web 主系统への切替後も、元の認証を通れば应急通道として書込みを継続する。 */
class VbaWriteRetirementControllerTest {

    @Test
    void allFiveWriteControllersRemainAvailableAndDelegateToServices() throws Exception {
        SlipService slips = mock(SlipService.class);
        InventoryService inventory = mock(InventoryService.class);
        when(slips.syncFromVba(any())).thenReturn(VbaSyncResultDTO.builder().status("EXISTED").build());
        when(slips.syncFromVba(any(), anyBoolean()))
                .thenReturn(VbaSyncResultDTO.builder().status("CREATED").build());
        when(slips.confirmLedgerEntryFromVba(anyInt())).thenReturn(Map.of("status", "CREATED"));
        when(slips.reserveNextSlipNoFromVba()).thenReturn(40001);
        when(inventory.createOutboundShipmentFromVba(any())).thenReturn(OutboundShipment.builder().build());
        SlipController slipController = new SlipController(
                slips, mock(SlipAuditService.class), mock(com.scrapmetalrecycling.service.SlipLegalLedgerService.class), mock(VbaHeartbeatService.class), mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class), mock(com.scrapmetalrecycling.service.OffSlipChargeService.class), mock(com.scrapmetalrecycling.service.SlipWithOffChargesService.class), mock(com.scrapmetalrecycling.service.CurrentActorService.class));
        InventoryController inventoryController = new InventoryController(inventory);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(slipController, inventoryController)
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(post("/slips/vba-sync").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk());
        mvc.perform(post("/slips/vba-sync-batch").contentType(MediaType.APPLICATION_JSON).content("[{}]"))
                .andExpect(status().isOk());
        mvc.perform(post("/slips/vba-ledger-confirm/40001")).andExpect(status().isOk());
        mvc.perform(get("/slips/reserve-slip-no")).andExpect(status().isOk());
        mvc.perform(post("/inventory/outbound/vba-sync")
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isCreated());

        verify(slips).syncFromVba(any());
        verify(slips).syncFromVba(any(), org.mockito.ArgumentMatchers.eq(false));
        verify(slips).confirmLedgerEntryFromVba(40001);
        verify(slips).reserveNextSlipNoFromVba();
        verify(inventory).createOutboundShipmentFromVba(any());
    }

    @Test
    void webRecoveryAndVbaReadsRemainAvailable() throws Exception {
        SlipService slips = mock(SlipService.class);
        when(slips.recoverSlip(any())).thenReturn(VbaSyncResultDTO.builder()
                .status("CREATED").slipNo(40001).build());
        when(slips.getBySlipNo(40001)).thenReturn(null);
        SlipController controller = new SlipController(
                slips, mock(SlipAuditService.class), mock(com.scrapmetalrecycling.service.SlipLegalLedgerService.class), mock(VbaHeartbeatService.class), mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class), mock(com.scrapmetalrecycling.service.OffSlipChargeService.class), mock(com.scrapmetalrecycling.service.SlipWithOffChargesService.class), mock(com.scrapmetalrecycling.service.CurrentActorService.class));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(post("/slips/recover")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slipNo\":40001,\"transactionDate\":\"2026-08-27\","
                                + "\"customerName\":\"復旧客\",\"operatorName\":\"管理者\","
                                + "\"items\":[{\"productName\":\"鉄\",\"grossWeight\":1,"
                                + "\"unitPrice\":1}]}"))
                .andExpect(status().isCreated());
        mvc.perform(get("/slips/by-no/40001")).andExpect(status().isOk());
        verify(slips).recoverSlip(any());
    }
}
