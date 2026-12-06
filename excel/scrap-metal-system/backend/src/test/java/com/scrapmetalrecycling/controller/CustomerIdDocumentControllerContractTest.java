package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * スキャン依頼の<b>応答の形</b>（V74）。前端との契約はここでしか守れない。
 *
 * <h2>直した障害（2026-09-03 実サーバで観測）</h2>
 * <p>{@code POST …/scan-jobs} が {@code {"jobId": 42}} を返していた。前端は同じ端点を
 * {@code ScanJob}（{@code id} / {@code status} を持つ形）として読むので、
 * {@code job.id} は {@code undefined} になり、次のポーリングが
 * {@code GET …/scan-jobs/undefined} を叩いて 400 を返し続ける ——
 * <b>ワンクリックのスキャンが画面上では永久に「読み取り中」のまま死ぬ</b>。</p>
 *
 * <p>単体テストでは出なかった: サービス層は {@code long jobId} を返すのが正しく、
 * 壊れていたのは<b>コントローラが何を JSON にしたか</b>だけだった。
 * だから検査もコントローラの層に置く。</p>
 *
 * <p>守り方は「作成の応答」と「照会の応答」が<b>同じ形</b>であることを直接突き合わせる ——
 * 片方だけ将来変えられないようにする。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("身分証写し コントローラ契約（V74）")
class CustomerIdDocumentControllerContractTest {

    @Mock private CustomerIdDocumentService documents;
    @Mock private CustomerIdScanJobService scanJobs;
    @Mock private com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService intake;
    @Mock private CurrentActorService actors;

    private static final CustomerIdScanJobService.ScanJobView REQUESTED =
            new CustomerIdScanJobService.ScanJobView(
                    42L, "REQUESTED", null, "FRONT", null, true,
                    CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY, null, null,
                    LocalDateTime.of(2026, 9, 3, 13, 0), null);

    private MockMvc mvc() {
        when(actors.resolve(any())).thenReturn(Optional.empty());
        when(scanJobs.request(anyLong(), any(), anyString(), any(), any())).thenReturn(42L);
        when(scanJobs.get(7L, 42L)).thenReturn(REQUESTED);
        return MockMvcBuilders
                .standaloneSetup(new CustomerIdDocumentController(documents, scanJobs, intake, actors))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    private MvcResult createScanJob() throws Exception {
        return mvc().perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"printCopy\":true}"))
                .andExpect(status().isOk())
                .andReturn();
    }

    @Test
    @DisplayName("依頼の作成は job そのものを返す — id と status を持つ")
    void createReturnsTheJobItself() throws Exception {
        mvc().perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"printCopy\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(42))
                .andExpect(jsonPath("$.status").value("REQUESTED"))
                .andExpect(jsonPath("$.documentSide").value("FRONT"))
                .andExpect(jsonPath("$.printCopy").value(true));
    }

    @Test
    @DisplayName("jobId という別名で返さない（前端は id しか読まない）")
    void createDoesNotReturnAnAliasKey() throws Exception {
        mvc().perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"printCopy\":true}"))
                .andExpect(jsonPath("$.jobId").doesNotExist());
    }

    @Test
    @DisplayName("作成の応答と照会の応答は同じ形（片方だけ将来ずらせない）")
    void createAndFetchShareTheSameShape() throws Exception {
        String created = createScanJob().getResponse().getContentAsString();
        String fetched = mvc().perform(get("/customers/7/id-document/scan-jobs/42"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        assertThat(created)
                .as("同じ ScanJobView を返すのだから、本文は一字一句同じでなければならない")
                .isEqualTo(fetched);
    }

    @Test
    @DisplayName("複合機の使い方（mode）をそのままサービスへ渡す（V76）")
    void theModeReachesTheService() throws Exception {
        MockMvc mvc = mvc();
        mvc.perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"mode\":\"COPY_ONLY\"}"))
                .andExpect(status().isOk());

        ArgumentCaptor<CustomerIdScanJobService.ScanJobMode> mode =
                ArgumentCaptor.forClass(CustomerIdScanJobService.ScanJobMode.class);
        verify(scanJobs).request(eq(7L), isNull(), eq("FRONT"), mode.capture(), any());
        assertThat(mode.getValue()).isEqualTo(CustomerIdScanJobService.ScanJobMode.COPY_ONLY);
    }

    @Test
    @DisplayName("mode を送らない古い前端は今までどおり（printCopy から読む）")
    void theLegacyBodyStillMeansScanAndCopy() throws Exception {
        mvc().perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"printCopy\":true}"))
                .andExpect(status().isOk());
        verify(scanJobs).request(eq(7L), isNull(), eq("FRONT"),
                eq(CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY), any());
    }

    @Test
    @DisplayName("🔴 知らない mode は 400（既定へ倒して黙って保存しない）")
    void anUnknownModeIsRefused() throws Exception {
        mvc().perform(post("/customers/7/id-document/scan-jobs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"side\":\"FRONT\",\"mode\":\"WHATEVER\"}"))
                .andExpect(status().isBadRequest());
        verify(scanJobs, never()).request(anyLong(), any(), anyString(), any(), any());
    }

    @Test
    @DisplayName("照会の応答にも mode が載る（画面が 3 通りを区別する材料）")
    void theViewCarriesTheMode() throws Exception {
        mvc().perform(get("/customers/7/id-document/scan-jobs/42"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("SCAN_AND_COPY"));
    }
}
